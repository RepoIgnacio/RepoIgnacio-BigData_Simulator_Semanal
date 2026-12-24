# Guía del docente
## Qué entrega el Centro de datos
Un solo caso, Cordillera Retail, con datos sintéticos y deterministas: para un mismo periodo, todos los estudiantes reciben exactamente los mismos archivos. El contenedor `generador` los crea una vez en el volumen `/datos` y el backend los carga en PostgreSQL.

| Dato | Cantidad (preajuste `curso`) |
|---|---|
| Productos / tiendas / clientes | 1.000 (SKU-00001 a SKU-01000) / 9 (T01 a T09, T09 es el canal online) / 5.000 |
| Histórico batch | Enero a abril del **periodo de los datos** (cuatro meses) |
| Ventas, inventario y reseñas | Unas 470 mil líneas de venta, 720 mil registros de inventario y 1.900 reseñas (varían levemente por periodo) |
| Parámetros de stock | 6.000 combinaciones tienda-producto |

Los clientes contienen datos personales sintéticos (RUT, nombre, correo, teléfono). No son personas reales.

## El periodo de los datos
- **Automático.** Al crear el entorno, el generador toma el **periodo anterior al actual**: el año anterior al de la fecha del servidor. Una instancia creada en 2027 trabaja con datos de 2026.
- **Mismo periodo, mismos datos.** La semilla depende del periodo. El catálogo (productos, proveedores, tiendas y clientes) es siempre el mismo; cambian las ventas, el inventario y las reseñas.
- **Lo que se indica al estudiante.** Las guías y la plantilla le piden dejar `PeriodoDatos` en `auto`, para que cargue los datos del periodo anterior al que cursa.
- **Fijar un periodo.** La plantilla tiene el parámetro `PeriodoDatos` (`auto` por defecto). Con un periodo, por ejemplo `2025`, se repite ese histórico. En local, la variable `PERIODO_DATOS` del `.env` hace lo mismo.
- **Streaming** no depende del periodo: los eventos salen con la fecha real del momento.
- La web muestra el periodo en la página batch. Las guías no fijan ningún periodo: remiten a ese panel.

## Soluciones y valores de control
Las cifras que el estudiante debe obtener (filas tras cada regla de limpieza, productos más y menos vendidos, quiebres, tamaños de archivo) **dependen del periodo**, así que no están escritas a mano:
- El generador las calcula al crear los datos (`/datos/controles.json`) con las mismas reglas que enseñan las guías.
- El backend las sirve en `GET /api/batch/controles`, midiendo los tamaños sobre los archivos que realmente exporta.
- La página batch las muestra en **Valores de control de tu entorno**. Es la fuente de verdad del estudiante.

```bash
docker compose exec backend cat /datos/docente/solucionario_resumen.md   # solucionario sobre datos sin defectos
docker compose exec backend cat /datos/controles.json                   # valores de control
```

## Guías permanentes
Las guías no llevan periodos ni cifras que dependan de los datos, así que **sirven para cualquier periodo sin regenerarlas**:
- Los archivos se nombran con **AAAA**, el periodo de los datos del estudiante (`ventas_AAAA-01.csv`). Los comandos usan la variable `PERIODO=AAAA`.
- Cada comprobación remite a un bloque del panel **Valores de control de tu entorno** por su número y nombre (por ejemplo, «bloque 3. Enero paso a paso»).
- Una nota en cada guía explica que deben dejar `PeriodoDatos` en `auto`, que los datos batch son de enero a abril del periodo anterior al que cursan y que el streaming usa la fecha actual.

Si se cambian los títulos o el orden de los bloques del panel (`frontend/public/js/batch.js`), hay que actualizar las guías. La prueba `panel_guias.test.js` avisa si se modifican.

Para corregir, el docente puede ver las mismas cifras en el panel del entorno del estudiante o en `/datos/controles.json`.
Si un estudiante usa *Agregar más datos* antes de exportar, los totales cambian (los registros agregados van a archivos aparte: `ventas_agregadas.csv`, `resenas_agregadas.jsonl`). Los valores de control se refieren a los archivos originales.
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

## Nombre del bucket
El bucket se llama `centro-datos-bigdata-semanal-bucket-` seguido de 8 caracteres del identificador de la pila (por ejemplo `centro-datos-bigdata-semanal-bucket-f40763d0`). Los nombres de bucket son únicos en todo AWS: el sufijo evita choques entre estudiantes y al volver a crear la pila (el bucket anterior se conserva al eliminarla). El nombre exacto queda en la salida **NombreBucket**.

## Operación
- Cada estudiante usa su propia cuenta del Learner Lab y su propio Centro de datos.
- La IP elástica evita perder la dirección al reiniciar. Los contenedores arrancan solos al reanudar la instancia.
- Para que CloudShell lea los eventos, `RangoIPPermitido` debe permitir su IP (por defecto 0.0.0.0/0).
- `AbrirSSH` viene en `si` por defecto: el estudiante lo necesita para instalar Superset desde la consola con EC2 Instance Connect.
## Puntos sin verificar en un Learner Lab real
- CloudFormation con instancia, IP elástica y perfil de instancia, y que el rol permita S3 y Kinesis desde Docker (salto de IMDS).
- Nombres exactos de menús de AWS Glue DataBrew (receta, trabajos), en especial el reemplazo con expresión regular de fechas.
- Conexión de Superset a Athena con el rol de la instancia, y disponibilidad de Athena y Glue en el laboratorio.
- Kinesis Data Streams y Firehose con LabRole.
- Rendimiento de t3.large con la pila y Superset a la vez.
- El logo (`frontend/public/img/logo-duoc.png`) proviene del Campus Virtual: confirmar con comunicaciones si se puede usar.
