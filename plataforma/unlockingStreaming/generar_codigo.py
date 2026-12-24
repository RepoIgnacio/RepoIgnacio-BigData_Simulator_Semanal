# -*- coding: utf-8 -*-
"""Generador de códigos para desbloquear la actividad de streaming (uso exclusivo del docente).

Un solo archivo, sin instalar nada (solo Python 3.9 o superior).

Cómo funciona
  - El coordinador define una FRASE SECRETA DE DOCENTES y la comparte solo con los docentes (no está en el repositorio).
  - A partir de la frase, este programa calcula una clave de firma. La plataforma guarda únicamente la parte pública
    (carpeta claves_publicas/): sirve para comprobar un código, pero no para fabricarlo.
  - El docente genera el código y se lo entrega a los estudiantes, que lo escriben en la página de streaming.

Uso
  python generar_codigo.py codigo --plataforma semanal      (o --plataforma parcial)
      Pide la frase (no se ve al escribir) e imprime el código. También puede definir la variable BIY_FRASE.
  python generar_codigo.py publica --plataforma semanal
      Solo para el coordinador: crea claves_publicas/<plataforma>_docentes.pem a partir de la frase
      (al cambiar la frase hay que volver a ejecutarlo y subir el archivo).
  python generar_codigo.py verificar --plataforma semanal "BIY1...."
      Comprueba un código con la clave pública registrada.
"""
import argparse
import base64
import getpass
import hashlib
import json
import os
import re
import sys
from pathlib import Path

PREFIJO = "BIY1"
PLATAFORMAS = ("semanal", "parcial")
CARPETA_PUBLICAS = Path(__file__).resolve().parent / "claves_publicas"
MIN_FRASE = 16

# Clave pública de cada plataforma (no es secreta). La actualiza el comando "publica". Permite al generador
# detectar una frase mal escrita aunque el docente haya descargado solo este archivo.
PUBLICAS = {
    "semanal": "U7Gk/KBhQtrMri7HEBONj57aXnZXegh/GLBIazft/No=",
    "parcial": "",
}

# --------------------------------------------------------------------------- Ed25519 (RFC 8032, solo biblioteca estándar)
_P = 2 ** 255 - 19
_Q = 2 ** 252 + 27742317777372353535851937790883648493
_D = -121665 * pow(121666, _P - 2, _P) % _P
_SQRT_M1 = pow(2, (_P - 1) // 4, _P)


def _inv(x):
    return pow(x, _P - 2, _P)


def _recuperar_x(y, signo):
    x2 = (y * y - 1) * _inv(_D * y * y + 1) % _P
    x = pow(x2, (_P + 3) // 8, _P)
    if (x * x - x2) % _P:
        x = x * _SQRT_M1 % _P
    if (x & 1) != signo:
        x = _P - x
    return x


_GY = 4 * _inv(5) % _P
_GX = _recuperar_x(_GY, 0)
_G = (_GX, _GY, 1, _GX * _GY % _P)


def _sumar(a, b):
    A = (a[1] - a[0]) * (b[1] - b[0]) % _P
    B = (a[1] + a[0]) * (b[1] + b[0]) % _P
    C = 2 * a[3] * b[3] * _D % _P
    D = 2 * a[2] * b[2] % _P
    E, F, G, H = B - A, D - C, D + C, B + A
    return (E * F % _P, G * H % _P, F * G % _P, E * H % _P)


def _multiplicar(s, punto):
    resultado = (0, 1, 1, 0)
    while s:
        if s & 1:
            resultado = _sumar(resultado, punto)
        punto = _sumar(punto, punto)
        s >>= 1
    return resultado


def _comprimir(punto):
    zi = _inv(punto[2])
    x, y = punto[0] * zi % _P, punto[1] * zi % _P
    return int.to_bytes(y | ((x & 1) << 255), 32, "little")


def _expandir(semilla):
    h = hashlib.sha512(semilla).digest()
    a = int.from_bytes(h[:32], "little")
    a &= (1 << 254) - 8
    a |= 1 << 254
    return a, h[32:]


def _sha512_q(datos):
    return int.from_bytes(hashlib.sha512(datos).digest(), "little") % _Q


def clave_publica_bytes(semilla):
    a, _ = _expandir(semilla)
    return _comprimir(_multiplicar(a, _G))


def firmar(semilla, mensaje):
    a, prefijo = _expandir(semilla)
    publica = _comprimir(_multiplicar(a, _G))
    r = _sha512_q(prefijo + mensaje)
    R = _comprimir(_multiplicar(r, _G))
    h = _sha512_q(R + publica + mensaje)
    s = (r + h * a) % _Q
    return R + int.to_bytes(s, 32, "little")


# --------------------------------------------------------------------------- frase -> clave
def semilla_desde_frase(frase, plataforma):
    """Clave de firma derivada de la frase (scrypt). Cada plataforma obtiene una clave distinta."""
    sal = f"biy7131-{plataforma}-streaming-v1".encode("utf-8")
    return hashlib.scrypt(frase.encode("utf-8"), salt=sal, n=2 ** 15, r=8, p=1, dklen=32, maxmem=128 * 1024 * 1024)


def pem_publica(semilla):
    spki = bytes.fromhex("302a300506032b6570032100") + clave_publica_bytes(semilla)
    cuerpo = base64.encodebytes(spki).decode("ascii").replace("\n", "")
    return f"-----BEGIN PUBLIC KEY-----\n{cuerpo}\n-----END PUBLIC KEY-----\n"


def pedir_frase():
    frase = os.environ.get("BIY_FRASE") or getpass.getpass("Frase secreta de docentes (no se muestra): ")
    if len(frase) < MIN_FRASE:
        sys.exit(f"La frase debe tener al menos {MIN_FRASE} caracteres.")
    return frase


def publica_b64(semilla):
    return base64.b64encode(clave_publica_bytes(semilla)).decode("ascii")


def b64u(datos):
    return base64.urlsafe_b64encode(datos).decode("ascii").rstrip("=")


def deb64u(texto):
    return base64.urlsafe_b64decode(texto + "=" * (-len(texto) % 4))


def archivo_publica(plataforma):
    return CARPETA_PUBLICAS / f"{plataforma}_docentes.pem"


# --------------------------------------------------------------------------- comandos
def cmd_codigo(args):
    semilla = semilla_desde_frase(pedir_frase(), args.plataforma)
    registrada = PUBLICAS.get(args.plataforma, "")
    if registrada and registrada != publica_b64(semilla):
        sys.exit("La frase NO corresponde a la registrada para esta plataforma. Revísela (mayúsculas, espacios) "
                 "o pida la frase vigente al coordinador.")
    carga = {"plataforma": args.plataforma, "fase": "streaming"}
    cuerpo = b64u(json.dumps(carga, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))
    firma = b64u(firmar(semilla, f"{PREFIJO}.{cuerpo}".encode("ascii")))
    print(f"{PREFIJO}.{cuerpo}.{firma}")
    print(f"\nCódigo de desbloqueo de streaming ({args.plataforma}). Es el mismo para todas las secciones y no caduca.", file=sys.stderr)
    if not registrada:
        print("AVISO: todavía no hay clave pública registrada para esta plataforma (comando 'publica').", file=sys.stderr)

def cmd_publica(args):
    semilla = semilla_desde_frase(pedir_frase(), args.plataforma)
    CARPETA_PUBLICAS.mkdir(parents=True, exist_ok=True)
    destino = archivo_publica(args.plataforma)
    destino.write_text(pem_publica(semilla), encoding="utf-8", newline="\n")
    # deja la clave pública también dentro de este programa (para detectar frases mal escritas)
    fuente = Path(__file__).resolve()
    texto = fuente.read_text(encoding="utf-8")
    nuevo = re.sub(r'(\n    "%s": ")[A-Za-z0-9+/=]*(",)' % args.plataforma, lambda m: m.group(1) + publica_b64(semilla) + m.group(2), texto, count=1)
    fuente.write_text(nuevo, encoding="utf-8", newline="\n")
    print(f"Clave pública escrita en: {destino}")
    print("Y registrada dentro de generar_codigo.py. Suba ambos archivos al repositorio: los entornos creados después "
          "de ese cambio reconocerán los códigos de esta frase.")


def cmd_verificar(args):
    partes = args.codigo.strip().split(".")
    if len(partes) != 3 or partes[0] != PREFIJO:
        sys.exit("Formato de código no válido.")
    semilla = semilla_desde_frase(pedir_frase(), args.plataforma)
    esperada = firmar(semilla, f"{partes[0]}.{partes[1]}".encode("ascii"))
    if esperada != deb64u(partes[2]):
        sys.exit("FIRMA NO VÁLIDA para esta frase y plataforma")
    print("Firma válida. Contenido:", json.dumps(json.loads(deb64u(partes[1])), ensure_ascii=False))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="orden", required=True)
    k = sub.add_parser("codigo", help="genera un código de desbloqueo")
    k.add_argument("--plataforma", choices=PLATAFORMAS, required=True)
    k.set_defaults(f=cmd_codigo)
    c = sub.add_parser("publica", help="(coordinador) escribe la clave pública a partir de la frase")
    c.add_argument("--plataforma", choices=PLATAFORMAS, required=True)
    c.set_defaults(f=cmd_publica)
    v = sub.add_parser("verificar", help="comprueba un código")
    v.add_argument("--plataforma", choices=PLATAFORMAS, required=True)
    v.add_argument("codigo")
    v.set_defaults(f=cmd_verificar)
    args = p.parse_args()
    args.f(args)


if __name__ == "__main__":
    main()
