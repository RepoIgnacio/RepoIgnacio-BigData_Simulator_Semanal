"""Transformación de eventos de Cordillera Retail para Amazon Data Firehose."""
import base64
import json
import re
from datetime import timezone, datetime

TIPOS = ("venta_pos", "movimiento_inventario")
MOVIMIENTOS = ("venta", "reposicion", "merma", "quiebre", "ajuste")
RE_TIENDA = re.compile(r"^T\d{2}$")
RE_PRODUCTO = re.compile(r"^SKU-\d{5}$")


def _entero(valor):
    if isinstance(valor, bool):
        raise ValueError("no es un entero")
    if isinstance(valor, int):
        return valor
    if isinstance(valor, str) and re.fullmatch(r"-?\d+", valor.strip()):
        return int(valor.strip())
    raise ValueError("no es un entero")


def transformar(evento):
    if not isinstance(evento, dict) or evento.get("tipo_evento") not in TIPOS:
        raise ValueError("tipo_evento no permitido")
    tipo = evento["tipo_evento"]
    if not RE_TIENDA.match(evento["id_tienda"]):
        raise ValueError("id_tienda inválido")
    if not RE_PRODUCTO.match(evento["id_producto"]):
        raise ValueError("id_producto inválido")

    fecha = datetime.fromisoformat(evento["ts_evento"].replace("Z", "+00:00"))
    if fecha.tzinfo is None:
        raise ValueError("Falta zona horaria")
    fecha = fecha.astimezone(timezone.utc)

    salida = {
        "tipo_evento": tipo,
        "id_tienda": evento["id_tienda"],
        "id_producto": evento["id_producto"],
        "id_ticket": None,
        "id_linea": None,
        "id_caja": None,
        "cantidad": None,
        "precio_unitario": None,
        "descuento_pct": None,
        "monto": None,
        "id_cliente": None,
        "medio_pago": None,
        "canal": None,
        "tipo_movimiento": None,
        "stock_resultante": None,
        "fecha_utc": fecha.date().isoformat(),
        "hora_utc": fecha.strftime("%H:%M:%S"),
        "minuto_utc": fecha.strftime("%Y-%m-%d %H:%M"),
        "evento_utc": fecha.isoformat(),
        "ingesta_utc": evento.get("ingesta_utc"),
    }

    if tipo == "venta_pos":
        linea = evento["id_linea"]
        if not isinstance(linea, str) or not linea.strip():
            raise ValueError("Falta id_linea")
        cantidad = _entero(evento["cantidad"])
        precio = _entero(evento["precio_unitario"])
        descuento = 0 if evento.get("descuento_pct") is None else _entero(evento["descuento_pct"])
        if cantidad <= 0:
            raise ValueError("Cantidad inválida")
        if precio <= 0:
            raise ValueError("Precio inválido")
        if not 0 <= descuento <= 100:
            raise ValueError("Descuento inválido")
        salida.update({
            "id_ticket": evento.get("id_ticket"),
            "id_linea": linea,
            "id_caja": evento.get("id_caja"),
            "cantidad": cantidad,
            "precio_unitario": precio,
            "descuento_pct": descuento,
            "monto": (cantidad * precio * (100 - descuento) + 50) // 100,
            "id_cliente": evento.get("id_cliente"),
            "medio_pago": evento.get("medio_pago"),
            "canal": evento.get("canal"),
        })
    else:
        if evento["tipo_movimiento"] not in MOVIMIENTOS:
            raise ValueError("tipo_movimiento inválido")
        cantidad = _entero(evento["cantidad"])
        stock = _entero(evento["stock_resultante"])
        if cantidad < 0:
            raise ValueError("Cantidad inválida")
        if stock < 0:
            raise ValueError("Stock negativo")
        salida.update({
            "tipo_movimiento": evento["tipo_movimiento"],
            "cantidad": cantidad,
            "stock_resultante": stock,
        })
    return salida


def lambda_handler(event, context):
    resultados = []
    for registro in event["records"]:
        salida = {"recordId": registro["recordId"], "data": registro["data"]}
        try:
            original = base64.b64decode(registro["data"], validate=True)
            evento = transformar(json.loads(original))
            linea = json.dumps(evento, allow_nan=False) + "\n"
            salida["data"] = base64.b64encode(linea.encode()).decode("ascii")
            salida["result"] = "Ok"
        except (KeyError, ValueError, AttributeError, TypeError, OverflowError) as error:
            print("Registro inválido", registro["recordId"], type(error).__name__, error)
            salida["result"] = "ProcessingFailed"
        resultados.append(salida)
    return {"records": resultados}
