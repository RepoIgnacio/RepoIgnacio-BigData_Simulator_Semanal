# -*- coding: utf-8 -*-
"""Valores de control del caso Cordillera Retail.

Aplica a los archivos fuente (con defectos) las mismas reglas de limpieza que se enseñan en las guías y calcula
las cifras que el estudiante debe obtener. El Centro de datos las muestra en su panel «Valores de control» y las
guías se generan con estas mismas cifras, de modo que el periodo de los datos nunca queda desfasado.

Reglas de ventas: V1 quitar repetidas; V2 quitar sin producto, cantidad o precio; V3 precio a entero sin $ ni .;
V4 cantidad mayor que cero; V5 quitar productos SKU-9*; V6 tienda T01 a T09; V7 fecha aaaa-mm-dd hh:mm:ss.
Reglas de inventario: quitar stock vacío o negativo, quitar SKU-9*, quitar repetidos por (fecha, tienda, producto) y
llevar la fecha a formato ISO.

Los archivos de marzo (truncado) y abril (legado) se leen tal como los entrega el Centro de datos al exportar.
"""
import io
import json
import math
from pathlib import Path

import pandas as pd

CORTE_TRUNCADO = 17  # igual que backend/src/services/exportaciones.js


def _sumar_redondeado(x):
    """Redondeo 'half up' de un monto (igual que ROUND de SQL)."""
    return int(math.floor(float(x) + 0.5))


def leer_ventas(ruta, formato):
    """Lee un archivo de ventas como lo recibe el estudiante tras exportarlo."""
    texto = Path(ruta).read_text(encoding="utf-8")
    sep = ","
    if formato == "truncado":
        lineas = texto.rstrip("\n").split("\n")
        lineas[-1] = lineas[-1][:CORTE_TRUNCADO]
        texto = "\n".join(lineas)
    elif formato == "legado":
        if '"' in texto:
            raise ValueError("El formato legado se emula solo si el archivo no trae campos entrecomillados")
        texto = texto.replace(",", ";")
        sep = ";"
    df = pd.read_csv(io.StringIO(texto), sep=sep, dtype=str, keep_default_na=False, na_values=[""])
    df.columns = [c.lower() for c in df.columns]
    return df


def _tienda(serie):
    s = serie.str.upper()
    return s.where(~s.str.fullmatch(r"T\d"), "T0" + s.str[1:])


def _fecha_hora(serie):
    con_barra = serie.str.contains("/", regex=False)
    iso = pd.to_datetime(serie.where(~con_barra), format="%Y-%m-%d %H:%M:%S")
    dma = pd.to_datetime(serie.where(con_barra), format="%d/%m/%Y %H:%M")
    return iso.fillna(dma)


def limpiar_ventas(df):
    d = df[df["id_producto"].notna() & df["cantidad"].notna() & df["precio_unitario"].notna()].copy()
    d = d[pd.to_numeric(d["cantidad"], errors="coerce") > 0]
    d = d[~d["id_producto"].str.startswith("SKU-9")]
    d["cantidad"] = d["cantidad"].astype(int)
    d["precio_unitario"] = d["precio_unitario"].str.replace("$", "", regex=False).str.replace(".", "", regex=False).astype(int)
    d["descuento_pct"] = d["descuento_pct"].astype(int)
    d["id_tienda"] = _tienda(d["id_tienda"])
    d["fecha_hora"] = _fecha_hora(d["fecha_hora"])
    d = d.sort_values("id_ticket", kind="stable").drop_duplicates("id_linea")
    d["monto"] = d["cantidad"] * d["precio_unitario"] * (100 - d["descuento_pct"]) / 100.0
    return d


def limpiar_inventario(df):
    d = df[df["stock_cierre"].notna() & df["id_producto"].notna()].copy()
    d = d[pd.to_numeric(d["stock_cierre"], errors="coerce") >= 0]
    d = d[~d["id_producto"].str.startswith("SKU-9")]
    dma = d["fecha"].str.fullmatch(r"\d{2}-\d{2}-\d{4}")
    d["fecha"] = pd.to_datetime(d["fecha"].where(~dma), format="%Y-%m-%d").fillna(pd.to_datetime(d["fecha"].where(dma), format="%d-%m-%Y"))
    d["stock_cierre"] = d["stock_cierre"].astype(int)
    return d.drop_duplicates(["id_tienda", "id_producto", "fecha"])


def calcular(out_dir, periodo):
    out_dir = Path(out_dir)
    manifiesto = json.loads((out_dir / "staging" / "manifest.json").read_text(encoding="utf-8"))
    ventas_m = [m for m in manifiesto if m["dataset"] == "ventas"]
    meses = [m["archivo"][len("ventas_"):-len(".csv")] for m in ventas_m]  # 'AAAA-MM'
    productos = pd.read_csv(out_dir / "maestros" / "productos.csv", dtype=str)
    res = {"periodo": int(periodo), "meses": meses, "version_controles": 1}

    ventas_limpias, mensual, por_archivo = [], {}, {}
    for m, tag in zip(ventas_m, meses):
        crudo = leer_ventas(out_dir / "staging" / m["archivo"], m["formato"])
        limpia = limpiar_ventas(crudo)
        mm = tag[-2:]
        mensual[mm] = {"crudo": int(len(crudo)), "limpias": int(len(limpia)), "unidades": int(limpia["cantidad"].sum()),
                       "monto": int(round(float(limpia["monto"].sum())))}
        ventas_limpias.append(limpia)
        por_archivo[tag] = (crudo, limpia)
    res["ventas_mensual"] = mensual
    todas = pd.concat(ventas_limpias, ignore_index=True)

    # ---- enero: perfil del archivo recibido y limpieza paso a paso
    enero_tag = meses[0]
    raw = leer_ventas(out_dir / "staging" / ventas_m[0]["archivo"], ventas_m[0]["formato"])
    cant = pd.to_numeric(raw["cantidad"], errors="coerce")
    res["perfil_ventas_enero"] = {
        "filas": int(len(raw)), "lineas_distintas": int(raw["id_linea"].nunique()),
        "nulos_producto": int(raw["id_producto"].isna().sum()), "nulos_cantidad": int(raw["cantidad"].isna().sum()),
        "nulos_precio": int(raw["precio_unitario"].isna().sum()),
        "fecha_dd_mm_aaaa": int(raw["fecha_hora"].str.contains("/", regex=False).sum()),
        "precio_con_simbolo": int(raw["precio_unitario"].str.startswith("$").sum()),
        "sku_fuera_catalogo": int(raw["id_producto"].str.startswith("SKU-9").sum()),
        "cantidad_cero_o_negativa": int((cant <= 0).sum()),
        "tienda_inconsistente": int(((raw["id_tienda"] != raw["id_tienda"].str.upper()) | (raw["id_tienda"].str.len() == 2)).sum()),
    }
    dist = raw.drop_duplicates()
    c2 = dist[dist["id_producto"].notna() & dist["cantidad"].notna() & dist["precio_unitario"].notna()]
    c3 = c2[pd.to_numeric(c2["cantidad"], errors="coerce") > 0]
    c4 = c3[~c3["id_producto"].str.startswith("SKU-9")]
    res["pasos_enero"] = [["Filas de entrada", int(len(raw))], ["Tras eliminar filas duplicadas", int(len(dist))],
                          ["Tras quitar filas sin producto, cantidad o precio", int(len(c2))],
                          ["Tras quitar cantidades en cero o negativas", int(len(c3))],
                          ["Tras quitar productos fuera del catálogo", int(len(c4))]]
    enero = por_archivo[enero_tag][1]
    res["enero_final"] = {"filas": int(len(enero)), "lineas_distintas": int(enero["id_linea"].nunique()),
                          "tiendas": sorted(enero["id_tienda"].unique().tolist()),
                          "fecha_min": str(enero["fecha_hora"].min()), "fecha_max": str(enero["fecha_hora"].max())}

    # ---- inventario
    inv_mensual, inv_limpio = {}, []
    for m in [x for x in manifiesto if x["dataset"] == "inventario"]:
        tag = m["archivo"][len("inventario_"):-len(".csv")]
        df = pd.read_csv(out_dir / "staging" / m["archivo"], dtype=str, keep_default_na=False, na_values=[""])
        limpio = limpiar_inventario(df)
        inv_mensual[tag[-2:]] = {"crudo": int(len(df)), "limpias": int(len(limpio))}
        inv_limpio.append(limpio)
    res["inventario_mensual"] = inv_mensual
    inv = pd.concat(inv_limpio, ignore_index=True)

    # ---- resultados sobre el lote limpio
    res["total_limpio"] = {"filas": int(len(todas)), "unidades": int(todas["cantidad"].sum()), "monto": _sumar_redondeado(todas["monto"].sum())}
    cat = productos[["id_producto", "nombre_producto", "categoria"]]

    def por_producto(d):
        g = d.groupby("id_producto").agg(unidades=("cantidad", "sum"), monto=("monto", "sum")).reset_index()
        return g.merge(cat, on="id_producto").sort_values(["unidades", "id_producto"], ascending=[False, True])

    pp = por_producto(todas)
    fila = lambda r: [r.id_producto, r.nombre_producto, r.categoria, int(r.unidades), _sumar_redondeado(r.monto)]
    res["top10_unidades"] = [fila(r) for r in pp.head(10).itertuples()]
    res["bottom10_unidades"] = [fila(r) for r in pp.sort_values(["unidades", "id_producto"], ascending=[True, True]).head(10).itertuples()]
    res["productos_sin_ventas"] = int((~productos["id_producto"].isin(todas["id_producto"])).sum())
    pc = pp.groupby("categoria").agg(unidades=("unidades", "sum"), monto=("monto", "sum")).reset_index().sort_values("monto", ascending=False)
    res["top5_categorias_monto"] = [[r.categoria, int(r.unidades), _sumar_redondeado(r.monto)] for r in pc.head(5).itertuples()]
    mes = todas.assign(mes=todas["fecha_hora"].dt.strftime("%Y-%m")).groupby("mes").agg(n=("cantidad", "size"), u=("cantidad", "sum")).reset_index()
    res["por_mes"] = [[r.mes, int(r.n), int(r.u)] for r in mes.itertuples()]
    ceros = int((inv["stock_cierre"] == 0).sum())
    res["quiebre_global"] = {"dias_en_cero": ceros, "registros": int(len(inv)), "tasa_pct": round(100.0 * ceros / len(inv), 2)}
    qt = inv.assign(c=(inv["stock_cierre"] == 0)).groupby("id_tienda")["c"].mean().mul(100).round(2).sort_values(ascending=False).head(3)
    res["quiebre_por_tienda_top3"] = [[k, float(v)] for k, v in qt.items()]
    qp = inv.assign(c=(inv["stock_cierre"] == 0)).groupby("id_producto")["c"].mean()
    res["productos_quiebre_recurrente"] = int((qp > 0.15).sum())
    n_res = 0
    for f in sorted((out_dir / "resenas").glob("resenas_*.jsonl")):
        n_res += sum(1 for linea in f.read_text(encoding="utf-8").splitlines() if linea.strip())
    res["resenas"] = {"total": n_res}

    # ---- enero (guías 2.4.2 y 2.6.2)
    ge = enero.groupby("id_tienda").agg(n=("cantidad", "size"), u=("cantidad", "sum")).reset_index().sort_values("id_tienda")
    res["enero_tiendas"] = [[r.id_tienda, int(r.n), int(r.u)] for r in ge.itertuples()]
    pe = por_producto(enero)
    f4 = lambda r: [r.id_producto, r.nombre_producto, r.categoria, int(r.unidades)]
    res["enero_top5"] = [f4(r) for r in pe.head(5).itertuples()]
    res["enero_bottom5"] = [f4(r) for r in pe.sort_values(["unidades", "id_producto"], ascending=[True, True]).head(5).itertuples()]
    pce = pe.groupby("categoria").agg(unidades=("unidades", "sum"), monto=("monto", "sum")).reset_index().sort_values("monto", ascending=False)
    res["enero_categorias"] = [[r.categoria, int(r.unidades), _sumar_redondeado(r.monto)] for r in pce.head(3).itertuples()]
    res["enero_productos_con_venta"] = int(enero["id_producto"].nunique())
    res["catalogo"] = {"productos": int(len(productos)), "primero": productos["id_producto"].min(), "ultimo": productos["id_producto"].max()}
    defectos = {}
    ruta_def = out_dir / "docente" / "defectos_inyectados.csv"
    if ruta_def.exists():
        d = pd.read_csv(ruta_def)
        for r in d[d["archivo"] == f"ventas_{enero_tag}.csv"].itertuples():
            defectos[r.tipo_defecto] = int(r.filas_afectadas)
    res["defectos_enero_generador"] = defectos
    return res


def escribir(out_dir, periodo):
    res = calcular(out_dir, periodo)
    destino = Path(out_dir) / "controles.json"
    destino.write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    return destino


if __name__ == "__main__":
    import sys
    print("escrito:", escribir(sys.argv[1], int(sys.argv[2])))
