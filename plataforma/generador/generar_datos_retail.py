#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Generador de datos sintéticos del caso semestral "Cordillera Retail" (BIY7131 Big Data).

Todos los datos son ficticios. Los RUT se generan con dígito verificador válido dentro de
un rango que no corresponde a personas (validar antes de uso masivo); cualquier
coincidencia con personas reales es casual.

Qué produce (carpeta de salida):
  maestros/   productos, tiendas, proveedores, clientes (con datos sensibles), parametros_stock, stock_inicial
  staging/    ventas_AAAA-MM.csv e inventario_AAAA-MM.csv tal como los entrega el sistema fuente (con problemas
              de calidad), más manifest.json con el formato de cada archivo (estandar, legado o truncado)
  resenas/    resenas_AAAA-MM.jsonl     (texto libre de clientes, no estructurado)
  docente/    solucionario y registro de defectos inyectados (NO entregar a estudiantes)

El stock y las ventas salen de una misma simulación, por lo que son consistentes entre sí:
las ventas reducen el stock, la reposición lo sube y hay quiebres, sobrestock y mermas reales.

Uso:
  python generar_datos_retail.py --preset demo      --salida ../salida/demo
  python generar_datos_retail.py --preset estandar  --salida ../salida/estandar
"""
import argparse
import json
import math
import os
import time
import unicodedata
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

VERSION = "1.0"

# --------------------------------------------------------------------------------------
# Parámetros
# --------------------------------------------------------------------------------------
PRESETS = {
    # "curso": el volumen que usa el Centro de datos en el Learner Lab (4 meses, 8 tiendas físicas + online)
    "curso":    dict(n_skus=1000, n_tiendas=8,  dias=120, n_clientes=5000,  base_demanda=0.8),
    # "mini": solo para las pruebas automáticas
    "mini":     dict(n_skus=60,   n_tiendas=2,  dias=45,  n_clientes=300,   base_demanda=0.8),
    # n_skus: productos del catálogo; n_tiendas: tiendas físicas (se agrega 1 tienda online)
    "demo":     dict(n_skus=300,  n_tiendas=4,  dias=59,  n_clientes=2000,  base_demanda=0.8),
    "estandar": dict(n_skus=1500, n_tiendas=12, dias=365, n_clientes=20000, base_demanda=0.8),
    "grande":   dict(n_skus=3000, n_tiendas=12, dias=730, n_clientes=50000, base_demanda=0.8),
}

# Presentaciones por tipo de envase: lista de (presentación, factor de precio respecto de la presentación de referencia)
PRESENTACIONES = {
    "v":  [("500 ml", 0.6), ("900 ml", 0.9), ("1 L", 1.0), ("1,5 L", 1.4), ("2 L", 1.8)],
    "vb": [("350 ml", 0.5), ("1,5 L", 1.0), ("2 L", 1.25), ("3 L", 1.75), ("pack 6", 2.4)],
    "vs": [("150 ml", 0.5), ("350 ml", 1.0), ("750 ml", 1.9)],
    "cz": [("330 ml", 0.45), ("710 ml", 1.0), ("pack 6", 2.6)],
    "vn": [("750 ml", 1.0), ("1 L", 1.3)],
    "p":  [("200 g", 0.5), ("400 g", 0.85), ("500 g", 1.0), ("900 g", 1.7), ("1 kg", 1.9)],
    "pg": [("40 g", 0.35), ("150 g", 0.8), ("250 g", 1.0), ("500 g", 1.8)],
    "k":  [("kg", 1.0), ("malla 1 kg", 1.05), ("bandeja 500 g", 0.6), ("bandeja 1 kg", 1.1)],
    "un": [("unidad", 1.0), ("pack 4", 3.4), ("pack 6", 5.0)],
    "u1": [("unidad", 1.0)],
    "gr": [("125 g", 0.3), ("1 kg", 1.0), ("pack 4", 1.2)],
    "mt": [("125 g", 0.5), ("250 g", 1.0), ("500 g", 1.9)],
    "hd": [("pack 6", 1.0), ("pack 12", 1.8)],
    "at": [("140 g", 1.0), ("pack 3", 2.7)],
    "es": [("20 g", 1.0), ("50 g", 2.0)],
    "br": [("unidad", 0.3), ("pack 6", 1.0), ("pack 12", 1.9)],
    "cf": [("50 g", 0.6), ("170 g", 1.0), ("340 g", 1.8)],
    "sb": [("20 sobres", 0.5), ("50 sobres", 1.0), ("100 sobres", 1.7)],
    "hb": [("pack 4", 1.0), ("pack 8", 1.8)],
    "dt": [("800 g", 0.7), ("1 kg", 1.0), ("3 kg", 2.6)],
    "dl": [("1 L", 1.0), ("3 L", 2.7)],
    "pk": [("pack 4", 0.6), ("pack 12", 1.0), ("pack 24", 1.9)],
    "tp": [("pack 2", 1.0), ("pack 4", 1.9)],
    "bb": [("pack 10", 0.6), ("pack 20", 1.0), ("pack 30", 1.4)],
    "jab": [("90 g", 0.4), ("pack 3", 1.0), ("pack 6", 1.9)],
    "ds": [("150 ml", 1.0), ("pack 2", 1.8)],
    "pn": [("pack 40", 0.7), ("pack 80", 1.0), ("pack 100", 1.2)],
    "th": [("pack 50", 1.0), ("pack 100", 1.8)],
    "fi": [("400 g", 1.0), ("900 g", 2.1)],
    "pp": [("120 g", 1.0), ("pack 4", 3.6)],
    "pm": [("3 kg", 0.4), ("10 kg", 1.0), ("15 kg", 1.4)],
    "ar": [("4 kg", 0.6), ("10 kg", 1.0)],
    "sn": [("100 g", 0.6), ("500 g", 1.0)],
}

# nombre: (perecible, demanda_relativa, [(tipo de producto, envase, precio de referencia en CLP), ...])
# Los precios de referencia son órdenes de magnitud plausibles para el caso, no precios reales de mercado.
CATEGORIAS = {
    "Lácteos": (True, 1.4, [("Leche entera", "v", 1100), ("Leche descremada", "v", 1100), ("Yogur natural", "gr", 2600),
                            ("Yogur frutilla", "gr", 2800), ("Queso gauda laminado", "p", 3800), ("Queso fresco", "p", 3000),
                            ("Mantequilla", "mt", 2500), ("Crema", "vs", 1500), ("Manjar", "p", 2600),
                            ("Leche sin lactosa", "v", 1500)]),
    "Panadería": (True, 1.3, [("Pan hallulla", "p", 1500), ("Pan marraqueta", "p", 1800), ("Pan de molde", "p", 2200),
                              ("Pan integral", "p", 2400), ("Tortilla de rescoldo", "un", 600), ("Queque", "u1", 3500),
                              ("Galletas de agua", "pg", 1200), ("Pan hot dog", "hd", 1800)]),
    "Carnes y aves": (True, 1.1, [("Posta rosada", "k", 9500), ("Pollo entero", "k", 3800), ("Pechuga de pollo", "k", 6200),
                                  ("Lomo liso", "k", 10900), ("Carne molida", "k", 7500), ("Chuleta de cerdo", "k", 6500),
                                  ("Costillar", "k", 6900), ("Longaniza", "k", 6000)]),
    "Frutas y verduras": (True, 1.5, [("Tomate", "k", 1800), ("Palta Hass", "k", 5500), ("Papa", "k", 1100),
                                      ("Cebolla", "k", 1000), ("Manzana", "k", 1700), ("Plátano", "k", 1800),
                                      ("Limón", "k", 2200), ("Lechuga", "u1", 1200), ("Zanahoria", "k", 1200),
                                      ("Pimentón", "k", 2900)]),
    "Abarrotes": (False, 1.5, [("Arroz grado 1", "p", 1000), ("Fideos spaghetti", "p", 900), ("Azúcar", "p", 900),
                               ("Harina", "p", 900), ("Lentejas", "p", 1700), ("Porotos", "p", 2000),
                               ("Atún en agua", "at", 1500), ("Salsa de tomate", "p", 1000), ("Sal de mesa", "p", 500),
                               ("Garbanzos", "p", 1800)]),
    "Aceites y condimentos": (False, 0.6, [("Aceite de maravilla", "v", 2800), ("Aceite de oliva", "v", 7500),
                                           ("Vinagre", "v", 1200), ("Mayonesa", "p", 2300), ("Ketchup", "p", 1900),
                                           ("Mostaza", "p", 1500), ("Orégano", "es", 900), ("Merkén", "es", 1900)]),
    "Bebidas": (False, 1.6, [("Bebida cola", "vb", 2200), ("Bebida lima limón", "vb", 2100), ("Agua mineral", "vb", 1000),
                             ("Jugo de naranja", "vb", 1700), ("Néctar durazno", "vb", 1600),
                             ("Bebida isotónica", "vb", 1900), ("Agua con gas", "vb", 1100)]),
    "Cervezas y vinos": (False, 0.9, [("Cerveza lager", "cz", 2400), ("Cerveza ale", "cz", 2900),
                                      ("Vino tinto cabernet", "vn", 4500), ("Vino blanco sauvignon", "vn", 4500),
                                      ("Espumante", "vn", 6500), ("Pisco 35°", "vn", 7500)]),
    "Snacks y dulces": (False, 1.2, [("Papas fritas", "pg", 1900), ("Galletas de chocolate", "pg", 1500),
                                     ("Chocolate con leche", "pg", 2200), ("Maní salado", "pg", 1700),
                                     ("Barra de cereal", "br", 3200), ("Gomitas", "pg", 1500), ("Alfajor", "br", 3600)]),
    "Desayuno": (False, 0.8, [("Café instantáneo", "cf", 5200), ("Té negro", "sb", 1700), ("Cereal de maíz", "p", 2800),
                              ("Avena", "p", 1300), ("Mermelada de frutilla", "p", 1900), ("Miel", "p", 4300),
                              ("Leche en polvo", "p", 4500)]),
    "Congelados": (True, 0.7, [("Pizza congelada", "u1", 3500), ("Nuggets de pollo", "p", 3500),
                               ("Helado de vainilla", "v", 3400), ("Arvejas congeladas", "p", 1800),
                               ("Hamburguesa", "hb", 3200), ("Papas prefritas", "p", 2600), ("Pescado apanado", "p", 3900)]),
    "Aseo del hogar": (False, 1.0, [("Detergente en polvo", "dt", 4200), ("Detergente líquido", "dl", 5200),
                                    ("Lavalozas", "vs", 1500), ("Cloro", "v", 1100), ("Limpiapisos", "v", 1500),
                                    ("Papel higiénico", "pk", 4500), ("Toalla de papel", "tp", 1900),
                                    ("Suavizante", "dl", 3200), ("Bolsas de basura", "bb", 1800)]),
    "Cuidado personal": (False, 0.9, [("Shampoo", "vs", 2900), ("Acondicionador", "vs", 2900), ("Jabón de tocador", "jab", 2500),
                                      ("Pasta dental", "jab", 2800), ("Desodorante", "ds", 2800), ("Crema corporal", "vs", 3400),
                                      ("Enjuague bucal", "vs", 3100), ("Protector solar", "ds", 9500)]),
    "Bebé": (False, 0.5, [("Pañales etapa 3", "pn", 13500), ("Pañales etapa 4", "pn", 13900), ("Toallitas húmedas", "th", 2200),
                          ("Fórmula infantil", "fi", 8900), ("Papilla de frutas", "pp", 650)]),
    "Mascotas": (False, 0.6, [("Alimento perro adulto", "pm", 24000), ("Alimento gato adulto", "pm", 22000),
                              ("Arena sanitaria", "ar", 6900), ("Snack para perro", "sn", 3900)]),
    "Hogar y electro menor": (False, 0.3, [("Sartén antiadherente", "u1", 12900), ("Hervidor eléctrico", "u1", 19900),
                                           ("Juego de toallas", "u1", 14900), ("Ampolleta LED", "un", 1900),
                                           ("Organizador plástico", "un", 4900), ("Tetera", "u1", 9900),
                                           ("Plancha de ropa", "u1", 17900)]),
}

MARCAS = ["Valle Verde", "Don Aurelio", "Cumbre", "Andina", "Pehuén", "Sol del Maule", "Maitén", "Cordillerano",
          "Rapel", "Pucará", "Lican", "Quillay", "Huilmo", "Copihue", "Araucaria", "Los Aromos", "Tierra Austral",
          "Llanquihue", "Bío Fresh", "Nativa", "Alerce", "Calbuco", "Peumo", "Boldo", "Chacay", "Canelo",
          "Ñire", "Coirón", "Lenga", "Radal"]

TIENDAS_BASE = [
    ("Santiago Centro", "Región Metropolitana"), ("Providencia", "Región Metropolitana"),
    ("Las Condes", "Región Metropolitana"), ("Maipú", "Región Metropolitana"),
    ("Puente Alto", "Región Metropolitana"), ("Valparaíso", "Valparaíso"), ("Viña del Mar", "Valparaíso"),
    ("Concepción", "Biobío"), ("Temuco", "La Araucanía"), ("La Serena", "Coquimbo"),
    ("Antofagasta", "Antofagasta"), ("Puerto Montt", "Los Lagos"),
]

COMUNAS = ["Santiago", "Providencia", "Las Condes", "Maipú", "Puente Alto", "La Florida", "Ñuñoa", "Valparaíso",
           "Viña del Mar", "Concepción", "Temuco", "La Serena", "Antofagasta", "Puerto Montt", "Rancagua", "Talca",
           "Chillán", "Osorno", "Iquique", "Arica", "San Bernardo", "Quilicura", "Pudahuel", "Peñalolén",
           "Macul", "Recoleta", "Independencia", "Quinta Normal", "Coquimbo", "Los Ángeles"]

NOMBRES = ["Camila", "Sofía", "Valentina", "Martina", "Javiera", "Constanza", "Fernanda", "Catalina", "Francisca",
           "Isidora", "Antonia", "Daniela", "Carolina", "Paula", "Ignacio", "Matías", "Benjamín", "Vicente",
           "Joaquín", "Tomás", "Sebastián", "Felipe", "Nicolás", "Diego", "Cristóbal", "Rodrigo", "Andrés",
           "Pablo", "Gonzalo", "Mauricio", "Claudia", "Marcela", "Patricia", "Verónica", "Luis", "Jorge",
           "Carlos", "Héctor", "Marco", "Eduardo"]
APELLIDOS = ["González", "Muñoz", "Rojas", "Díaz", "Pérez", "Soto", "Contreras", "Silva", "Martínez", "Sepúlveda",
             "Morales", "Rodríguez", "López", "Fuentes", "Hernández", "Torres", "Araya", "Flores", "Espinoza",
             "Valenzuela", "Castillo", "Tapia", "Reyes", "Gutiérrez", "Castro", "Pizarro", "Álvarez", "Vásquez",
             "Sánchez", "Fernández", "Ramírez", "Carrasco", "Gómez", "Cortés", "Herrera", "Núñez", "Jara",
             "Vergara", "Rivera", "Figueroa"]
PAISES_PROV = ["Chile"] * 14 + ["Argentina", "Perú", "Brasil", "Uruguay"]

DOW_FACTOR = np.array([0.85, 0.85, 0.90, 0.95, 1.20, 1.35, 1.20])  # lunes..domingo
MES_FACTOR_GENERAL = np.array([1.00, 0.95, 0.95, 0.95, 0.95, 0.95, 1.00, 0.95, 1.10, 1.00, 1.05, 1.30])
HORA_PESOS = np.array([2, 4, 5, 6, 8, 9, 7, 6, 6, 8, 10, 10, 7, 4], dtype=float)  # 08:00 a 21:59
HORA_PESOS /= HORA_PESOS.sum()


def sin_tildes(s):
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")


# --------------------------------------------------------------------------------------
# Maestros
# --------------------------------------------------------------------------------------
def factor_mes_categoria(nombre_cat):
    """Matriz 12 meses de estacionalidad por categoría (multiplica el factor general)."""
    f = np.ones(12)
    if nombre_cat in ("Cervezas y vinos", "Carnes y aves"):
        f[8] = 1.8   # septiembre (fiestas patrias)
        f[11] = 1.5  # diciembre
    if nombre_cat == "Congelados":
        f[[11, 0, 1]] = 1.4  # helados en verano
    if nombre_cat == "Bebidas":
        f[[11, 0, 1]] = 1.3
    if nombre_cat == "Hogar y electro menor":
        f[[10, 11]] = 2.0
    if nombre_cat == "Bebé":
        f[[5, 6]] = 1.1
    return f


def generar_catalogo(rng, n_skus):
    nombres_cat = list(CATEGORIAS.keys())
    # reparto de SKU por categoría proporcional a la cantidad de tipos de producto
    pesos = np.array([len(CATEGORIAS[c][2]) for c in nombres_cat], dtype=float)
    cuota = np.maximum(3, np.round(pesos / pesos.sum() * n_skus).astype(int))
    factor_marca = {m: float(rng.uniform(0.85, 1.30)) for m in MARCAS}
    filas = []
    for ci, cat in enumerate(nombres_cat):
        perecible, dem, tipos = CATEGORIAS[cat]
        combos = [(t, env, ref, m, pres, fp) for (t, env, ref) in tipos
                  for m in MARCAS for (pres, fp) in PRESENTACIONES[env]]
        k = min(int(cuota[ci]), len(combos))
        for s in rng.choice(len(combos), size=k, replace=False):
            t, env, ref, m, pres, fp = combos[s]
            precio = ref * fp * factor_marca[m] * rng.uniform(0.95, 1.08)
            filas.append((cat, perecible, dem, t, m, pres, precio))
    order = rng.permutation(len(filas))
    filas = [filas[i] for i in order][:n_skus]
    n = len(filas)
    precios = np.array([max(190, int(round(f[6] / 100.0) * 100 - 10)) for f in filas])
    costos = np.round(precios * rng.uniform(0.55, 0.80, n)).astype(int)
    prod = pd.DataFrame({
        "id_producto": [f"SKU-{i + 1:05d}" for i in range(n)],
        "nombre_producto": [f"{f[3]} {f[4]} {f[5]}" for f in filas],
        "categoria": [f[0] for f in filas],
        "marca": [f[4] for f in filas],
        "presentacion": [f[5] for f in filas],
        "perecible": ["S" if f[1] else "N" for f in filas],
        "precio_lista": precios,
        "costo_unitario": costos,
    })
    dem_cat = np.array([f[2] for f in filas])
    return prod, dem_cat


def generar_proveedores(rng, prod):
    cats = list(CATEGORIAS.keys())
    n_prov = max(len(cats), len(prod) // 15)  # al menos un proveedor por categoría
    ids = [f"PRV-{i + 1:03d}" for i in range(n_prov)]
    cat_de_prov = [cats[i % len(cats)] for i in range(n_prov)]
    sufijos = ["Distribuidora", "Comercial", "Alimentos", "Importadora", "Agroindustrial", "Logística"]
    nombres = [f"{sufijos[i % len(sufijos)]} {MARCAS[i % len(MARCAS)]} S.A." for i in range(n_prov)]
    perecibles_cat = {c: CATEGORIAS[c][0] for c in cats}
    plazo = np.array([rng.integers(1, 3) if perecibles_cat[c] else rng.integers(2, 6) for c in cat_de_prov])
    paises = rng.choice(PAISES_PROV, n_prov)
    prov = pd.DataFrame({"id_proveedor": ids, "nombre_proveedor": nombres, "pais": paises,
                         "plazo_entrega_dias": plazo})
    # asignar proveedor a cada producto (de su categoría)
    asign = []
    for cat in prod["categoria"]:
        cand = [i for i, c in enumerate(cat_de_prov) if c == cat]
        asign.append(ids[rng.choice(cand)])
    return prov, np.array(asign)


def generar_tiendas(rng, n_tiendas, fecha_ini):
    filas, factores, ncajas = [], [], []
    for i in range(n_tiendas):
        comuna, region = TIENDAS_BASE[i % len(TIENDAS_BASE)]
        hiper = (i % 3 == 0)
        formato = "Hipermercado" if hiper else "Supermercado"
        filas.append({
            "id_tienda": f"T{i + 1:02d}", "nombre_tienda": f"Cordillera {comuna}", "formato": formato,
            "comuna": comuna, "region": region,
            "fecha_apertura": (date(2005, 1, 1) + timedelta(days=int(rng.integers(0, 6200)))).isoformat(),
            "metros_cuadrados": int(rng.integers(6000, 12000) if hiper else rng.integers(1500, 3500)),
            "canal": "TIENDA",
        })
        factores.append(1.7 if hiper else 1.0)
        ncajas.append(8 if hiper else 4)
    filas.append({"id_tienda": f"T{n_tiendas + 1:02d}", "nombre_tienda": "Cordillera Online (CD Quilicura)",
                  "formato": "Online", "comuna": "Quilicura", "region": "Región Metropolitana",
                  "fecha_apertura": "2018-06-01", "metros_cuadrados": 9000, "canal": "WEB"})
    factores.append(1.2)
    ncajas.append(0)
    return pd.DataFrame(filas), np.array(factores), np.array(ncajas)


def digito_verificador(n):
    s, m = 0, 2
    for d in reversed(str(n)):
        s += int(d) * m
        m = 2 if m == 7 else m + 1
    r = 11 - (s % 11)
    return "0" if r == 11 else ("K" if r == 10 else str(r))


def generar_clientes(rng, n, fecha_ini):
    ruts = rng.choice(10_000_000, size=n, replace=False) + 40_000_000
    nom = rng.choice(NOMBRES, n)
    ap = rng.choice(APELLIDOS, n)
    ap2 = rng.choice(APELLIDOS, n)
    dias_atras = rng.integers(1, 3650, n)
    clientes = pd.DataFrame({
        "id_cliente": [f"C{i + 1:06d}" for i in range(n)],
        "rut": [f"{r}-{digito_verificador(r)}" for r in ruts],
        "nombre": nom,
        "apellido": [f"{a} {b}" for a, b in zip(ap, ap2)],
        "email": [f"{sin_tildes(a).lower()}.{sin_tildes(b).lower()}{i % 97}@example.com"
                  for i, (a, b) in enumerate(zip(nom, ap))],
        "telefono": [f"+569{x:08d}" for x in rng.integers(0, 10 ** 8, n)],
        "comuna": rng.choice(COMUNAS, n),
        "fecha_registro": [(fecha_ini - timedelta(days=int(d))).isoformat() for d in dias_atras],
        "segmento_fidelizacion": rng.choice(["Bronce", "Plata", "Oro"], n, p=[0.6, 0.3, 0.1]),
    })
    return clientes


# --------------------------------------------------------------------------------------
# Simulación de demanda, stock y reposición
# --------------------------------------------------------------------------------------
def simular(rng, cfg, prod, dem_cat, prov, prov_de_prod, tiendas, f_tienda, fechas):
    n_sk, n_st, D = len(prod), len(tiendas), len(fechas)
    cats = list(CATEGORIAS.keys())
    cat_idx_sku = np.array([cats.index(c) for c in prod["categoria"]])

    # Popularidad (Pareto aproximado)
    # Los bienes durables (demanda relativa baja) no pueden estar entre los más vendidos
    pop_raw = np.clip(rng.lognormal(0.0, 1.3, n_sk), 0.01, 12.0)
    pop_raw = np.where(dem_cat < 0.4, np.minimum(pop_raw, 1.5), pop_raw)
    pop = pop_raw * dem_cat
    pop = pop / pop.mean()
    es_popular = pop >= np.quantile(pop, 0.65)
    mediana = np.median(pop)

    # Surtido: los productos populares están en todas las tiendas, el resto en ~45%
    carry = np.zeros((n_st, n_sk), dtype=bool)
    for s in range(n_st):
        online = (s == n_st - 1)
        p_otros = 0.85 if online else 0.45
        carry[s] = es_popular | (rng.random(n_sk) < p_otros)
    pair_store, pair_sku = np.nonzero(carry)
    P = len(pair_store)

    lam_base = cfg["base_demanda"] * pop[pair_sku] * f_tienda[pair_store]
    cat_pair = cat_idx_sku[pair_sku]
    perecible_pair = (prod["perecible"].values[pair_sku] == "S")
    plazo_prov = prov.set_index("id_proveedor").loc[prov_de_prod, "plazo_entrega_dias"].values
    lead = plazo_prov[pair_sku].astype(int)

    # Estacionalidad
    mf = np.array([factor_mes_categoria(c) * MES_FACTOR_GENERAL for c in cats])  # (ncat, 12)
    semanas = (D // 7) + 2
    promo_pct = np.zeros((semanas, len(cats)), dtype=int)
    activa = rng.random((semanas, len(cats))) < 0.10
    promo_pct[activa] = rng.choice([15, 20, 25, 30], size=activa.sum())

    # Políticas de reposición: normal, subabastecida (quiebres) y sobreabastecida (sobrestock)
    u = rng.random(P)
    alta = pop[pair_sku] >= mediana
    sub = (u < 0.15) & alta
    sobre = (u >= 0.15) & (u < 0.30) & (~alta)
    R = np.ceil(lam_base * (lead + 2))
    S = np.ceil(lam_base * (lead + 7))
    R[sub] = np.ceil(lam_base[sub] * lead[sub] * 0.5)
    S[sub] = np.ceil(lam_base[sub] * (lead[sub] + 0.7))
    R[sobre] = np.ceil(lam_base[sobre] * (lead[sobre] + 40))
    S[sobre] = np.ceil(lam_base[sobre] * (lead[sobre] + 60))
    R = np.maximum(R, 2)
    S = np.maximum(S, R + 4)
    S = np.maximum(S, 6)
    S[sobre] = np.maximum(S[sobre], 24)
    R, S = R.astype(np.int64), S.astype(np.int64)

    p_merma = np.where(perecible_pair, 0.035, 0.0003)
    p_merma = np.where(perecible_pair & sobre, 0.07, p_merma)

    stock = S.copy()
    on_order = np.zeros(P, dtype=np.int64)
    maxlead = int(lead.max()) + 4
    llegadas = np.zeros((D + maxlead + 2, P), dtype=np.int64)

    vend = np.zeros((D, P), dtype=np.int32)
    cierre = np.zeros((D, P), dtype=np.int32)
    repu = np.zeros((D, P), dtype=np.int32)
    merm = np.zeros((D, P), dtype=np.int32)
    perd = np.zeros((D, P), dtype=np.int32)
    monto_pair = np.zeros(P)

    precio_sku = prod["precio_lista"].values.astype(float)
    precio_pair = precio_sku[pair_sku]

    for d in range(D):
        f = fechas[d]
        arr = llegadas[d]
        stock += arr
        on_order -= arr
        wk = d // 7
        promo_d = promo_pct[wk, cat_pair]
        mult_promo = np.where(promo_d > 0, 1.5, 1.0)
        lam = lam_base * DOW_FACTOR[f.weekday()] * mf[cat_pair, f.month - 1] * mult_promo
        lam = lam * rng.gamma(4.0, 0.25, P)
        dem = rng.poisson(lam)
        vendido = np.minimum(dem, stock)
        stock -= vendido
        m = rng.binomial(stock, p_merma)
        stock -= m
        pos = stock + on_order
        q = np.where(pos <= R, S - pos, 0)
        idx = np.flatnonzero(q > 0)
        if idx.size:
            retraso = np.where(rng.random(idx.size) < 0.05, rng.integers(1, 4, idx.size), 0)
            dia_llega = d + 1 + lead[idx] + retraso
            llegadas[dia_llega, idx] += q[idx]
            on_order[idx] += q[idx]
        vend[d] = vendido
        cierre[d] = stock
        repu[d] = arr
        merm[d] = m
        perd[d] = dem - vendido
        monto_pair += vendido * precio_pair * (1 - promo_d / 100.0)

    return dict(P=P, pair_store=pair_store, pair_sku=pair_sku, cat_pair=cat_pair, lam_base=lam_base,
                R=R, S=S, lead=lead, vend=vend, cierre=cierre, repu=repu, merm=merm, perd=perd,
                monto_pair=monto_pair, promo_pct=promo_pct, pop=pop, politica=np.where(sub, "sub", np.where(sobre, "sobre", "normal")),
                cats=cats)


# --------------------------------------------------------------------------------------
# Construcción de ventas (líneas de ticket)
# --------------------------------------------------------------------------------------
def construir_ventas_mes(rng, sim, d0, d1, fechas, prod, tiendas, ncajas, n_clientes, avg_lineas=4.0):
    P = sim["P"]
    u_m = sim["vend"][d0:d1]
    di, pi = np.nonzero(u_m)
    if di.size == 0:
        return None
    u = u_m[di, pi].astype(np.int64)
    k = np.ceil(u / 3).astype(np.int64)
    rep = np.repeat(np.arange(len(u)), k)
    j = np.arange(len(rep)) - np.repeat(np.cumsum(k) - k, k)
    qty = np.where(j < k[rep] - 1, 3, u[rep] - 3 * (k[rep] - 1))
    dia = di[rep] + d0
    pair = pi[rep]
    store = sim["pair_store"][pair]
    sku = sim["pair_sku"][pair]
    n = len(rep)

    key = rng.random(n)
    orden = np.lexsort((key, store, dia))
    dia, store, sku, qty, pair = dia[orden], store[orden], sku[orden], qty[orden], pair[orden]

    n_st = len(tiendas)
    gkey = dia.astype(np.int64) * n_st + store
    primero = np.r_[True, gkey[1:] != gkey[:-1]]
    nuevo = primero | (rng.random(n) < 1.0 / avg_lineas)
    tk = np.cumsum(nuevo) - 1
    tk_ini = np.maximum.accumulate(np.where(primero, tk, 0))
    seq = tk - tk_ini + 1
    pos_linea = np.arange(n)
    linea_ini = np.maximum.accumulate(np.where(nuevo, pos_linea, 0))
    nro_linea = pos_linea - linea_ini + 1

    idx_nuevo = np.flatnonzero(nuevo)
    nt = len(idx_nuevo)
    store_t = store[idx_nuevo]
    dia_t = dia[idx_nuevo]
    seq_t = seq[idx_nuevo]
    hora = 8 + rng.choice(len(HORA_PESOS), nt, p=HORA_PESOS)
    seg = hora * 3600 + rng.integers(0, 3600, nt)
    es_web_t = (store_t == n_st - 1)
    caja_t = np.where(es_web_t, 0, (rng.random(nt) * np.maximum(ncajas[store_t], 1)).astype(int) + 1)
    con_cliente = (rng.random(nt) < 0.55) | es_web_t
    cli_idx = (n_clientes * rng.random(nt) ** 2).astype(int)
    pago = np.where(es_web_t,
                    rng.choice(["Débito", "Crédito", "Transferencia"], nt, p=[0.45, 0.45, 0.10]),
                    rng.choice(["Débito", "Crédito", "Efectivo", "Transferencia"], nt, p=[0.40, 0.30, 0.25, 0.05]))

    base = np.datetime64(fechas[0].isoformat(), "s")
    ts_t = base + (dia_t.astype("timedelta64[D]")).astype("timedelta64[s]") + seg.astype("timedelta64[s]")
    fecha_str_t = (base.astype("datetime64[D]") + dia_t.astype("timedelta64[D]")).astype(str)
    cod_t = np.array([f"T{s + 1:02d}" for s in store_t])
    id_ticket_t = np.char.add(np.char.add(np.char.add(cod_t, "-"), np.char.replace(fecha_str_t, "-", "")),
                              np.char.add("-", np.char.zfill(seq_t.astype(str), 6)))
    t_de_linea = np.cumsum(nuevo) - 1
    id_ticket = id_ticket_t[t_de_linea]

    cats = sim["cats"]
    cat_sku = np.array([cats.index(c) for c in prod["categoria"]])
    desc = sim["promo_pct"][dia // 7, cat_sku[sku]]

    df = pd.DataFrame({
        "id_ticket": id_ticket,
        "id_linea": np.char.add(np.char.add(id_ticket, "-"), np.char.zfill(nro_linea.astype(str), 2)),
        "fecha_hora": pd.Series(ts_t[t_de_linea]).dt.strftime("%Y-%m-%d %H:%M:%S").values,
        "id_tienda": cod_t[t_de_linea],
        "id_caja": caja_t[t_de_linea],
        "id_producto": prod["id_producto"].values[sku],
        "cantidad": qty.astype(int),
        "precio_unitario": prod["precio_lista"].values[sku].astype(int),
        "descuento_pct": desc.astype(int),
        "id_cliente": np.where(con_cliente[t_de_linea],
                               np.char.add("C", np.char.zfill((cli_idx[t_de_linea] + 1).astype(str), 6)), ""),
        "medio_pago": pago[t_de_linea],
        "canal": np.where(es_web_t[t_de_linea], "WEB", "TIENDA"),
    })
    df.loc[df["canal"] == "WEB", "id_caja"] = -1
    df["id_caja"] = df["id_caja"].astype("Int64").where(df["id_caja"] != -1, pd.NA)
    df["id_cliente"] = df["id_cliente"].replace("", pd.NA)
    meta = dict(ticket_ts=pd.Series(ts_t), ticket_web=es_web_t, ticket_id=id_ticket_t,
                ticket_cli=np.where(con_cliente, cli_idx, -1), lineas_sku=sku, lineas_ticket=t_de_linea,
                lineas_store=store)
    return df, meta


# --------------------------------------------------------------------------------------
# Web (clics) y reseñas
# --------------------------------------------------------------------------------------
def construir_clics_mes(rng, df_ventas, meta, prod, pop, n_clientes, ratio_sesiones, ruta):
    web_mask = meta["ticket_web"]
    n_web = int(web_mask.sum())
    if n_web == 0:
        open(ruta, "w").close()
        return 0
    dispositivos = ["movil", "escritorio", "tablet"]
    origenes = ["directo", "buscador", "redes_sociales", "email"]
    skus_all = prod["id_producto"].values
    pw = pop / pop.sum()
    n_ev = 0
    ts_web = meta["ticket_ts"][web_mask].reset_index(drop=True)
    ids_web = meta["ticket_id"][web_mask]
    cli_web = meta["ticket_cli"][web_mask]
    lineas_web = {}
    mw = (df_ventas["canal"] == "WEB").values
    sub = df_ventas.loc[mw, ["id_ticket", "id_producto"]]
    for tid, pid in zip(sub["id_ticket"].values, sub["id_producto"].values):
        lineas_web.setdefault(tid, []).append(pid)
    with open(ruta, "w", encoding="utf-8", newline="\n") as fh:
        def emit(sesion, ts, evento, pid, cli, ticket, disp, org):
            nonlocal n_ev
            reg = {"id_sesion": sesion, "ts_evento": ts.strftime("%Y-%m-%dT%H:%M:%S"), "evento": evento,
                   "id_producto": pid, "id_cliente": cli, "id_ticket": ticket,
                   "contexto": {"dispositivo": disp, "origen": org}}
            fh.write(json.dumps(reg, ensure_ascii=False) + "\n")
            n_ev += 1
        # sesiones con compra
        for i in range(n_web):
            tid = ids_web[i]
            ts = ts_web.iloc[i]
            disp = dispositivos[int(rng.integers(0, 3))]
            org = origenes[int(rng.integers(0, 4))]
            cli = f"C{cli_web[i] + 1:06d}" if cli_web[i] >= 0 else None
            ses = f"S-{tid}"
            t = ts - pd.Timedelta(minutes=int(rng.integers(5, 40)))
            for pid in lineas_web.get(tid, [])[:4]:
                emit(ses, t, "vista_producto", pid, cli, None, disp, org)
                t = t + pd.Timedelta(seconds=int(rng.integers(20, 200)))
                emit(ses, t, "agregar_carrito", pid, cli, None, disp, org)
            emit(ses, ts, "compra", None, cli, tid, disp, org)
        # sesiones sin compra
        n_extra = int(n_web * ratio_sesiones)
        for i in range(n_extra):
            ts = ts_web.iloc[int(rng.integers(0, n_web))] - pd.Timedelta(minutes=int(rng.integers(0, 600)))
            disp = dispositivos[int(rng.integers(0, 3))]
            org = origenes[int(rng.integers(0, 4))]
            cli = f"C{int(n_clientes * rng.random() ** 2) + 1:06d}" if rng.random() < 0.6 else None
            ses = f"S-X{int(ts.timestamp())}-{i}"
            for pid in rng.choice(skus_all, size=int(rng.integers(1, 4)), p=pw):
                emit(ses, ts, "vista_producto", pid, cli, None, disp, org)
                ts = ts + pd.Timedelta(seconds=int(rng.integers(10, 120)))
                if rng.random() < 0.25:
                    emit(ses, ts, "agregar_carrito", pid, cli, None, disp, org)
    return n_ev


FR_POS = ["Excelente producto, lo recomiendo.", "Muy buena calidad para el precio.", "Llegó en buen estado y fresco.",
          "Lo compro siempre, nunca falla.", "Buen sabor, a toda la familia le gustó.", "Cumple con lo que promete."]
FR_NEU = ["Está bien, nada especial.", "Cumple, aunque el precio subió.", "Normal, esperaba algo mejor.",
          "El envase podría ser más práctico."]
FR_NEG = ["No me gustó, la calidad bajó.", "Llegó en mal estado.", "Muy caro para lo que ofrece.",
          "Compré y venía con la fecha muy cercana al vencimiento."]
FR_QUIEBRE = ["Fui tres veces y siempre estaba agotado.", "Nunca hay stock de este producto en la tienda.",
              "Lo busqué en la góndola y estaba vacío otra vez.", "Pedí por la web y me anularon el producto por falta de stock.",
              "Siempre sin stock, tendré que cambiar de supermercado."]
FR_SOBRE = ["La góndola estaba repleta y varios con fecha próxima a vencer.", "Había cajas y cajas, y muchos productos vencidos.",
            "Encontré productos con fecha vencida en la góndola."]


def construir_resenas_mes(rng, sim, prod, tiendas, d0, d1, n_lineas, fechas, mes_tag, ruta):
    P = sim["P"]
    n_res = max(30, int(n_lineas * 0.004))
    vend = sim["vend"][d0:d1].sum(axis=0).astype(float)
    perd = sim["perd"][d0:d1].sum(axis=0).astype(float)
    merm = sim["merm"][d0:d1].sum(axis=0).astype(float)
    def muestreo(w, n):
        if w.sum() <= 0:
            w = np.ones_like(w)
        return rng.choice(P, size=n, p=w / w.sum())
    tipos = rng.choice(["generica", "quiebre", "sobre"], n_res, p=[0.68, 0.24, 0.08])
    par = np.empty(n_res, dtype=int)
    for t, w in (("generica", vend), ("quiebre", perd), ("sobre", merm)):
        m = tipos == t
        if m.any():
            par[m] = muestreo(w, int(m.sum()))
    with open(ruta, "w", encoding="utf-8", newline="\n") as fh:
        for i in range(n_res):
            p = par[i]
            sku = sim["pair_sku"][p]
            st = sim["pair_store"][p]
            if tipos[i] == "quiebre":
                texto, punt = FR_QUIEBRE[int(rng.integers(0, len(FR_QUIEBRE)))], int(rng.choice([1, 2], p=[0.5, 0.5]))
            elif tipos[i] == "sobre":
                texto, punt = FR_SOBRE[int(rng.integers(0, len(FR_SOBRE)))], int(rng.choice([2, 3]))
            else:
                r = rng.random()
                if r < 0.62:
                    texto, punt = FR_POS[int(rng.integers(0, len(FR_POS)))], int(rng.choice([4, 5]))
                elif r < 0.85:
                    texto, punt = FR_NEU[int(rng.integers(0, len(FR_NEU)))], 3
                else:
                    texto, punt = FR_NEG[int(rng.integers(0, len(FR_NEG)))], int(rng.choice([1, 2]))
            texto = f"{prod['nombre_producto'].values[sku]}: {texto}"
            if rng.random() < 0.05:
                texto = sin_tildes(texto).lower()
            dia = int(rng.integers(d0, d1))
            reg = {"id_resena": f"R{mes_tag.replace('-', '')}{i + 1:05d}", "fecha": fechas[dia].isoformat(),
                   "id_producto": prod["id_producto"].values[sku], "id_tienda": f"T{st + 1:02d}",
                   "canal": "WEB" if st == len(tiendas) - 1 else "TIENDA", "puntuacion": punt, "texto": texto}
            fh.write(json.dumps(reg, ensure_ascii=False) + "\n")
    return n_res


# --------------------------------------------------------------------------------------
# Inventario
# --------------------------------------------------------------------------------------
def construir_inventario_mes(sim, prod, d0, d1, fechas):
    dm = d1 - d0
    P = sim["P"]
    fechas_m = np.array([f.isoformat() for f in fechas[d0:d1]])
    cod_store = np.array([f"T{s + 1:02d}" for s in sim["pair_store"]])
    cod_sku = prod["id_producto"].values[sim["pair_sku"]]
    return pd.DataFrame({
        "fecha": np.repeat(fechas_m, P),
        "id_tienda": np.tile(cod_store, dm),
        "id_producto": np.tile(cod_sku, dm),
        "stock_cierre": sim["cierre"][d0:d1].ravel(),
        "unidades_repuestas": sim["repu"][d0:d1].ravel(),
        "unidades_merma": sim["merm"][d0:d1].ravel(),
    })


# --------------------------------------------------------------------------------------
# Defectos controlados
# --------------------------------------------------------------------------------------
class RegistroDefectos:
    def __init__(self):
        self.filas = []

    def add(self, archivo, tipo, n):
        if n > 0:
            self.filas.append({"archivo": archivo, "tipo_defecto": tipo, "filas_afectadas": int(n)})


def _muestra_idx(rng, n, frac):
    k = int(round(n * frac))
    return rng.choice(n, size=min(k, n), replace=False) if k > 0 else np.array([], dtype=int)


def inyectar_defectos_ventas(rng, df, tasa, reg, nombre, skus_validos):
    df = df.copy()
    n = len(df)
    for col, frac, tipo in (("cantidad", 0.20, "nulo_cantidad"), ("id_producto", 0.20, "nulo_id_producto"),
                            ("precio_unitario", 0.15, "nulo_precio_unitario")):
        idx = _muestra_idx(rng, n, tasa * frac)
        df[col] = df[col].astype(object)
        df.iloc[idx, df.columns.get_loc(col)] = None
        reg.add(nombre, tipo, len(idx))
    idx = _muestra_idx(rng, n, tasa * 0.15)
    ff = pd.to_datetime(df.iloc[idx]["fecha_hora"]).dt.strftime("%d/%m/%Y %H:%M")
    df.iloc[idx, df.columns.get_loc("fecha_hora")] = ff.values
    reg.add(nombre, "fecha_hora_formato_dd/mm/aaaa", len(idx))
    idx = _muestra_idx(rng, n, tasa * 0.10)
    df.iloc[idx, df.columns.get_loc("id_producto")] = [f"SKU-9{int(x):04d}" for x in rng.integers(0, 9999, len(idx))]
    reg.add(nombre, "sku_inexistente_en_catalogo", len(idx))
    idx = _muestra_idx(rng, n, tasa * 0.10)
    df["cantidad"] = df["cantidad"].astype(object)
    df.iloc[idx, df.columns.get_loc("cantidad")] = [(-1 if rng.random() < 0.5 else 0) * 1 for _ in idx]
    reg.add(nombre, "cantidad_cero_o_negativa", len(idx))
    idx = _muestra_idx(rng, n, tasa * 0.10)
    col = df.columns.get_loc("id_tienda")
    df.iloc[idx, col] = [v.lower() if rng.random() < 0.5 else v.replace("T0", "T") for v in df.iloc[idx, col]]
    reg.add(nombre, "codigo_tienda_inconsistente", len(idx))
    idx = _muestra_idx(rng, n, tasa * 0.10)
    col = df.columns.get_loc("precio_unitario")
    df["precio_unitario"] = df["precio_unitario"].astype(object)
    df.iloc[idx, col] = [f"${v:,}".replace(",", ".") if v is not None and not pd.isna(v) else v for v in df.iloc[idx, col]]
    reg.add(nombre, "precio_con_simbolo_y_separador_miles", len(idx))
    idx = _muestra_idx(rng, n, tasa * 0.20)
    dup = df.iloc[idx]
    reg.add(nombre, "filas_duplicadas", len(idx))
    df = pd.concat([df, dup]).sort_index(kind="stable").reset_index(drop=True)
    return df


def inyectar_defectos_inventario(rng, df, tasa, reg, nombre):
    df = df.copy()
    n = len(df)
    idx = _muestra_idx(rng, n, tasa * 0.20)
    df["stock_cierre"] = df["stock_cierre"].astype(object)
    df.iloc[idx, df.columns.get_loc("stock_cierre")] = None
    reg.add(nombre, "nulo_stock_cierre", len(idx))
    idx = _muestra_idx(rng, n, tasa * 0.20)
    df.iloc[idx, df.columns.get_loc("stock_cierre")] = [-int(x) for x in rng.integers(1, 20, len(idx))]
    reg.add(nombre, "stock_negativo", len(idx))
    idx = _muestra_idx(rng, n, tasa * 0.10)
    df.iloc[idx, df.columns.get_loc("id_producto")] = [f"SKU-9{int(x):04d}" for x in rng.integers(0, 9999, len(idx))]
    reg.add(nombre, "sku_inexistente_en_catalogo", len(idx))
    idx = _muestra_idx(rng, n, tasa * 0.10)
    ff = pd.to_datetime(df.iloc[idx]["fecha"]).dt.strftime("%d-%m-%Y")
    df.iloc[idx, df.columns.get_loc("fecha")] = ff.values
    reg.add(nombre, "fecha_formato_dd-mm-aaaa", len(idx))
    idx = _muestra_idx(rng, n, tasa * 0.20)
    dup = df.iloc[idx]
    reg.add(nombre, "filas_duplicadas", len(idx))
    df = pd.concat([df, dup]).sort_index(kind="stable").reset_index(drop=True)
    return df


def truncar_archivo(ruta):
    tam = os.path.getsize(ruta)
    with open(ruta, "r+b") as fh:
        fh.seek(max(0, tam - 4096))
        cola = fh.read()
        pos = cola.rfind(b"\n", 0, len(cola) - 1)
        corte = (tam - len(cola)) + pos + 1 + 17
        fh.truncate(min(corte, tam - 1))


# --------------------------------------------------------------------------------------
# KPIs de referencia (solucionario del docente, calculados sobre datos SIN defectos)
# --------------------------------------------------------------------------------------
def md_tabla(df):
    cols = list(df.columns)
    out = ["| " + " | ".join(cols) + " |", "|" + "|".join(["---"] * len(cols)) + "|"]
    for _, r in df.iterrows():
        out.append("| " + " | ".join(str(r[c]) for c in cols) + " |")
    return "\n".join(out)


def calcular_kpis(sim, prod, tiendas, D):
    n_sk = len(prod)
    sku = sim["pair_sku"]
    st = sim["pair_store"]
    unid_pair = sim["vend"].sum(axis=0).astype(float)
    stock_prom_pair = sim["cierre"].mean(axis=0)
    quiebre_dias_pair = (sim["cierre"] == 0).sum(axis=0).astype(float)
    merma_pair = sim["merm"].sum(axis=0).astype(float)
    perd_pair = sim["perd"].sum(axis=0).astype(float)

    def agg(vals, keys, n):
        return np.bincount(keys, weights=vals, minlength=n)

    pares_dia_sku = np.bincount(sku, minlength=n_sk) * D
    k = pd.DataFrame({
        "id_producto": prod["id_producto"], "nombre_producto": prod["nombre_producto"],
        "categoria": prod["categoria"],
        "unidades_vendidas": agg(unid_pair, sku, n_sk).astype(int),
        "monto_vendido": np.round(agg(sim["monto_pair"], sku, n_sk)).astype(int),
        "stock_promedio_total": np.round(agg(stock_prom_pair, sku, n_sk), 2),
        "unidades_merma": agg(merma_pair, sku, n_sk).astype(int),
        "demanda_insatisfecha_unidades": agg(perd_pair, sku, n_sk).astype(int),
        "tasa_quiebre": np.round(agg(quiebre_dias_pair, sku, n_sk) / np.maximum(pares_dia_sku, 1), 4),
    })
    ventas_dia = k["unidades_vendidas"] / D
    k["dias_inventario"] = np.where(ventas_dia > 0, np.round(k["stock_promedio_total"] / ventas_dia.replace(0, np.nan), 1), np.nan)
    k["rotacion_anualizada"] = np.where(k["stock_promedio_total"] > 0,
                                        np.round(k["unidades_vendidas"] / k["stock_promedio_total"].replace(0, np.nan) * (365.0 / D), 2), np.nan)
    k = k.sort_values("monto_vendido", ascending=False).reset_index(drop=True)
    acum = k["monto_vendido"].cumsum() / max(k["monto_vendido"].sum(), 1)
    k["clase_abc"] = np.where(acum <= 0.80, "A", np.where(acum <= 0.95, "B", "C"))
    k["diagnostico_stock"] = np.where(k["tasa_quiebre"] > 0.15, "quiebre_recurrente",
                                      np.where(k["dias_inventario"] > 60, "sobrestock", "normal"))
    n_st = len(tiendas)
    pares_dia_st = np.bincount(st, minlength=n_st) * D
    kt = pd.DataFrame({
        "id_tienda": tiendas["id_tienda"], "nombre_tienda": tiendas["nombre_tienda"],
        "unidades_vendidas": agg(unid_pair, st, n_st).astype(int),
        "monto_vendido": np.round(agg(sim["monto_pair"], st, n_st)).astype(int),
        "tasa_quiebre": np.round(agg(quiebre_dias_pair, st, n_st) / np.maximum(pares_dia_st, 1), 4),
        "unidades_merma": agg(merma_pair, st, n_st).astype(int),
    })
    return k, kt


# --------------------------------------------------------------------------------------
# Programa principal
# --------------------------------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser(description="Generador de datos sintéticos: caso Cordillera Retail (BIY7131)")
    ap.add_argument("--preset", choices=list(PRESETS), default="estandar")
    ap.add_argument("--salida", default="../salida/estandar")
    ap.add_argument("--semilla", type=int, default=20250101)
    ap.add_argument("--periodo", type=int, default=int(os.environ["PERIODO_DATOS"]) if os.environ.get("PERIODO_DATOS") else None,
                    help="periodo de los datos (por defecto, el periodo anterior al actual: el año anterior a hoy)")
    ap.add_argument("--fecha-inicio", default=None, help="sobrescribe el 1 de enero del periodo de los datos")
    ap.add_argument("--dias", type=int, default=None, help="sobrescribe los días del preset")
    ap.add_argument("--tasa-defectos", type=float, default=0.012, help="fracción base de filas con defectos")
    ap.add_argument("--sin-defectos", action="store_true", help="datos limpios (útil para pruebas)")
    ap.add_argument("--ratio-sesiones", type=float, default=3.0, help="sesiones web sin compra por cada compra")
    args = ap.parse_args()

    t0 = time.time()
    cfg = dict(PRESETS[args.preset])
    if args.dias:
        cfg["dias"] = args.dias
    periodo = args.periodo or (date.today().year - 1)
    fecha_ini = date.fromisoformat(args.fecha_inicio) if args.fecha_inicio else date(periodo, 1, 1)
    periodo = fecha_ini.year
    # El catálogo (productos, proveedores, tiendas y clientes) se genera siempre con la misma semilla: los nombres no
    # cambian de un periodo a otro. Las ventas, el inventario y las reseñas dependen del periodo.
    rng = np.random.default_rng(args.semilla)
    D = cfg["dias"]
    fechas = [fecha_ini + timedelta(days=i) for i in range(D)]
    out = Path(args.salida)
    for sub in ("maestros", "staging", "resenas", "docente"):
        (out / sub).mkdir(parents=True, exist_ok=True)

    print(f"[1/6] Maestros ({args.preset}: {cfg['n_skus']} SKU, {cfg['n_tiendas']}+1 tiendas, {D} días)")
    prod, dem_cat = generar_catalogo(rng, cfg["n_skus"])
    prov, prov_de_prod = generar_proveedores(rng, prod)
    prod["id_proveedor"] = prov_de_prod
    tiendas, f_tienda, ncajas = generar_tiendas(rng, cfg["n_tiendas"], fecha_ini)
    clientes = generar_clientes(rng, cfg["n_clientes"], fecha_ini)

    if periodo != 2025:  # 2025 es el periodo de referencia: conserva la secuencia original de números aleatorios
        rng = np.random.default_rng([args.semilla, periodo])
    print("[2/6] Simulación de demanda, stock y reposición")
    sim = simular(rng, cfg, prod, dem_cat, prov, prov_de_prod, tiendas, f_tienda, fechas)
    print(f"      pares tienda-producto: {sim['P']:,}  | unidades vendidas: {int(sim['vend'].sum()):,}")

    # parámetros de stock (referencia para alertas y análisis)
    par = pd.DataFrame({
        "id_tienda": [f"T{s + 1:02d}" for s in sim["pair_store"]],
        "id_producto": prod["id_producto"].values[sim["pair_sku"]],
        "demanda_diaria_estimada": np.round(sim["lam_base"], 3),
        "punto_reorden": sim["R"], "stock_objetivo": sim["S"], "plazo_entrega_dias": sim["lead"],
    })
    prod_out = prod[["id_producto", "nombre_producto", "categoria", "marca", "presentacion", "perecible",
                     "precio_lista", "costo_unitario", "id_proveedor"]]
    prod_out.to_csv(out / "maestros" / "productos.csv", index=False, encoding="utf-8")
    tiendas.to_csv(out / "maestros" / "tiendas.csv", index=False, encoding="utf-8")
    prov.to_csv(out / "maestros" / "proveedores.csv", index=False, encoding="utf-8")
    clientes.to_csv(out / "maestros" / "clientes.csv", index=False, encoding="utf-8")
    par.to_csv(out / "maestros" / "parametros_stock.csv", index=False, encoding="utf-8")

    # meses
    meses = {}
    for i, f in enumerate(fechas):
        meses.setdefault(f.strftime("%Y-%m"), []).append(i)
    tags = list(meses)
    reg = RegistroDefectos()
    idx_trunc = idx_alt = None
    if not args.sin_defectos and len(tags) >= 2:
        idx_trunc = max(1, int(0.55 * len(tags)))
        idx_alt = int(0.80 * len(tags))
        if idx_alt == idx_trunc or idx_alt >= len(tags):
            idx_alt = None
    print(f"[3/6] Ventas, inventario y reseñas por mes ({len(tags)} meses)")
    tot = dict(ventas=0, inventario=0, resenas=0)
    manifiesto = []
    skus_validos = set(prod["id_producto"])
    for mi, tag in enumerate(tags):
        d0, d1 = meses[tag][0], meses[tag][-1] + 1
        res = construir_ventas_mes(rng, sim, d0, d1, fechas, prod, tiendas, ncajas, cfg["n_clientes"])
        inv = construir_inventario_mes(sim, prod, d0, d1, fechas)
        if res is not None:
            dfv, meta = res
            n_l = len(dfv)
            tot["resenas"] += construir_resenas_mes(rng, sim, prod, tiendas, d0, d1, n_l, fechas, tag,
                                                    out / "resenas" / f"resenas_{tag}.jsonl")
        else:
            dfv, n_l = pd.DataFrame(), 0
        nombre_v, nombre_i = f"ventas_{tag}.csv", f"inventario_{tag}.csv"
        if not args.sin_defectos:
            if n_l:
                dfv = inyectar_defectos_ventas(rng, dfv, args.tasa_defectos, reg, nombre_v, skus_validos)
            inv = inyectar_defectos_inventario(rng, inv, args.tasa_defectos, reg, nombre_i)
        tot["ventas"] += len(dfv)
        tot["inventario"] += len(inv)
        rv, ri = out / "staging" / nombre_v, out / "staging" / nombre_i
        formato_v = "estandar"
        if mi == idx_alt:
            formato_v = "legado"  # al exportar: separador ';' y encabezados en mayúsculas
            reg.add(nombre_v, "archivo_formato_legado_separador_punto_y_coma_y_encabezados_en_mayusculas", len(dfv))
        if mi == idx_trunc:
            formato_v = "truncado"  # al exportar: la última línea queda incompleta (17 caracteres)
            reg.add(nombre_v, "archivo_truncado_ultima_linea_incompleta", 1)
        dfv.to_csv(rv, index=False, encoding="utf-8")
        inv.to_csv(ri, index=False, encoding="utf-8")
        manifiesto.append(dict(archivo=nombre_v, dataset="ventas", formato=formato_v, filas=int(len(dfv))))
        manifiesto.append(dict(archivo=nombre_i, dataset="inventario", formato="estandar", filas=int(len(inv))))
        print(f"      {tag}: ventas {len(dfv):>9,} | inventario {len(inv):>9,}")
        del dfv, inv

    # El streaming continúa donde termina el histórico: el stock de cierre del último día
    pd.DataFrame({
        "id_tienda": [f"T{s + 1:02d}" for s in sim["pair_store"]],
        "id_producto": prod["id_producto"].values[sim["pair_sku"]],
        "stock": sim["cierre"][-1],
    }).to_csv(out / "maestros" / "stock_inicial.csv", index=False, encoding="utf-8")
    (out / "staging" / "manifest.json").write_text(json.dumps(manifiesto, ensure_ascii=False, indent=2), encoding="utf-8")
    print("[4/6] Solucionario del docente (KPIs sobre datos sin defectos)")
    k, kt = calcular_kpis(sim, prod, tiendas, D)
    k.to_csv(out / "docente" / "kpi_productos_referencia.csv", index=False, encoding="utf-8")
    kt.to_csv(out / "docente" / "kpi_tiendas_referencia.csv", index=False, encoding="utf-8")
    pd.DataFrame(reg.filas).to_csv(out / "docente" / "defectos_inyectados.csv", index=False, encoding="utf-8")
    con_ventas = k[k["unidades_vendidas"] > 0]
    top_u = con_ventas.sort_values("unidades_vendidas", ascending=False).head(10)[
        ["id_producto", "nombre_producto", "categoria", "unidades_vendidas", "monto_vendido"]]
    bot_u = con_ventas.sort_values("unidades_vendidas", ascending=True).head(10)[
        ["id_producto", "nombre_producto", "categoria", "unidades_vendidas", "monto_vendido"]]
    top_m = k.head(10)[["id_producto", "nombre_producto", "categoria", "monto_vendido", "unidades_vendidas"]]
    abc = k["clase_abc"].value_counts().reindex(["A", "B", "C"]).fillna(0).astype(int)
    diag = k["diagnostico_stock"].value_counts()
    cat_resumen = k.groupby("categoria").agg(unidades=("unidades_vendidas", "sum"), monto=("monto_vendido", "sum"),
                                              merma=("unidades_merma", "sum")).reset_index().sort_values("monto", ascending=False)
    share20 = float(con_ventas.sort_values("monto_vendido", ascending=False).head(int(0.2 * len(k)))["monto_vendido"].sum()
                    / max(k["monto_vendido"].sum(), 1))
    with open(out / "docente" / "solucionario_resumen.md", "w", encoding="utf-8") as fh:
        fh.write("# Solucionario de referencia (SOLO DOCENTE)\n\n")
        fh.write("Calculado sobre la simulación **antes** de inyectar defectos. Los estudiantes trabajan con datos con "
                 "defectos, por lo que sus cifras pueden diferir levemente de estas hasta que limpien los datos "
                 "(duplicados, cantidades inválidas, SKU inexistentes, etc.).\n\n")
        fh.write(f"- Periodo: {fechas[0]} a {fechas[-1]} ({D} días)\n")
        fh.write(f"- Unidades vendidas: {int(k['unidades_vendidas'].sum()):,}\n")
        fh.write(f"- Monto vendido (CLP, con descuentos): {int(k['monto_vendido'].sum()):,}\n")
        fh.write(f"- Productos sin ninguna venta en el periodo: {int((k['unidades_vendidas'] == 0).sum())}\n")
        fh.write(f"- El 20% de los productos concentra el {share20 * 100:.1f}% del monto vendido\n")
        fh.write(f"- Clasificación ABC (productos): A={abc['A']}, B={abc['B']}, C={abc['C']}\n")
        fh.write(f"- Diagnóstico de stock (productos): {', '.join(f'{a}={b}' for a, b in diag.items())}\n\n")
        fh.write("## Top 10 por unidades vendidas\n\n" + md_tabla(top_u) + "\n\n")
        fh.write("## Bottom 10 por unidades vendidas (solo productos con al menos 1 venta)\n\n" + md_tabla(bot_u) + "\n\n")
        fh.write("## Top 10 por monto vendido\n\n" + md_tabla(top_m) + "\n\n")
        fh.write("## Ventas y merma por categoría\n\n" + md_tabla(cat_resumen) + "\n\n")
        fh.write("## Tiendas\n\n" + md_tabla(kt) + "\n\n")
        fh.write("## Productos con quiebre recurrente (tasa de quiebre > 15%), 10 con más demanda insatisfecha\n\n")
        fh.write(md_tabla(k[k["diagnostico_stock"] == "quiebre_recurrente"].sort_values("demanda_insatisfecha_unidades", ascending=False).head(10)[
            ["id_producto", "nombre_producto", "tasa_quiebre", "demanda_insatisfecha_unidades"]]) + "\n\n")
        fh.write("## Productos con sobrestock (días de inventario > 60), 10 con mayor stock promedio\n\n")
        fh.write(md_tabla(k[k["diagnostico_stock"] == "sobrestock"].sort_values("stock_promedio_total", ascending=False).head(10)[
            ["id_producto", "nombre_producto", "stock_promedio_total", "dias_inventario", "unidades_merma"]]) + "\n")

    print("[5/6] Metadatos")
    meta = dict(version_generador=VERSION, preset=args.preset, parametros=cfg, semilla=args.semilla, periodo=periodo,
                fecha_inicio=fechas[0].isoformat(), fecha_fin=fechas[-1].isoformat(), dias=D,
                sin_defectos=bool(args.sin_defectos), tasa_defectos=args.tasa_defectos,
                filas=dict(tot, productos=len(prod), tiendas=len(tiendas), clientes=len(clientes),
                           parametros_stock=len(par)),
                segundos=round(time.time() - t0, 1))
    with open(out / "docente" / "metadatos_generacion.json", "w", encoding="utf-8") as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=2)
    print("[6/6] Valores de control")
    from controles_retail import escribir as escribir_controles
    escribir_controles(out, periodo)
    print(f"      Listo en {round(time.time() - t0, 1)} s. Periodo de los datos: {periodo}. Filas: {tot}")


if __name__ == "__main__":
    main()
