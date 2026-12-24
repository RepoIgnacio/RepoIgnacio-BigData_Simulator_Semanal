# Guía del docente
## Qué entrega el Centro de datos
Un solo caso, Cordillera Retail, con datos sintéticos y deterministas (misma semilla, mismos archivos en cada despliegue). El contenedor `generador` los crea una vez en el volumen `/datos` y el backend los carga en PostgreSQL.
| Dato | Cantidad (preajuste `curso`) |
|---|---|
| Productos / tiendas / clientes | 1.000 (SKU-00001 a SKU-01000) / 9 (T01 a T09, T09 es el canal online) / 5.000 |
| Ventas (líneas) | 477.384 crudas, enero a abril de 2025 |
| Inventario diario | 721.727 registros crudos |
| Reseñas | 1.903 (466 mencionan stock) |
| Parámetros de stock | 6.000 combinaciones tienda-producto |
Los clientes contienen datos personales sintéticos (RUT, nombre, correo, teléfono). No son personas reales.
## Defectos que traen los archivos
Ventas: líneas repetidas, producto, cantidad o precio vacíos, fechas dd/mm/aaaa, precios `$1.990`, SKU fuera del catálogo (`SKU-9xxxx`), cantidades cero o negativas y códigos de tienda `T1` o `t01`. Inventario: stock vacío o negativo, SKU fuera de catálogo, repetidos y fechas dd-mm-aaaa. Marzo de ventas llega con el último registro cortado a 17 caracteres. Abril de ventas llega con `;` y encabezados en mayúsculas.
Los defectos de enero se resumen en las guías 2.1.2 y 2.2.2. El detalle exacto (con filas) está en `/datos/docente/defectos_inyectados.csv`.
## Soluciones y valores de control
```bash
docker compose exec backend cat /datos/docente/solucionario_resumen.md
docker compose exec backend ls /datos/docente
```
Valores que usan las guías (datos originales, sin agregar registros desde la página):
| Mes | Ventas crudas | Ventas limpias | Inventario crudo | Inventario limpio |
|---|---|---|---|---|
| Enero | 125.694 | 124.270 | 186.446 | 184.887 |
| Febrero | 112.495 | 111.225 | 168.403 | 166.994 |
| Marzo | 121.878 | 120.495 | 186.446 | 184.888 |
| Abril | 117.317 | 115.988 | 180.432 | 178.921 |
Total limpio: 471.978 líneas, 943.884 unidades, $3.752.231.527. Quiebre global: 60.786 de 715.690 registros (8,49 %). Tiendas con más quiebre: T01 10,29 %, T04 9,88 %, T07 9,27 %. 109 productos con quiebre en más del 15 % de sus registros.
Si un estudiante usa *Agregar más datos* antes de exportar, los totales cambian (los registros agregados van a archivos aparte: `ventas_agregadas.csv`, `resenas_agregadas.jsonl`).
## Reglas de limpieza
Ventas: V1 quitar repetidas; V2 quitar sin producto, cantidad o precio; V3 precio a entero sin `$` ni `.`; V4 cantidad mayor que cero; V5 quitar `SKU-9*`; V6 tienda `T01` a `T09`; V7 fecha `aaaa-mm-dd hh:mm:ss`. Inventario: quitar stock vacío o negativo, quitar `SKU-9*`, quitar repetidos por (fecha, tienda, producto) y llevar la fecha a ISO.
## Actividades y archivos
| Guía | Qué produce | Depende de |
|---|---|---|
| 0 Despliegue | Pila, instancia y bucket | |
| 2.1.2 | Zona `raw/` de enero | 0 |
| 2.2.2 | `curated/ventas_lote01/` con DataBrew | 2.1.2 |
| 2.4.2 | Base `lago_retail`, rastreador, consultas | 2.2.2 |
| 2.6.2 | Superset sobre Athena | 2.4.2 |
| Integradora batch | Cuatro meses con Glue ETL, Parquet por mes | 2.4.2 y 2.6.2 |
| 3.1.1 | `retail-stream` y productor | 0 |
| 3.2.2 | Lambda `transformar-retail` y Firehose | 3.1.1 |
| 3.3.2 | Tabla `procesados`, cruce con el batch, tablero | 3.2.2 y batch |
| Integradora streaming | Promoción de punta a punta | todas |
Los archivos del productor, la Lambda, el evento de prueba y las consultas SQL se descargan desde la página streaming (carpeta `frontend/public/insumos/streaming/`).
## Desbloqueo de streaming
Al levantar el entorno solo está habilitada la actividad batch. Streaming se desbloquea con un código firmado que usted entrega al curso cuando comienza la experiencia 3.
1. El coordinador define la **frase secreta de docentes** (no va al repositorio) y la comparte con los docentes. Cada docente descarga `generar_codigo.py`, ejecuta `python generar_codigo.py codigo --plataforma semanal` y escribe la frase. El código es el mismo para todas las secciones y no caduca. Todo está en `unlockingStreaming/README.md`.
2. Entregue el código al curso (por ejemplo, en el AVA o en clase). El estudiante lo escribe en la página de streaming e ingresa su clave de acceso.
3. El desbloqueo queda guardado en la base de la instancia. Quien ya desbloqueó conserva el acceso.
4. Si un estudiante reinicia el laboratorio (Reset), debe volver a escribir el código.
Es un bloqueo pedagógico: el código de streaming está en el repositorio público. La frase de docentes no se comparte con los estudiantes ni se sube a GitHub.

## Operación
- Cada estudiante usa su propia cuenta del Learner Lab y su propio Centro de datos.
- La IP elástica evita perder la dirección al reiniciar. Los contenedores arrancan solos al reanudar la instancia.
- Para que CloudShell lea los eventos, `RangoIPPermitido` debe permitir su IP (por defecto 0.0.0.0/0).
- Para instalar Superset desde la consola, la pila se crea con `AbrirSSH = si`.
## Puntos sin verificar en un Learner Lab real
- CloudFormation con instancia, IP elástica y perfil de instancia, y que el rol permita S3 y Kinesis desde Docker (salto de IMDS).
- Nombres exactos de menús de AWS Glue DataBrew (receta, trabajos), en especial el reemplazo con expresión regular de fechas.
- Conexión de Superset a Athena con el rol de la instancia, y disponibilidad de Athena y Glue en el laboratorio.
- Kinesis Data Streams y Firehose con LabRole.
- Rendimiento de t3.large con la pila y Superset a la vez.
- El logo (`frontend/public/img/logo-duoc.png`) proviene del Campus Virtual: confirmar con comunicaciones si se puede usar.
