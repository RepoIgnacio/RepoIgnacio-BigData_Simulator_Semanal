# Centro de datos Asignatura Big Data (BIY7131)
Aplicación web que entrega a los estudiantes los datos de las actividades prácticas de **procesamiento batch** y **procesamiento streaming** en AWS Academy Learner Lab. Las dos actividades usan **un solo caso**: Cordillera Retail, una cadena con ocho tiendas y un canal online. Primero analizan sus archivos mensuales de ventas e inventario (batch) y después sus eventos en tiempo real (streaming). Los estudiantes obtienen los datos aquí, sin depender de APIs ni recursos públicos, y continúan con sus propios servicios de AWS.
- **Batch:** cuatro meses (enero a abril del periodo anterior al actual) de ventas del punto de venta, inventario diario y reseñas, más las tablas maestras (productos, tiendas, proveedores, clientes y parámetros de stock). Los archivos se exportan tal como los entregan los sistemas de origen, con defectos de calidad a propósito. Marzo llega con el último registro cortado y abril viene en formato antiguo (`;` y encabezados en mayúsculas).
- **Streaming:** eventos `venta_pos` y `movimiento_inventario` de las mismas tiendas y productos. Simulador con escenarios normal y promoción, opción de defectos, CRUD de eventos, feed para el productor de CloudShell y publicación opcional en Kinesis Data Streams.
- **Bloqueo de streaming:** al levantar el entorno solo está habilitado batch. Streaming se desbloquea con un **código firmado por el docente** (ver [`unlockingStreaming`](unlockingStreaming/README.md)). La clave de acceso (CRUD y exportaciones) es otra cosa y la define el estudiante al crear la pila.
- **Superset:** no está en la pila. Los estudiantes lo despliegan en la actividad de visualización (carpeta [`superset/`](superset/)).

## Arquitectura
```
generador (Python, una vez) ──/datos──▶ backend (Node.js + Express) ──▶ PostgreSQL (db)
Navegador ──80──▶ frontend (nginx) ──/api──▶ backend ──▶ Amazon S3 · Kinesis (LabInstanceProfile)
Superset (lo despliega el estudiante) ──▶ Athena sobre S3  (o db en solo lectura, usuario superset_ro)
```
Todo corre en **una EC2** con Docker Compose, en la VPC por defecto del laboratorio, creada con **CloudFormation**.
| Contenedor | Función |
|---|---|
| `generador` | Genera los datos de forma determinista (preajuste `curso`: 1.000 productos, 9 tiendas, 120 días, 5.000 clientes) y termina |
| `db` | PostgreSQL 16. Guarda los datos fuente y las vistas |
| `backend` | API, carga inicial, exportaciones CSV y Parquet, simulador de eventos, publicación en Kinesis |
| `frontend` | nginx con las tres páginas y proxy hacia `/api` |

## El periodo de los datos
El histórico batch corresponde al **periodo anterior al actual** (el año anterior al de hoy) y se calcula solo al crear el entorno. Se puede fijar con el parámetro `PeriodoDatos` de la plantilla o con `PERIODO_DATOS` en `.env`. El streaming usa siempre la fecha real. La página batch incluye **Valores de control de tu entorno** (`GET /api/batch/controles`): las cifras que el estudiante debe obtener, calculadas sobre sus propios datos.

## Páginas
1. **Centro de datos Asignatura Big Data** (`index.html`): bienvenida, estado del entorno y acceso a las dos actividades.
2. **Actividad procesamiento batch** (`batch.html`): el caso, archivos disponibles, exportación a `export_batch/`, últimos 10 registros, agregar ventas y reseñas.
3. **Actividad procesamiento streaming** (`streaming.html`): fuente de eventos, últimos 10 eventos, CRUD, stock crítico, archivos de la actividad (productor, Lambda, SQL) y exportación a `export_streaming/`.

## Puesta en marcha local
```bash
cp .env.example .env            # define las claves
docker compose up -d --build    # primera vez: el generador y la carga inicial demoran unos minutos
# para probar S3 sin AWS:
docker compose -f docker-compose.yml -f docker-compose.s3-local.yml up -d
```
Abre `http://localhost:8081` (el puerto `PUERTO_WEB` de tu `.env`; en AWS es el 80). Pruebas del backend: `cd backend && npm test` (necesita un PostgreSQL de prueba; ver `backend/test/helpers.js`).

## Despliegue en AWS
Plantilla `cloudformation/centro-datos-bigdata-semanal.yaml`. Clona el repositorio indicado en `RepositorioGit` y levanta la aplicación de la carpeta `CarpetaApp` (por defecto `plataforma`). Guía paso a paso: documento *0_Despliegue_Centro_de_Datos* y [`docs/guia_estudiante.md`](docs/guia_estudiante.md). Para desplegar Superset desde la consola, la pila debe crearse con `AbrirSSH = si`.

## Códigos de desbloqueo
`GET /api/sistema/fases` informa qué actividades están habilitadas y `POST /api/sistema/desbloquear` recibe el código (exige la clave de acceso). Mientras esté bloqueado, todas las rutas `/api/streaming/*` responden 423. El estado queda en la tabla `configuracion` y no se vuelve a bloquear. La aplicación solo contiene la clave pública de los docentes (`unlockingStreaming/claves_publicas`, montadas en el contenedor `backend`).

## Documentación
- [`docs/guia_estudiante.md`](docs/guia_estudiante.md): cómo crear el Centro de datos.
- [`docs/guia_docente.md`](docs/guia_docente.md): datos generados, valores de control, defectos, códigos de desbloqueo y puntos sin verificar.
- [`unlockingStreaming/README.md`](unlockingStreaming/README.md): generador de códigos de desbloqueo (docentes).
- [`superset/README.md`](superset/README.md): despliegue y conexiones de Superset.
