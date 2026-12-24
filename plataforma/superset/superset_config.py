"""Configuración mínima de Superset para el laboratorio."""
import os

# Superset no arranca con la clave por defecto
SECRET_KEY = os.environ["SUPERSET_SECRET_KEY"]

# Sin caché de consultas: lo que cambias en el centro de datos se ve en el siguiente refresco del panel
CACHE_CONFIG = {"CACHE_TYPE": "NullCache"}
DATA_CACHE_CONFIG = {"CACHE_TYPE": "NullCache"}

# El laboratorio se sirve por HTTP, sin certificado
TALISMAN_ENABLED = False
SESSION_COOKIE_SECURE = False

# Las consultas de SQL Lab no se limitan a mil filas silenciosamente
SQL_MAX_ROW = 100000
