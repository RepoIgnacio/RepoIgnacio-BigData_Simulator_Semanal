#!/usr/bin/env python3
"""Genera frontend/public/insumos/streaming/prueba_firehose.json, el evento de prueba de la función Lambda."""
import base64
import json
from pathlib import Path

venta = {
    "tipo_evento": "venta_pos", "id_ticket": "T01-20260504-S000741", "id_linea": "T01-20260504-S000741-01",
    "id_tienda": "T01", "id_caja": 3, "id_producto": "SKU-00012", "cantidad": 2, "precio_unitario": 2490,
    "descuento_pct": 0, "id_cliente": "C000123", "medio_pago": "Débito", "canal": "TIENDA",
    "ts_evento": "2026-05-04T12:05:32.350Z", "ingesta_utc": "2026-05-04T12:05:32.900+00:00",
}
registros = [
    ("r1", venta),
    ("r2", {**venta, "id_linea": "T01-20260504-S000742-01", "precio_unitario": -1}),
    ("r3", dict(venta)),
    ("r4", {
        "tipo_evento": "movimiento_inventario", "id_tienda": "T01", "id_producto": "SKU-00012", "tipo_movimiento": "venta",
        "cantidad": 2, "stock_resultante": 4, "ts_evento": "2026-05-04T12:05:32.350Z", "ingesta_utc": "2026-05-04T12:05:32.900+00:00",
    }),
    ("r5", {
        "tipo_evento": "movimiento_inventario", "id_tienda": "T01", "id_producto": "SKU-00012", "tipo_movimiento": "venta",
        "cantidad": 2, "stock_resultante": -3, "ts_evento": "2026-05-04T12:05:33.100Z", "ingesta_utc": "2026-05-04T12:05:33.600+00:00",
    }),
]
salida = {"records": [
    {"recordId": rid, "data": base64.b64encode((json.dumps(ev, ensure_ascii=False) + "\n").encode("utf-8")).decode("ascii")}
    for rid, ev in registros
]}
destino = Path(__file__).resolve().parent.parent / "frontend" / "public" / "insumos" / "streaming" / "prueba_firehose.json"
destino.write_text(json.dumps(salida, indent=2) + "\n", encoding="utf-8")
print("escrito", destino)
