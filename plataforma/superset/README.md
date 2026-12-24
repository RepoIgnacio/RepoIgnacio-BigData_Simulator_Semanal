# Superset para la actividad de visualización

Superset no viene en la pila del centro de datos: lo despliegas tú cuando llegas a la visualización. Se conecta a Athena (datos del lago) o a la base de datos de la aplicación, en modo solo lectura.

## 1. Desplegar Superset en tu instancia

Conéctate a la instancia (EC2 Instance Connect, o SSH si lo habilitaste) y ejecuta:

```bash
cd /opt/centro-datos/plataforma/superset
sudo cp .env.example .env
sudo nano .env          # cambia SUPERSET_SECRET_KEY y SUPERSET_ADMIN_PASSWORD
sudo docker compose -f docker-compose.superset.yml up -d --build
```

La primera vez tarda unos minutos (descarga la imagen e instala los drivers). Comprueba el estado:

```bash
sudo docker compose -f docker-compose.superset.yml ps       # debe decir "healthy"
```

Abre `http://<IP de tu instancia>:8088` (la IP está en la salida *UrlSuperset* de CloudFormation). Usuario y clave: los de tu `.env`.

> **En tu equipo**, con las dos plataformas levantadas a la vez, agrega `PUERTO_SUPERSET=8091` al `.env` de esta carpeta (la plataforma parcial usa el 8092) y abre `http://localhost:8091`. En AWS no hace falta: se usa el 8088.


> La instancia recomendada es t3.large (8 GB). Con t3.medium puede quedar justa.

## 2. Conectar la base de datos

1. En Superset: **Settings → Database Connections → + Database → PostgreSQL**.
2. Elige **Connect this database with a SQLAlchemy URI string** y pega la URI. La encuentras en el Centro de datos: sección *Conexión para la visualización con Superset* → **Mostrar datos de conexión** (pide tu clave de acceso).
   La forma es: `postgresql+psycopg2://superset_ro:<clave>@db:5432/centro_datos`
3. Pulsa **Test Connection** y luego **Connect**.

El host es `db` porque Superset se une a la red Docker `centro-datos-semanal_net`.

## 3. Qué puedes graficar
| Vista | Para qué |
|---|---|
| `v_ventas_depuradas` | Ventas limpias de la base del centro (reglas V1 a V7) |
| `v_ventas_por_producto` | Unidades y monto por producto |
| `v_stock_ultimo` | Último stock informado por tienda y producto |
| `v_stock_critico` | Productos en o bajo el punto de reorden |
| `v_ventas_por_minuto` | Ventas por minuto de los eventos de streaming |

En las actividades de la asignatura el camino principal es **Athena** (sección 5), porque grafica los datos del lago que construye cada estudiante. La conexión a la base del centro es una alternativa y sirve para ver el stock en vivo.

Crea un **dataset** desde cada vista (**Datasets → + Dataset**) y construye tus gráficos.
## 4. Que el panel se actualice solo (base del centro)

La configuración de este paquete ya desactiva la caché de consultas. En tu dashboard: **⋯ → Set auto-refresh interval → 10 seconds**. Después crea, edita o elimina eventos en la página de streaming y mira cómo cambia el gráfico.

## 5. Conectar Athena (opcional)

La imagen incluye el driver de Athena. La URI tiene esta forma:

```
awsathena+rest://@athena.us-east-1.amazonaws.com:443/<base_de_glue>?s3_staging_dir=s3://<tu-bucket>/athena-results/&work_group=primary
```
La instancia usa el rol del laboratorio, así que no se escriben credenciales. La base de Glue es `lago_retail`. No está verificado en un Learner Lab real.

## 6. Diagnóstico

```bash
sudo docker compose -f docker-compose.superset.yml logs --tail 100 superset
```
| Síntoma | Causa probable |
|---|---|
| `network centro-datos-semanal_net declared as external, but could not be found` | El centro de datos no está levantado. Inicia su pila: `cd /opt/centro-datos/plataforma && sudo docker compose up -d` |
| *Could not load database driver: PostgresEngineSpec* | La imagen no se construyó con los drivers. Ejecuta `up -d --build` |
| No carga la página | Espera 1 o 2 minutos tras iniciar, y confirma que el puerto 8088 está abierto en el grupo de seguridad |
| Tu `INSERT` o `DELETE` falla | Es lo esperado: el usuario `superset_ro` solo lee |
