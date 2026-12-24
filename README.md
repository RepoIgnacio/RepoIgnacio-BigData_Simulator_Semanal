# Centro de datos Asignatura Big Data (BIY7131) · Plataforma semanal

**Plataforma de datos para las actividades semanales de la asignatura Big Data de Duoc UC.** Es una aplicación web que cada estudiante levanta en su propia cuenta de **AWS Academy Learner Lab**. De aquí salen todos los datos que se usan en las actividades: no hace falta buscar archivos ni depender de APIs públicas.

## Para qué sirve
Durante las actividades semanales trabajarás con un único caso, **Cordillera Retail**: una cadena de supermercados con tiendas físicas y una tienda online que pierde ventas cuando un producto se agota (quiebre de stock). El Centro de datos te entrega, sobre ese caso:

| Procesamiento | Qué te entrega | Qué haces con ello |
|---|---|---|
| **Batch** | Cuatro meses (enero a abril del periodo anterior al actual, que se calcula solo al crear tu entorno) de ventas, inventario y reseñas, más productos, tiendas, proveedores, clientes y parámetros de stock. Los archivos llegan con los defectos de un sistema real | Los exportas a tu bucket de S3 y los llevas por ingesta, limpieza, data lake y visualización |
| **Streaming** | Eventos de venta y de movimiento de inventario, generados en vivo | Los envías a Kinesis, los validas con Lambda, los guardas con Firehose y los cruzas con el batch |

> Las **evaluaciones parciales** usan **otro caso, en otra plataforma distinta**. Esta es solo para las actividades semanales.

## Antes de empezar
- Una cuenta de **AWS Academy Learner Lab** (cada estudiante usa la suya) y la región **N. Virginia (us-east-1)**.
- La plantilla de CloudFormation de este repositorio: [`centro-datos-bigdata-semanal.yaml`](https://raw.githubusercontent.com/RepoIgnacio/RepoIgnacio-BigData_Simulator_Semanal/main/plataforma/cloudformation/centro-datos-bigdata-semanal.yaml) (clic derecho, *Guardar enlace como*).
- Una **clave de acceso** que inventas tú (de 8 a 40 caracteres). Anótala: no se puede recuperar.

## Primero: montar la plataforma
1. En AWS Academy abre el **Learner Lab**, pulsa **Start Lab** y entra a la consola de AWS.
2. **CloudFormation** → **Create stack** → **With new resources** → **Upload a template file** → elige `centro-datos-bigdata-semanal.yaml`.
3. Nombre de la pila: `centro-datos-big-data-semanal`. Escribe tu **ClaveAcceso**. Deja **PeriodoDatos** en `auto`: carga los datos del periodo anterior al que cursas la asignatura. **NombreParDeClaves** ya viene en `vockey`, el par de claves del Learner Lab: déjalo así (puedes descargarlo en **AWS Details** de AWS Academy). **AbrirSSH** ya viene en `si` (lo necesitas para instalar Superset): déjalo así. Deja lo demás igual.
4. En **Configurar opciones de pila** → **Permisos** → **Rol de IAM**, selecciona **LabRole**. Luego **Next** → **Submit**.
5. Espera **CREATE_COMPLETE** (8 a 15 minutos).
6. En la pestaña **Outputs** abre **UrlDashboard** (con `http://`) y anota **NombreBucket**.
7. En la página de inicio pulsa **Ingresar clave**, escribe tu clave y comprueba el acceso a S3. Debe decir *Accesible*.

Se crea una instancia EC2, un bucket de S3 **propio** (el de tu plataforma semanal, con un nombre del tipo `centro-datos-bigdata-semanal-bucket-a1b2c3d4`), un grupo de seguridad y una IP elástica. Todo en tu cuenta. Los pasos detallados están en la guía *0 Despliegue* que entrega tu docente.

## Cómo se usa
**Procesamiento batch.** Entra a *Actividad procesamiento batch*. Revisa los últimos 10 registros, pulsa **Exportar todo el lote** y los archivos quedan en tu bucket, en `export_batch/`. También puedes agregar ventas o reseñas propias. Más abajo, en **Valores de control de tu entorno**, están las cifras que debes obtener en cada actividad con tus datos: úsalas para comprobar tu trabajo. Desde ahí sigues con las guías de la experiencia 2.

**Procesamiento streaming.** Al comenzar la experiencia 3, tu docente te entrega un **código de desbloqueo**. Escríbelo en la página *Actividad procesamiento streaming* (con tu clave de acceso). Después enciende el simulador, ve los eventos en vivo, créalos, edítalos o elimínalos, y envíalos a Kinesis con el productor de CloudShell. Los archivos exportados quedan en `export_streaming/`.

**Tu clave de acceso** se pide para exportar, agregar, editar o eliminar datos y controlar el simulador. Ver las páginas no la necesita.

## Cómo se complementa con las actividades semanales
El Centro de datos es tu **fuente**. Cada semana usas un servicio distinto de AWS sobre esos datos:

| Experiencia | Actividad | Servicio de AWS | Dato que tomas del Centro de datos |
|---|---|---|---|
| 2 · Batch | Ingesta | Amazon S3 | El lote exportado en `export_batch/` |
| 2 · Batch | Transformación y calidad | AWS Glue DataBrew y Glue ETL | Ventas e inventario con defectos |
| 2 · Batch | Data lake | S3, Glue Crawler, Athena | Los datos limpios y los maestros |
| 2 · Batch | Visualización | Apache Superset | Las tablas consultadas en Athena |
| 3 · Streaming | Ingesta | Kinesis Data Streams | Los eventos en vivo, vía el productor |
| 3 · Streaming | Procesamiento y almacenamiento | Lambda y Firehose | Los eventos validados y guardados en S3 |
| 3 · Streaming | Visualización | Athena y Superset | Eventos cruzados con el histórico del batch |

Superset **no viene instalado**: lo instalas tú en la actividad de visualización.

## Al volver al laboratorio
- Al cerrarse la sesión, la instancia se **detiene** y conserva sus datos. Con **Start Lab** vuelve a estar disponible. Si aparece *Stopped* en EC2, pulsa **Start instance**.
- **No pulses Reset**: borra tu cuenta, el bucket y tus exportaciones. Si pasa, crea la pila otra vez y repite las actividades.

## Para docentes
- [`plataforma/docs/guia_docente.md`](plataforma/docs/guia_docente.md): datos generados, valores de control, defectos de los archivos y puntos sin verificar.
- [`plataforma/unlockingStreaming/`](plataforma/unlockingStreaming/README.md): generador de códigos para desbloquear streaming (un archivo Python).

## Contenido del repositorio
```
plataforma/
  backend/            API (Node.js + Express)
  frontend/           Las tres páginas del Centro de datos
  generador/          Genera los datos del caso
  db/  superset/      Base de datos y paquete de Superset
  cloudformation/     Plantilla que crea todo en AWS
  unlockingStreaming/ Códigos de desbloqueo (docentes)
  docs/               Guía del estudiante y guía docente
```
El detalle técnico de la aplicación está en [`plataforma/README.md`](plataforma/README.md).

## Estado
- Probado en local (Docker) y en AWS Academy Learner Lab.

## Autor
- Desarrollado por **Ignacio Andrés Pastenet Muñoz**. Docente y Coordinador de Línea Cloud, DuocUC.
