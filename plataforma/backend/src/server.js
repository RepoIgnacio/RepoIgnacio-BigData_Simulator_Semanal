'use strict';
const config = require('./config');
const { crearPool, esperarBase, migrar } = require('./db');
const { crearApp } = require('./app');
const { AlmacenS3 } = require('./services/s3');
const { PublicadorKinesis } = require('./services/kinesis');
const { FuenteStreaming } = require('./services/fuente');
const { sembrar } = require('./services/seed');
const { CARPETAS_RAIZ } = require('./services/exportaciones');

async function main() {
  const pool = crearPool(config.db);
  await esperarBase(pool);
  await migrar(pool);
  await sembrar(pool, config.datosDir, console);

  const almacen = new AlmacenS3({ bucket: config.aws.bucket, region: config.aws.region });
  const kinesis = new PublicadorKinesis();
  const fuente = new FuenteStreaming({ pool, config, kinesis });
  await fuente.cargarConfiguracion();

  // Las carpetas se crean sin bloquear el arranque: si el rol aún no tiene permisos, se reintenta al exportar
  if (config.aws.bucket) {
    almacen.crearCarpetas(CARPETAS_RAIZ, console).then((ok) => {
      console.log(ok ? 'Carpetas de S3 listas (export_batch/ y export_streaming/)' : 'No se pudieron crear las carpetas de S3 todavía');
    });
  } else {
    console.warn('BUCKET_NAME no está configurado: las exportaciones a S3 no funcionarán.');
  }

  const app = crearApp({ pool, config, almacen, kinesis, fuente });
  const server = app.listen(config.port, () => console.log(`API escuchando en el puerto ${config.port}`));

  const cerrar = async () => {
    console.log('Cerrando...');
    await fuente.detener();
    server.close(() => pool.end().then(() => process.exit(0)));
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', cerrar);
  process.on('SIGINT', cerrar);
}

main().catch((err) => {
  console.error('Fallo al iniciar:', err);
  process.exit(1);
});
