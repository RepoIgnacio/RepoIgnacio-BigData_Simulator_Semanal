"""Productor de laboratorio: Centro de datos de Cordillera Retail -> Kinesis Data Streams.

Lee los eventos (ventas del punto de venta y movimientos de inventario) que publica el Centro de datos
y los envía a tu flujo de Kinesis. En modo --prueba solo los muestra en pantalla.
"""
import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone


def leer_feed(fuente, despues, limite):
    url = f"{fuente.rstrip('/')}/api/streaming/feed?despues={despues}&limite={limite}"
    with urllib.request.urlopen(url, timeout=10) as r:
        return json.loads(r.read())


def enviar(cliente, flujo, mensajes):
    """Envía los mensajes en lotes de hasta 500 registros. Devuelve cuántos confirmó Kinesis."""
    confirmados = 0
    for i in range(0, len(mensajes), 500):
        pendientes = mensajes[i:i + 500]
        for intento in range(3):
            registros = [{
                "Data": (json.dumps(m, separators=(",", ":")) + "\n").encode("utf-8"),
                "PartitionKey": str(m.get("id_tienda") or "sin-tienda"),
            } for m in pendientes]
            respuesta = cliente.put_records(StreamName=flujo, Records=registros)
            fallidos = [m for m, r in zip(pendientes, respuesta["Records"]) if "ErrorCode" in r]
            confirmados += len(pendientes) - len(fallidos)
            if not fallidos:
                break
            pendientes = fallidos
            time.sleep(0.5 * (intento + 1))
    return confirmados


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--fuente", default="http://localhost", help="dirección del Centro de datos, por ejemplo http://IP")
    parser.add_argument("--stream", default="retail-stream")
    parser.add_argument("--region", default="us-east-1")
    parser.add_argument("--segundos", type=int, default=300)
    parser.add_argument("--desde", default="ultimo", help="'ultimo' (solo eventos nuevos), 0 (todos) o un id")
    parser.add_argument("--prueba", action="store_true", help="solo imprime los eventos, no escribe en Kinesis")
    args = parser.parse_args()
    if args.segundos <= 0:
        parser.error("--segundos debe ser positivo")

    cliente = None
    if not args.prueba:
        import boto3
        cliente = boto3.client("kinesis", region_name=args.region)

    despues = args.desde
    fin = time.monotonic() + args.segundos
    total = 0
    vacios = 0
    try:
        while time.monotonic() < fin:
            try:
                feed = leer_feed(args.fuente, despues, 500)
            except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
                print(f"No se pudo leer el Centro de datos ({error}). Reintentando...", flush=True)
                time.sleep(2)
                continue
            despues = feed["ultimoId"]
            mensajes = [e["mensaje"] for e in feed["eventos"]]
            for m in mensajes:
                m["ingesta_utc"] = datetime.now(timezone.utc).isoformat()  # hora en que el productor recibe el evento
            if mensajes:
                vacios = 0
                if cliente is None:
                    for m in mensajes:
                        print(json.dumps(m, ensure_ascii=False), flush=True)
                    total += len(mensajes)
                else:
                    antes = total
                    total += enviar(cliente, args.stream, mensajes)
                    if antes == 0 or total // 25 > antes // 25:
                        ultimo = mensajes[-1]
                        print(total, "envíos confirmados", ultimo["tipo_evento"], ultimo["id_tienda"], ultimo["id_producto"], flush=True)
            else:
                vacios += 1
                if vacios == 10 and feed.get("fuente") == "detenido":
                    print("Sin eventos nuevos. La fuente del Centro de datos está detenida: inicia el simulador.", flush=True)
            time.sleep(1)
    except KeyboardInterrupt:
        print("Captura detenida por el usuario.")
    finally:
        print("Eventos mostrados:" if cliente is None else "Envíos confirmados:", total)
    if not total:
        sys.exit("Sin eventos. Verifica que la fuente esté iniciada y que la dirección del Centro de datos sea correcta.")


if __name__ == "__main__":
    main()
