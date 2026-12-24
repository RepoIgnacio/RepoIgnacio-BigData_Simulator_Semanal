'use strict';
const path = require('path');
const crypto = require('crypto');
const repos = require('../src/services/repos');
const { crearPool, migrar } = require('../src/db');
const { crearApp } = require('../src/app');
const { FuenteStreaming } = require('../src/services/fuente');
const { sembrar } = require('../src/services/seed');

const CLAVE = 'clave-de-prueba-123';
// Par de claves solo para pruebas: reemplaza al del docente
const PAR = crypto.generateKeyPairSync('ed25519');
const PAR_AJENO = crypto.generateKeyPairSync('ed25519');
const PAR_DOCENTE2 = crypto.generateKeyPairSync('ed25519'); // otro docente registrado
/** Fabrica un código de desbloqueo igual al del script del docente. */
function firmarCodigo(carga, par = PAR) {
  const cuerpo = Buffer.from(JSON.stringify(carga)).toString('base64url');
  const firma = crypto.sign(null, Buffer.from('BIY1.' + cuerpo), par.privateKey).toString('base64url');
  return 'BIY1.' + cuerpo + '.' + firma;
}
const DATOS_DIR = path.join(__dirname, 'fixtures', 'datos');

const silencio = { info() {}, warn() {}, error() {}, log() {} };

function configPrueba() {
  return {
    port: 0,
    apiKey: CLAVE,
    db: { host: process.env.TEST_DB_HOST || 'localhost', port: Number(process.env.TEST_DB_PORT || 55432), user: 'centro', password: 'test', database: 'centro_datos' },
    aws: { region: 'us-east-1', bucket: 'bucket-de-prueba' },
    kinesisStreamDefault: 'retail-stream',
    datosDir: DATOS_DIR,
    maxEventos: 200000,
    supersetRo: { user: 'superset_ro', password: 'ro-pass', network: 'centro-datos-semanal_net' },
    plataforma: 'semanal',
    clavesPublicasPem: [PAR.publicKey, PAR_DOCENTE2.publicKey].map((k) => k.export({ type: 'spki', format: 'pem' })),
    version: 'test',
  };
}

/** Almacén en memoria que reemplaza a S3. */
class AlmacenMemoria {
  constructor() { this.bucket = 'bucket-de-prueba'; this.objetos = new Map(); }
  uri(key) { return `s3://${this.bucket}/${key}`; }
  async subir(key, cuerpo, contentType) { this.objetos.set(key, { cuerpo: Buffer.from(cuerpo), contentType }); return this.uri(key); }
  async eliminar(key) { return this.objetos.delete(key); }
  async crearCarpetas() { return true; }
  async comprobar() { return { ok: true }; }
}

/** Publicador de Kinesis que solo registra lo que recibe. */
class KinesisFalso {
  constructor() { this.publicaciones = []; this.fallar = null; }
  async publicar({ stream, region, eventos }) {
    this.publicaciones.push({ stream, region, eventos });
    if (this.fallar) return { confirmados: [], fallidos: eventos.length, ultimoError: this.fallar };
    return { confirmados: eventos.map((e) => e.id).filter((x) => x !== undefined), fallidos: 0, ultimoError: null };
  }
  async estado() { return { existe: true, estado: 'ACTIVE', shards: 1 }; }
}

async function prepararBase({ sembrarDatos = true } = {}) {
  const cfg = configPrueba();
  const pool = crearPool(cfg.db);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrar(pool);
  if (sembrarDatos) await sembrar(pool, DATOS_DIR, silencio);
  return { cfg, pool };
}

async function levantarApi({ sembrarDatos = true, rng, desbloqueado = true } = {}) {
  const { cfg, pool } = await prepararBase({ sembrarDatos });
  if (desbloqueado) await repos.guardarConfig(pool, 'fase_streaming', { desde: new Date().toISOString(), seccion: 'PRUEBA', expira: '2999-12-31' });
  const almacen = new AlmacenMemoria();
  const kinesis = new KinesisFalso();
  const fuente = new FuenteStreaming({ pool, config: cfg, kinesis, rng, log: silencio });
  const app = crearApp({ pool, config: cfg, almacen, kinesis, fuente, log: silencio });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api`;

  async function llamar(metodo, ruta, { cuerpo, clave = CLAVE } = {}) {
    const headers = {};
    if (clave) headers['x-api-key'] = clave;
    let body;
    if (cuerpo !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(cuerpo); }
    const r = await fetch(base + ruta, { method: metodo, headers, body });
    const texto = await r.text();
    let json = null;
    try { json = JSON.parse(texto); } catch (_) { /* respuesta sin JSON */ }
    return { status: r.status, json, texto };
  }

  async function cerrar() {
    await fuente.detener();
    await new Promise((r) => server.close(r));
    await pool.end();
  }
  return { cfg, pool, almacen, kinesis, fuente, llamar, cerrar };
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { PAR, PAR_AJENO, PAR_DOCENTE2, firmarCodigo, CLAVE, DATOS_DIR, configPrueba, AlmacenMemoria, KinesisFalso, prepararBase, levantarApi, esperar, silencio };
