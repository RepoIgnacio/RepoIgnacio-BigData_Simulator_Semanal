# Versiones fijas: con la misma semilla y las mismas versiones, todas las instancias generan exactamente los mismos datos.
FROM python:3.12-slim
WORKDIR /app
RUN pip install --no-cache-dir numpy==2.1.3 pandas==2.2.3
COPY generar_datos_retail.py controles_retail.py ./
ENTRYPOINT ["python", "generar_datos_retail.py"]
