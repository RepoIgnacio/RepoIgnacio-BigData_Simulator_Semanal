# -*- coding: utf-8 -*-
"""Pruebas del generador de datos: periodo de los datos, determinismo y valores de control.

Uso (desde esta carpeta, con numpy y pandas instalados):  python -m unittest test_generador -v
Usa el preajuste «mini», que genera en pocos segundos.
"""
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path

AQUI = Path(__file__).resolve().parent


def generar(salida, periodo=None, extra=()):
    cmd = [sys.executable, str(AQUI / "generar_datos_retail.py"), "--preset", "mini", "--salida", str(salida), *extra]
    if periodo is not None:
        cmd += ["--periodo", str(periodo)]
    subprocess.run(cmd, check=True, capture_output=True, text=True)


def huella(carpeta, relativo):
    return hashlib.sha256((Path(carpeta) / relativo).read_bytes()).hexdigest()


class PruebasGenerador(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        base = Path(cls.tmp.name)
        cls.a2025, cls.a2026, cls.a2026b = base / "a2025", base / "a2026", base / "a2026b"
        generar(cls.a2025, 2025)
        generar(cls.a2026, 2026)
        generar(cls.a2026b, 2026)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_mismo_periodo_mismos_datos(self):
        for rel in ("staging/ventas_2026-01.csv", "staging/inventario_2026-01.csv", "maestros/parametros_stock.csv",
                    "resenas/resenas_2026-01.jsonl", "controles.json"):
            self.assertEqual(huella(self.a2026, rel), huella(self.a2026b, rel), rel)

    def test_otro_periodo_otros_datos_y_fechas(self):
        self.assertTrue((self.a2026 / "staging" / "ventas_2026-01.csv").exists())
        self.assertFalse((self.a2026 / "staging" / "ventas_2025-01.csv").exists())
        self.assertNotEqual(huella(self.a2025, "staging/ventas_2025-01.csv"), huella(self.a2026, "staging/ventas_2026-01.csv"))
        c25 = json.loads((self.a2025 / "controles.json").read_text(encoding="utf-8"))
        c26 = json.loads((self.a2026 / "controles.json").read_text(encoding="utf-8"))
        self.assertEqual((c25["periodo"], c26["periodo"]), (2025, 2026))
        self.assertTrue(all(m.startswith("2026-") for m in c26["meses"]))

    def test_el_catalogo_no_cambia_entre_periodos(self):
        self.assertEqual(huella(self.a2025, "maestros/productos.csv"), huella(self.a2026, "maestros/productos.csv"))
        self.assertEqual(huella(self.a2025, "maestros/proveedores.csv"), huella(self.a2026, "maestros/proveedores.csv"))

    def test_sin_periodo_usa_el_periodo_anterior(self):
        with tempfile.TemporaryDirectory() as d:
            generar(Path(d) / "auto")
            c = json.loads((Path(d) / "auto" / "controles.json").read_text(encoding="utf-8"))
            self.assertEqual(c["periodo"], date.today().year - 1)

    def test_valores_de_control_coherentes(self):
        c = json.loads((self.a2026 / "controles.json").read_text(encoding="utf-8"))
        pasos = [p[1] for p in c["pasos_enero"]]
        self.assertEqual(pasos, sorted(pasos, reverse=True), "cada regla de limpieza solo puede quitar filas")
        self.assertEqual(c["enero_final"]["filas"], pasos[-1])
        self.assertEqual(c["total_limpio"]["filas"], sum(v["limpias"] for v in c["ventas_mensual"].values()))
        self.assertEqual(c["ventas_mensual"]["01"]["limpias"], pasos[-1])
        self.assertGreaterEqual(len(c["top10_unidades"]), 1)
        self.assertEqual(c["top10_unidades"][0][3], max(r[3] for r in c["top10_unidades"]))


if __name__ == "__main__":
    unittest.main()
