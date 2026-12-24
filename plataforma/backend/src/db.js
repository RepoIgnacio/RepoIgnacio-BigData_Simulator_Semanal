'use strict';
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

function crearPool(cfg) {
  return new Pool({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    max: 10,
    idleTimeoutMillis: 30000,
  });
}

/** Espera a que la base acepte conexiones (el contenedor puede tardar unos segundos). */
async function esperarBase(pool, { intentos = 30, pausaMs = 2000, log = console } = {}) {
  for (let i = 1; i <= intentos; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      log.warn(`Base de datos no disponible (intento ${i}/${intentos}): ${err.message}`);
      await new Promise((r) => setTimeout(r, pausaMs));
    }
  }
  throw new Error('No fue posible conectar con la base de datos');
}

/** Ejecuta el esquema (idempotente). */
async function migrar(pool) {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'sql', 'schema.sql'), 'utf8');
  await pool.query(sql);
}

/** Ejecuta fn dentro de una transacción. */
async function tx(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await fn(client);
    await client.query('COMMIT');
    return r;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      /* la conexión ya estaba caída */
    }
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { crearPool, esperarBase, migrar, tx };
