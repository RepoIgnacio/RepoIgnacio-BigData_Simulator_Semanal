'use strict';

// docker-compose pasa las variables opcionales como texto vacío. Si llegaran vacías al SDK de AWS,
// anularían la lectura de credenciales del rol de la instancia, así que se eliminan.
for (const k of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_ENDPOINT_URL_S3', 'AWS_ENDPOINT_URL', 'S3_FORCE_PATH_STYLE']) {
  if (process.env[k] === '') delete process.env[k];
}

const env = process.env;
const num = (v, d) => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) ? n : d;
};

module.exports = {
  port: num(env.PORT, 3000),
  apiKey: env.API_KEY || '',
  db: {
    host: env.DB_HOST || 'db',
    port: num(env.DB_PORT, 5432),
    user: env.DB_USER || 'centro',
    password: env.DB_PASSWORD || '',
    database: env.DB_NAME || 'centro_datos',
  },
  aws: {
    region: env.AWS_REGION || 'us-east-1',
    bucket: env.BUCKET_NAME || '',
  },
  kinesisStreamDefault: env.KINESIS_STREAM || 'coinbase-stream',
  datosDir: env.DATOS_DIR || '/datos',
  maxEventos: num(env.MAX_EVENTOS, 200000),
  coinbaseUrl: env.COINBASE_WS_URL || 'wss://ws-feed.exchange.coinbase.com',
  supersetRo: {
    user: 'superset_ro',
    password: env.SUPERSET_RO_PASSWORD || '',
    network: env.DOCKER_NETWORK || 'centro-datos-semanal_net',
  },
  plataforma: env.PLATAFORMA || 'semanal',
  clavesPublicasDir: env.CLAVES_PUBLICAS_DIR || '/app/claves_publicas',
  version: '2.0.0',
};
