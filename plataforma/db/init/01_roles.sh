#!/bin/bash
# Se ejecuta una sola vez, al crear la base de datos por primera vez.
# Crea el usuario de solo lectura que usarán los estudiantes para conectar Superset.
set -euo pipefail

psql -v ON_ERROR_STOP=1 -v pw="${SUPERSET_RO_PASSWORD}" \
     --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE ROLE superset_ro LOGIN PASSWORD :'pw';
SELECT format('GRANT CONNECT ON DATABASE %I TO superset_ro', current_database()) \gexec
GRANT USAGE ON SCHEMA public TO superset_ro;
-- Las tablas que cree el backend más adelante quedan visibles en modo lectura
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO superset_ro;
SQL
