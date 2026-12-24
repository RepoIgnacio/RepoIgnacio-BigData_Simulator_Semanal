'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const parquet = require('@dsnp/parquetjs');
const { to: copiarHacia } = require('pg-copy-streams');
const { COLUMNAS_FUENTE, TABLA_FUENTE } = require('./seed');
const { registrarExportacion } = require('./repos');
const { aMensaje, procesarMensaje } = require('./mensajes');
const { AppError } = require('../errors');

const RAIZ_BATCH = 'export_batch/';
const RAIZ_STREAMING = 'export_streaming/';
const CORTE_TRUNCADO = 17; // caracteres que se conservan de la última línea de un archivo truncado

// Cada tabla en su propia carpeta, para que un crawler de Glue encuentre una tabla por carpeta
const MAESTROS = {
  productos: { orden: 'id_producto', cols: ['id_producto', 'nombre_producto', 'categoria', 'marca', 'presentacion', 'perecible', 'precio_lista', 'costo_unitario', 'id_proveedor'] },
  tiendas: { orden: 'id_tienda', cols: ['id_tienda', 'nombre_tienda', 'formato', 'comuna', 'region', 'fecha_apertura', 'metros_cuadrados', 'canal'] },
  proveedores: { orden: 'id_proveedor', cols: ['id_proveedor', 'nombre_proveedor', 'pais', 'plazo_entrega_dias'] },
  parametros_stock: { orden: 'id_tienda, id_producto', cols: ['id_tienda', 'id_producto', 'demanda_diaria_estimada', 'punto_reorden', 'stock_objetivo', 'plazo_entrega_dias'] },
  clientes: { orden: 'id_cliente', cols: ['id_cliente', 'rut', 'nombre', 'apellido', 'email', 'telefono', 'comuna', 'fecha_registro', 'segmento_fidelizacion'] },
};

const T = (type, optional = true) => ({ type, optional });
const ESQUEMAS_PARQUET = {
  productos: { id_producto: T('UTF8', false), nombre_producto: T('UTF8'), categoria: T('UTF8'), marca: T('UTF8'), presentacion: T('UTF8'), perecible: T('UTF8'), precio_lista: T('INT32'), costo_unitario: T('INT32'), id_proveedor: T('UTF8') },
  tiendas: { id_tienda: T('UTF8', false), nombre_tienda: T('UTF8'), formato: T('UTF8'), comuna: T('UTF8'), region: T('UTF8'), fecha_apertura: T('UTF8'), metros_cuadrados: T('INT32'), canal: T('UTF8') },
  proveedores: { id_proveedor: T('UTF8', false), nombre_proveedor: T('UTF8'), pais: T('UTF8'), plazo_entrega_dias: T('INT32') },
  parametros_stock: { id_tienda: T('UTF8', false), id_producto: T('UTF8', false), demanda_diaria_estimada: T('DOUBLE'), punto_reorden: T('INT32'), stock_objetivo: T('INT32'), plazo_entrega_dias: T('INT32') },
  clientes: { id_cliente: T('UTF8', false), rut: T('UTF8'), nombre: T('UTF8'), apellido: T('UTF8'), email: T('UTF8'), telefono: T('UTF8'), comuna: T('UTF8'), fecha_registro: T('UTF8'), segmento_fidelizacion: T('UTF8') },
};
const ENTEROS = new Set(['precio_lista', 'costo_unitario', 'metros_cuadrados', 'plazo_entrega_dias', 'punto_reorden', 'stock_objetivo']);

/** Prefijos que se crean al arrancar para que se vean en la consola de S3. */
const CARPETAS_RAIZ = [
  RAIZ_BATCH, RAIZ_STREAMING,
  ...['ventas', 'inventario', 'resenas', ...Object.keys(MAESTROS)].map((d) => `${RAIZ_BATCH}${d}/`),
  `${RAIZ_BATCH}parquet/`,
  `${RAIZ_STREAMING}raw/`, `${RAIZ_STREAMING}procesado/`,
];

async function copiarATexto(client, sql) {
  const flujo = client.query(copiarHacia(sql));
  const trozos = [];
  for await (const t of flujo) trozos.push(t);
  return Buffer.concat(trozos);
}

/** Genera el contenido de un archivo de ventas o inventario tal como lo entrega el sistema fuente. */
async function contenidoFuente(client, dataset, archivo, formato) {
  const cols = COLUMNAS_FUENTE[dataset];
  const sep = formato === 'legado' ? ';' : ',';
  const filas = (await copiarATexto(
    client,
    `COPY (SELECT ${cols.join(', ')} FROM ${TABLA_FUENTE[dataset]} WHERE archivo = ${client.escapeLiteral(archivo)} ORDER BY id) TO STDOUT WITH (FORMAT csv, DELIMITER '${sep}')`
  )).toString('utf8');
  const encabezado = (formato === 'legado' ? cols.map((c) => c.toUpperCase()) : cols).join(sep);
  let cuerpo = filas;
  if (formato === 'truncado' && cuerpo.length) {
    const lineas = cuerpo.replace(/\n$/, '').split('\n');
    lineas[lineas.length - 1] = lineas[lineas.length - 1].slice(0, CORTE_TRUNCADO);
    cuerpo = lineas.join('\n'); // sin salto de línea final: el archivo queda cortado
  }
  return { texto: `${encabezado}\n${cuerpo}`, filas: filas ? filas.split('\n').length - 1 : 0 };
}

async function exportarArchivoFuente({ pool, almacen }, f) {
  const client = await pool.connect();
  try {
    if (f.dataset === 'resenas') {
      const r = await client.query(
        'SELECT id_resena, fecha, id_producto, id_tienda, canal, puntuacion, texto FROM resenas WHERE archivo = $1 ORDER BY id', [f.archivo]);
      const texto = r.rows.map((x) => JSON.stringify({
        id_resena: x.id_resena, fecha: x.fecha, id_producto: x.id_producto, id_tienda: x.id_tienda,
        canal: x.canal, puntuacion: x.puntuacion, texto: x.texto,
      })).join('\n') + '\n';
      return { key: `${RAIZ_BATCH}resenas/${f.archivo}`, cuerpo: Buffer.from(texto, 'utf8'), filas: r.rowCount, tipo: 'application/x-ndjson', formato: 'jsonl' };
    }
    const { texto, filas } = await contenidoFuente(client, f.dataset, f.archivo, f.formato);
    return { key: `${RAIZ_BATCH}${f.dataset}/${f.archivo}`, cuerpo: Buffer.from(texto, 'utf8'), filas, tipo: 'text/csv; charset=utf-8', formato: 'csv' };
  } finally {
    client.release();
  }
}

async function exportarMaestro({ pool, almacen }, tabla, formato) {
  const m = MAESTROS[tabla];
  if (!m) throw new AppError(400, `maestro desconocido: ${tabla}`);
  const client = await pool.connect();
  try {
    if (formato === 'csv') {
      const buf = await copiarATexto(client, `COPY (SELECT ${m.cols.join(', ')} FROM ${tabla} ORDER BY ${m.orden}) TO STDOUT WITH (FORMAT csv, HEADER true)`);
      const filas = buf.toString('utf8').split('\n').length - 2;
      return { key: `${RAIZ_BATCH}${tabla}/${tabla}.csv`, cuerpo: buf, filas, tipo: 'text/csv; charset=utf-8', formato: 'csv' };
    }
    const r = await client.query(`SELECT ${m.cols.join(', ')} FROM ${tabla} ORDER BY ${m.orden}`);
    const tmp = path.join(os.tmpdir(), `${tabla}-${process.pid}-${Date.now()}.parquet`);
    try {
      const writer = await parquet.ParquetWriter.openFile(new parquet.ParquetSchema(ESQUEMAS_PARQUET[tabla]), tmp);
      for (const x of r.rows) {
        const fila = {};
        for (const c of m.cols) {
          let v = x[c];
          if (v === null || v === undefined) continue;
          if (v instanceof Date) v = v.toISOString().slice(0, 10);
          fila[c] = ESQUEMAS_PARQUET[tabla][c].type === 'DOUBLE' ? Number(v) : ENTEROS.has(c) ? Number(v) : String(v);
        }
        await writer.appendRow(fila);
      }
      await writer.close();
      return { key: `${RAIZ_BATCH}parquet/${tabla}/${tabla}.parquet`, cuerpo: fs.readFileSync(tmp), filas: r.rowCount, tipo: 'application/octet-stream', formato: 'parquet' };
    } finally {
      fs.rm(tmp, { force: true }, () => {});
    }
  } finally {
    client.release();
  }
}

/**
 * Exporta datos del lote batch a S3.
 *   dataset: ventas | inventario | resenas | maestros | todo
 *   formato: csv | parquet (el formato solo cambia los maestros; ventas e inventario son CSV de origen)
 */
async function exportarBatch({ pool, almacen }, { dataset, formato = 'csv' }) {
  const validos = ['ventas', 'inventario', 'resenas', 'maestros', 'todo'];
  if (!validos.includes(dataset)) throw new AppError(400, `dataset debe ser uno de: ${validos.join(', ')}`);
  if (formato !== 'csv' && formato !== 'parquet') throw new AppError(400, "formato debe ser 'csv' o 'parquet'");

  const trabajos = [];
  const datasetsFuente = dataset === 'todo' ? ['ventas', 'inventario', 'resenas'] : ['ventas', 'inventario', 'resenas'].filter((d) => d === dataset);
  if (datasetsFuente.length) {
    const lista = await pool.query(
      'SELECT archivo, dataset, formato FROM fuente_archivos WHERE dataset = ANY($1::text[]) ORDER BY dataset, agregado, archivo', [datasetsFuente]);
    for (const f of lista.rows) trabajos.push(() => exportarArchivoFuente({ pool, almacen }, f).then((x) => ({ ...x, dataset: f.dataset, archivo: f.archivo })));
  }
  if (dataset === 'maestros' || dataset === 'todo') {
    for (const tabla of Object.keys(MAESTROS)) {
      trabajos.push(() => exportarMaestro({ pool, almacen }, tabla, dataset === 'todo' ? 'csv' : formato).then((x) => ({ ...x, dataset: tabla, archivo: path.basename(x.key) })));
    }
  }
  if (!trabajos.length) throw new AppError(409, 'No hay datos para exportar.');

  const archivos = [];
  for (const t of trabajos) {
    const x = await t();
    const uri = await almacen.subir(x.key, x.cuerpo, x.tipo);
    const reg = await registrarExportacion(pool, { dataset: x.dataset, formato: x.formato, archivo: x.archivo, filas: x.filas, s3Uri: uri });
    archivos.push({ dataset: x.dataset, archivo: x.archivo, formato: x.formato, filas: x.filas, s3_uri: uri, creado_en: reg.creado_en });
  }
  return { archivos, total: archivos.length, filas: archivos.reduce((a, b) => a + b.filas, 0) };
}

/** Exporta los eventos de streaming: raw (como los recibe Kinesis) o procesado (como los deja la Lambda). */
async function exportarEventos({ pool, almacen }, { formato }) {
  if (formato !== 'raw' && formato !== 'procesado') throw new AppError(400, "formato debe ser 'raw' o 'procesado'");
  const r = await pool.query('SELECT * FROM eventos_streaming ORDER BY evento_utc, id');
  const { aEvento } = require('./repos');
  const lineas = [];
  for (const fila of r.rows) {
    const m = aMensaje(aEvento(fila));
    if (formato === 'raw') lineas.push(JSON.stringify(m));
    else {
      try {
        lineas.push(JSON.stringify(procesarMensaje(m)));
      } catch (_) { /* la Lambda lo habría rechazado */ }
    }
  }
  if (!lineas.length) throw new AppError(409, 'No hay eventos para exportar.');
  const key = formato === 'raw' ? `${RAIZ_STREAMING}raw/eventos_retail.jsonl` : `${RAIZ_STREAMING}procesado/procesados.jsonl`;
  const uri = await almacen.subir(key, Buffer.from(lineas.join('\n') + '\n', 'utf8'), 'application/x-ndjson');
  const reg = await registrarExportacion(pool, { dataset: 'eventos', formato, archivo: path.basename(key), filas: lineas.length, s3Uri: uri });
  return { ...reg, key, rechazados: r.rowCount - lineas.length };
}

module.exports = { CARPETAS_RAIZ, MAESTROS, exportarBatch, exportarEventos, exportarArchivoFuente, contenidoFuente, CORTE_TRUNCADO };
