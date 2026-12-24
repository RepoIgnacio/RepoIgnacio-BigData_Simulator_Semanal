'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { pipeline } = require('stream/promises');
const { from: copiarDesde } = require('pg-copy-streams');
const { tx } = require('../db');

const COLUMNAS_FUENTE = {
  ventas: ['id_ticket', 'id_linea', 'fecha_hora', 'id_tienda', 'id_caja', 'id_producto', 'cantidad', 'precio_unitario', 'descuento_pct', 'id_cliente', 'medio_pago', 'canal'],
  inventario: ['fecha', 'id_tienda', 'id_producto', 'stock_cierre', 'unidades_repuestas', 'unidades_merma'],
};
const TABLA_FUENTE = { ventas: 'ventas_fuente', inventario: 'inventario_fuente' };

const MAESTROS = [
  ['proveedores', 'proveedores.csv'],
  ['productos', 'productos.csv'],
  ['tiendas', 'tiendas.csv'],
  ['clientes', 'clientes.csv'],
  ['parametros_stock', 'parametros_stock.csv'],
  ['stock_inicial', 'stock_inicial.csv'],
];

async function vacia(pool, tabla) {
  const r = await pool.query(`SELECT 1 FROM ${tabla} LIMIT 1`);
  return r.rowCount === 0;
}

function primeraLinea(ruta) {
  const fd = fs.openSync(ruta, 'r');
  try {
    const buf = Buffer.alloc(4096);
    const n = fs.readSync(fd, buf, 0, 4096, 0);
    return buf.toString('utf8', 0, n).split(/\r?\n/)[0].replace(/^\uFEFF/, '');
  } finally {
    fs.closeSync(fd);
  }
}

/** Carga un CSV completo en una tabla con COPY (rápido: cientos de miles de filas en segundos). */
async function copiarCsv(client, tabla, ruta, columnas) {
  const cols = columnas || primeraLinea(ruta).split(',');
  const flujo = client.query(copiarDesde(`COPY ${tabla} (${cols.join(',')}) FROM STDIN WITH (FORMAT csv, HEADER true)`));
  await pipeline(fs.createReadStream(ruta), flujo);
}

async function sembrarMaestros(pool, dir, log) {
  if (!(await vacia(pool, 'productos'))) return { cargado: false, motivo: 'ya había datos' };
  const ruta = path.join(dir, 'maestros');
  if (!fs.existsSync(path.join(ruta, 'productos.csv'))) {
    log.warn(`No se encontraron los maestros en ${ruta}`);
    return { cargado: false, motivo: 'archivos ausentes' };
  }
  await tx(pool, async (c) => {
    for (const [tabla, archivo] of MAESTROS) {
      const f = path.join(ruta, archivo);
      if (fs.existsSync(f)) await copiarCsv(c, tabla, f);
    }
    await c.query('INSERT INTO stock_actual (id_tienda, id_producto, stock) SELECT id_tienda, id_producto, stock FROM stock_inicial ON CONFLICT DO NOTHING');
  });
  log.info('Semilla de maestros cargada');
  return { cargado: true };
}

async function sembrarFuente(pool, dir, log) {
  if (!(await vacia(pool, 'fuente_archivos'))) return { archivos: 0, motivo: 'ya había datos' };
  const ruta = path.join(dir, 'staging');
  const manifiesto = path.join(ruta, 'manifest.json');
  if (!fs.existsSync(manifiesto)) {
    log.warn(`No se encontró ${manifiesto}`);
    return { archivos: 0, motivo: 'archivos ausentes' };
  }
  const lista = JSON.parse(fs.readFileSync(manifiesto, 'utf8'));
  let filas = 0;
  for (const f of lista) {
    await tx(pool, async (c) => {
      await c.query('INSERT INTO fuente_archivos (archivo, dataset, formato) VALUES ($1, $2, $3)', [f.archivo, f.dataset, f.formato]);
      const cols = COLUMNAS_FUENTE[f.dataset];
      await c.query(`CREATE TEMP TABLE tmp_carga (ord SERIAL, ${cols.map((x) => `${x} TEXT`).join(', ')}) ON COMMIT DROP`);
      await copiarCsv(c, 'tmp_carga', path.join(ruta, f.archivo), cols);
      const r = await c.query(
        `INSERT INTO ${TABLA_FUENTE[f.dataset]} (archivo, ${cols.join(', ')})
         SELECT $1, ${cols.join(', ')} FROM tmp_carga ORDER BY ord`,
        [f.archivo]
      );
      filas += r.rowCount;
    });
    log.info(`Semilla: ${f.archivo} cargado`);
  }
  return { archivos: lista.length, filas };
}

async function sembrarResenas(pool, dir, log) {
  const ruta = path.join(dir, 'resenas');
  if (!fs.existsSync(ruta)) return { archivos: 0 };
  const existentes = await pool.query("SELECT count(*) AS n FROM fuente_archivos WHERE dataset = 'resenas'");
  if (Number(existentes.rows[0].n) > 0) return { archivos: 0, motivo: 'ya había datos' };
  let total = 0;
  const archivos = fs.readdirSync(ruta).filter((x) => x.endsWith('.jsonl')).sort();
  for (const archivo of archivos) {
    await tx(pool, async (c) => {
      await c.query("INSERT INTO fuente_archivos (archivo, dataset, formato) VALUES ($1, 'resenas', 'estandar')", [archivo]);
      const rl = readline.createInterface({ input: fs.createReadStream(path.join(ruta, archivo), 'utf8'), crlfDelay: Infinity });
      let lote = [];
      const vaciar = async () => {
        if (!lote.length) return;
        const params = [];
        const vals = lote.map((r, i) => {
          const b = i * 8;
          params.push(archivo, r.id_resena, r.fecha, r.id_producto, r.id_tienda, r.canal, r.puntuacion, r.texto);
          return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8})`;
        });
        await c.query(`INSERT INTO resenas (archivo, id_resena, fecha, id_producto, id_tienda, canal, puntuacion, texto) VALUES ${vals.join(',')}`, params);
        total += lote.length;
        lote = [];
      };
      for await (const linea of rl) {
        if (!linea.trim()) continue;
        lote.push(JSON.parse(linea));
        if (lote.length >= 400) await vaciar();
      }
      await vaciar();
    });
  }
  log.info(`Semilla de reseñas: ${total} cargadas`);
  return { archivos: archivos.length, filas: total };
}

async function sembrar(pool, dir, log = console) {
  if (!fs.existsSync(dir)) {
    log.warn(`No existe el directorio de datos ${dir}. Las tablas quedan vacías.`);
    return { maestros: { cargado: false }, fuente: { archivos: 0 }, resenas: { archivos: 0 } };
  }
  return {
    maestros: await sembrarMaestros(pool, dir, log),
    fuente: await sembrarFuente(pool, dir, log),
    resenas: await sembrarResenas(pool, dir, log),
  };
}

module.exports = { sembrar, COLUMNAS_FUENTE, TABLA_FUENTE };
