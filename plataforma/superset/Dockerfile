# La imagen oficial de Superset no incluye los drivers de PostgreSQL ni de Athena.
FROM apache/superset:4.1.1
USER root
RUN pip install --no-cache-dir psycopg2-binary "pyathena[SQLAlchemy]>=3,<4"
USER superset
