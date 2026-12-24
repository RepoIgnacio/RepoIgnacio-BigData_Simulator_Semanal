# Guía del estudiante: crear tu Centro de datos en AWS
Con esta guía levantas, en unos 15 minutos, la aplicación que te entrega los datos de Cordillera Retail para las actividades batch y streaming. Se crea sola con CloudFormation en tu cuenta de AWS Academy Learner Lab. La versión con formato de las demás guías está en el documento *0_Despliegue_Centro_de_Datos*.
## Antes de empezar
- Plantilla: `centro-datos-bigdata-semanal.yaml`. Descárgala de https://raw.githubusercontent.com/RepoIgnacio/RepoIgnacio-BigData_Simulator_Semanal/main/plataforma/cloudformation/centro-datos-bigdata-semanal.yaml (clic derecho, *Guardar enlace como*) o pídela a tu docente.
- Una clave de acceso que inventes: de 8 a 40 caracteres, solo letras, números, punto, guion y guion bajo. **Anótala.** No se puede recuperar.
## La clave de acceso
Es una contraseña que inventas al crear la pila. Se pide para exportar a S3, agregar, editar o eliminar datos y controlar el simulador. No se pide para ver las páginas ni los últimos registros. La escribes con **Ingresar clave** en la página de inicio y vale mientras la pestaña siga abierta. Si la olvidas, hay que eliminar la pila y crearla de nuevo.
## Streaming empieza bloqueado
Al abrir el Centro de datos solo está habilitada la actividad batch. La de streaming muestra un candado y se desbloquea en la experiencia 3 con un código que entrega tu docente. No es la clave de acceso: son dos cosas distintas.
## La instancia
Una sola EC2 **t3.large** (2 vCPU, 8 GB, disco de 30 GB, Amazon Linux 2023). Ahí corren el generador de datos, la base, la aplicación y, más adelante, Superset. No cambies el tamaño.
## Paso a paso
1. En AWS Academy abre **Learner Lab** → **Start Lab** y entra a la consola con la región **N. Virginia (us-east-1)**.
2. **CloudFormation** → **Create stack** → **With new resources** → **Upload a template file** → `centro-datos-bigdata-semanal.yaml`.
3. Nombre de la pila `centro-datos-big-data-semanal`. En **ClaveAcceso** escribe tu clave. **AbrirSSH** ya viene en **si**: déjalo así (lo necesitas para instalar Superset con EC2 Instance Connect). **NombreParDeClaves** ya viene en `vockey` (par de claves del Learner Lab, se descarga en **AWS Details**). Deja **PeriodoDatos** en `auto` y lo demás igual.
4. En *Stack failure options* elige **Preserve successfully provisioned resources**. En **Permisos** → **Rol de IAM** selecciona **LabRole**. **Next** → **Submit**.
5. Espera **CREATE_COMPLETE** (8 a 15 minutos). En **Outputs** abre **UrlDashboard** (con `http://`).
6. Pulsa **Ingresar clave**, escribe tu clave y **Comprobar acceso a S3**. Debe decir *Accesible*.
7. Anota **NombreBucket**: lo usarás en todas las actividades.
## Los datos de tu entorno
Al crear la pila, deja **PeriodoDatos** en `auto`: el entorno carga los datos (enero a abril) del **periodo anterior al que cursas la asignatura**. Si cursas en 2027, tus datos serán de 2026. En la página batch, la sección **Valores de control de tu entorno** muestra el periodo y las cifras que debes obtener al seguir las guías. Si el año de tu guía es otro, usa siempre esos valores.
## Qué se creó
| Recurso | Para qué sirve |
|---|---|
| Instancia EC2 `centro-datos-big-data-semanal` | Ejecuta con Docker el generador de datos, la base y la aplicación |
| Bucket de S3 (`centro-datos-bigdata-semanal-bucket-…`) | Tus exportaciones (`export_batch/`, `export_streaming/`) y tu data lake |
| Grupo de seguridad | Puertos 80 (Centro de datos), 8088 (Superset) y 22 (SSH) |
| IP elástica | Mantiene la dirección aunque se reinicie la instancia |
## Si algo falla
| Síntoma | Qué revisar |
|---|---|
| `ROLLBACK_COMPLETE` o `CREATE_FAILED` | En **Events** busca la fila en rojo y avisa al docente |
| La página no abre | Usa `http://`, no `https://`. Espera unos minutos tras CREATE_COMPLETE |
| «Sin acceso a S3» | Avisa al docente. No modifiques IAM |
| «Clave de acceso ausente o incorrecta» | Usa la clave de la pila. Si la olvidaste, elimina la pila y créala otra vez |
## Eliminar todo
CloudFormation → tu pila → **Delete**. El bucket se conserva: si ya no lo necesitas, vacíalo (**Empty**) y elimínalo.
## Al volver al laboratorio
Al cerrarse la sesión (unas 4 horas o **End Lab**) la instancia se detiene, pero conserva sus datos y la IP. Para seguir: **Start Lab**, luego EC2 → Instances. Si está **Stopped**, **Start instance**. Espera uno o dos minutos y abre la misma dirección. El simulador queda detenido. **No pulses Reset**: borra todo.
## Si se borró todo (Reset o laboratorio nuevo)
La cuenta queda vacía: sin pila, instancia ni bucket. Los datos del caso se generan de nuevo y quedan iguales. Se pierden las exportaciones, lo agregado a mano y lo creado en AWS (Glue, DataBrew, Lambda, Kinesis, Firehose, Athena, Superset).
1. **Start Lab** y región us-east-1.
2. Crea la pila otra vez con el mismo nombre (puedes usar la misma clave).
3. Anota el **NombreBucket** nuevo: cambió y hay que reemplazarlo en las guías.
4. Exporta de nuevo y rehaz las actividades en orden hasta donde estabas.
5. Avisa al docente si el laboratorio se reinició sin que lo pidieras.
