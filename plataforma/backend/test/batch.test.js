'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const parquet = require('@dsnp/parquetjs');
const { levantarApi, DATOS_DIR } = require('./helpers');

let t;
test.before(async () => { t = await levantarApi(); });
test.after(async () => { await t.cerrar(); });

const lineas = (b) => b.toString('utf8').split('\n');
const venta = (extra = {}) => ({ id_tienda: 'T01', id_producto: 'SKU-00001', cantidad: 2, descuento_pct: 0, medio_pago: 'Débito', ...extra });

test('la semilla carga maestros, archivos fuente y reseñas', async () => {
  const r = await t.llamar('GET', '/batch/resumen', { clave: null });
  assert.equal(r.status, 200);
  assert.equal(r.json.productos, 59);
  assert.equal(r.json.tiendas, 3);
  assert.equal(r.json.ventas, 2874 + 1229);
  assert.equal(r.json.inventario, 4195 + 1895);
  assert.equal(r.json.resenas, 60);
  const a = await t.llamar('GET', '/batch/archivos', { clave: null });
  assert.deepEqual(a.json.map((x) => [x.archivo, x.formato, x.filas]), [
    ['inventario_2025-01.csv', 'estandar', 4195], ['inventario_2025-02.csv', 'estandar', 1895],
    ['resenas_2025-01.jsonl', 'estandar', 30], ['resenas_2025-02.jsonl', 'estandar', 30],
    ['ventas_2025-01.csv', 'estandar', 2874], ['ventas_2025-02.csv', 'truncado', 1229],
  ]);
  const s = await t.pool.query('SELECT count(*)::int AS n FROM stock_actual');
  assert.equal(s.rows[0].n, (await t.pool.query('SELECT count(*)::int AS n FROM stock_inicial')).rows[0].n);
});

test('los datos fuente conservan los problemas de calidad (columnas de texto)', async () => {
  const q = await t.pool.query(
    `SELECT count(*) FILTER (WHERE id_producto IS NULL) AS sin_producto,
            count(*) FILTER (WHERE fecha_hora ~ '^\\d{2}/\\d{2}/\\d{4}') AS fecha_otro_formato,
            count(*) FILTER (WHERE precio_unitario LIKE '$%') AS precio_con_simbolo,
            count(*) - count(DISTINCT id_linea) AS repetidas
     FROM ventas_fuente WHERE archivo = 'ventas_2025-01.csv'`);
  const x = q.rows[0];
  assert.ok(Number(x.sin_producto) > 0, 'debe haber ventas sin producto');
  assert.ok(Number(x.fecha_otro_formato) > 0, 'debe haber fechas dd/mm/aaaa');
  assert.ok(Number(x.precio_con_simbolo) > 0, 'debe haber precios con $');
  assert.ok(Number(x.repetidas) > 0, 'debe haber líneas repetidas');
});

test('últimos registros de cada tabla y validación del dataset', async () => {
  for (const [dataset, minimo] of [['ventas', 10], ['inventario', 10], ['resenas', 10], ['productos', 10], ['tiendas', 3], ['parametros_stock', 10], ['clientes', 10], ['proveedores', 10]]) {
    const r = await t.llamar('GET', `/batch/ultimos?dataset=${dataset}&limite=10`, { clave: null });
    assert.equal(r.status, 200, dataset);
    assert.ok(r.json.filas.length >= Math.min(minimo, 3), dataset);
    assert.ok(r.json.columnas.length > 3);
  }
  const v = await t.llamar('GET', '/batch/ultimos?dataset=ventas&limite=3', { clave: null });
  assert.equal(v.json.filas.length, 3);
  assert.ok(v.json.filas[0].id > v.json.filas[1].id, 'los registros nuevos aparecen primero');
  assert.equal((await t.llamar('GET', '/batch/ultimos?dataset=otra', { clave: null })).status, 400);
});

test('las escrituras exigen la clave', async () => {
  assert.equal((await t.llamar('POST', '/batch/ventas', { cuerpo: venta(), clave: null })).status, 401);
  assert.equal((await t.llamar('POST', '/batch/exportar', { cuerpo: {}, clave: 'incorrecta' })).status, 401);
  assert.equal((await t.llamar('DELETE', '/batch/agregados', { clave: null })).status, 401);
});

test('agregar una venta: valida, toma el precio de lista y aparece primero', async () => {
  const r = await t.llamar('POST', '/batch/ventas', { cuerpo: venta() });
  assert.equal(r.status, 201, r.texto);
  assert.equal(r.json.archivo, 'ventas_agregadas.csv');
  assert.match(r.json.id_linea, /^T01-\d{8}-A\d{6}-01$/);
  const precio = (await t.pool.query("SELECT precio_lista FROM productos WHERE id_producto = 'SKU-00001'")).rows[0].precio_lista;
  assert.equal(r.json.precio_unitario, String(precio));
  const u = await t.llamar('GET', '/batch/ultimos?dataset=ventas&limite=1', { clave: null });
  assert.equal(u.json.filas[0].id_linea, r.json.id_linea);

  assert.equal((await t.llamar('POST', '/batch/ventas', { cuerpo: venta({ cantidad: 0 }) })).status, 400);
  assert.equal((await t.llamar('POST', '/batch/ventas', { cuerpo: venta({ id_producto: 'abc' }) })).status, 400);
  assert.equal((await t.llamar('POST', '/batch/ventas', { cuerpo: venta({ medio_pago: 'Cheque' }) })).status, 400);
  const sinProd = await t.llamar('POST', '/batch/ventas', { cuerpo: venta({ id_producto: 'SKU-99999' }) });
  assert.equal(sinProd.status, 400);
  assert.match(sinProd.json.error, /no existe/);
  assert.equal((await t.llamar('POST', '/batch/ventas', { cuerpo: venta({ id_tienda: 'T99' }) })).status, 400);
});

test('agregar una reseña', async () => {
  const r = await t.llamar('POST', '/batch/resenas', { cuerpo: { id_producto: 'SKU-00002', id_tienda: 'T02', puntuacion: 4, texto: 'Muy   buen\nproducto.' } });
  assert.equal(r.status, 201, r.texto);
  assert.equal(r.json.texto, 'Muy buen producto.');
  assert.equal(r.json.archivo, 'resenas_agregadas.jsonl');
  assert.equal((await t.llamar('POST', '/batch/resenas', { cuerpo: { id_producto: 'SKU-00002', id_tienda: 'T02', puntuacion: 9, texto: 'x' } })).status, 400);
});

test('exportar ventas: reproduce cada archivo fuente, incluida la agregada', async () => {
  const r = await t.llamar('POST', '/batch/exportar', { cuerpo: { dataset: 'ventas' } });
  assert.equal(r.status, 201, r.texto);
  assert.deepEqual(r.json.archivos.map((x) => x.archivo), ['ventas_2025-01.csv', 'ventas_2025-02.csv', 'ventas_agregadas.csv']);

  // Archivo estándar: idéntico al que generó el generador
  const original = fs.readFileSync(path.join(DATOS_DIR, 'staging', 'ventas_2025-01.csv'), 'utf8').replace(/\r\n/g, '\n');
  const exportado = t.almacen.objetos.get('export_batch/ventas/ventas_2025-01.csv').cuerpo.toString('utf8');
  assert.equal(exportado, original, 'el CSV exportado debe ser idéntico al del sistema fuente');

  // Archivo truncado: la última línea queda incompleta y sin salto de línea
  const trunc = t.almacen.objetos.get('export_batch/ventas/ventas_2025-02.csv').cuerpo.toString('utf8');
  assert.ok(!trunc.endsWith('\n'));
  const ult = lineas(Buffer.from(trunc)).pop();
  assert.equal(ult.length, 17);
  const completo = fs.readFileSync(path.join(DATOS_DIR, 'staging', 'ventas_2025-02.csv'), 'utf8').trim().split('\n');
  assert.equal(lineas(Buffer.from(trunc)).length, completo.length, 'misma cantidad de líneas');
  assert.ok(completo[completo.length - 1].startsWith(ult));

  // Archivo agregado
  const ag = lineas(t.almacen.objetos.get('export_batch/ventas/ventas_agregadas.csv').cuerpo).filter(Boolean);
  assert.equal(ag[0], 'id_ticket,id_linea,fecha_hora,id_tienda,id_caja,id_producto,cantidad,precio_unitario,descuento_pct,id_cliente,medio_pago,canal');
  assert.equal(ag.length, 2);
});

test('formato legado: separador ; y encabezados en mayúsculas', async () => {
  await t.pool.query("UPDATE fuente_archivos SET formato = 'legado' WHERE archivo = 'ventas_2025-01.csv'");
  await t.llamar('POST', '/batch/exportar', { cuerpo: { dataset: 'ventas' } });
  const l = lineas(t.almacen.objetos.get('export_batch/ventas/ventas_2025-01.csv').cuerpo);
  assert.equal(l[0], 'ID_TICKET;ID_LINEA;FECHA_HORA;ID_TIENDA;ID_CAJA;ID_PRODUCTO;CANTIDAD;PRECIO_UNITARIO;DESCUENTO_PCT;ID_CLIENTE;MEDIO_PAGO;CANAL');
  assert.ok(l[1].includes(';') && !l[1].split(';')[0].includes(','));
  await t.pool.query("UPDATE fuente_archivos SET formato = 'estandar' WHERE archivo = 'ventas_2025-01.csv'");
});

test('exportar inventario, reseñas y maestros en CSV', async () => {
  const inv = await t.llamar('POST', '/batch/exportar', { cuerpo: { dataset: 'inventario' } });
  assert.equal(inv.json.total, 2);
  const o = fs.readFileSync(path.join(DATOS_DIR, 'staging', 'inventario_2025-02.csv'), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(t.almacen.objetos.get('export_batch/inventario/inventario_2025-02.csv').cuerpo.toString('utf8'), o);

  const res = await t.llamar('POST', '/batch/exportar', { cuerpo: { dataset: 'resenas' } });
  assert.deepEqual(res.json.archivos.map((x) => x.archivo), ['resenas_2025-01.jsonl', 'resenas_2025-02.jsonl', 'resenas_agregadas.jsonl']);
  const lin = lineas(t.almacen.objetos.get('export_batch/resenas/resenas_2025-01.jsonl').cuerpo).filter(Boolean);
  assert.equal(lin.length, 30);
  const original = fs.readFileSync(path.join(DATOS_DIR, 'resenas', 'resenas_2025-01.jsonl'), 'utf8').trim().split('\n').map((x) => JSON.parse(x));
  assert.deepEqual(lin.map((x) => JSON.parse(x)), original);

  const m = await t.llamar('POST', '/batch/exportar', { cuerpo: { dataset: 'maestros', formato: 'csv' } });
  assert.equal(m.json.total, 5);
  for (const tabla of ['productos', 'tiendas']) {
    const orig = fs.readFileSync(path.join(DATOS_DIR, 'maestros', `${tabla}.csv`), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(t.almacen.objetos.get(`export_batch/${tabla}/${tabla}.csv`).cuerpo.toString('utf8'), orig, tabla);
  }
  const ps = lineas(t.almacen.objetos.get('export_batch/parametros_stock/parametros_stock.csv').cuerpo);
  assert.equal(ps[0], 'id_tienda,id_producto,demanda_diaria_estimada,punto_reorden,stock_objetivo,plazo_entrega_dias');
});

test('exportar maestros en Parquet: legible y con los tipos esperados', async () => {
  const r = await t.llamar('POST', '/batch/exportar', { cuerpo: { dataset: 'maestros', formato: 'parquet' } });
  assert.equal(r.status, 201, r.texto);
  const obj = t.almacen.objetos.get('export_batch/parquet/productos/productos.parquet');
  assert.equal(obj.cuerpo.subarray(0, 4).toString(), 'PAR1');
  const tmp = path.join(os.tmpdir(), `lectura-${Date.now()}.parquet`);
  fs.writeFileSync(tmp, obj.cuerpo);
  const lector = await parquet.ParquetReader.openFile(tmp);
  assert.equal(Number(lector.getRowCount()), 59);
  const fila = await lector.getCursor().next();
  assert.equal(typeof fila.precio_lista, 'number');
  assert.equal(typeof fila.nombre_producto, 'string');
  await lector.close();
  fs.rmSync(tmp, { force: true });
  fs.writeFileSync(path.join(os.tmpdir(), 'maestros_prueba.parquet'), obj.cuerpo);
  const ps = t.almacen.objetos.get('export_batch/parquet/parametros_stock/parametros_stock.parquet');
  assert.ok(ps && ps.cuerpo.length > 100);
});

test('exportar todo el lote y revisar el historial', async () => {
  t.almacen.objetos.clear();
  const r = await t.llamar('POST', '/batch/exportar', { cuerpo: { dataset: 'todo' } });
  assert.equal(r.status, 201, r.texto);
  assert.equal(r.json.total, 13); // ventas 3, inventario 2, reseñas 3, maestros 5
  const claves = [...t.almacen.objetos.keys()].sort();
  assert.ok(claves.includes('export_batch/ventas/ventas_agregadas.csv'));
  assert.ok(claves.includes('export_batch/clientes/clientes.csv'));
  const h = await t.llamar('GET', '/batch/exportaciones', { clave: null });
  assert.ok(h.json.length > 0 && h.json.every((x) => x.s3_uri.startsWith('s3://bucket-de-prueba/export_batch/')));
  assert.equal((await t.llamar('POST', '/batch/exportar', { cuerpo: { dataset: 'otro' } })).status, 400);
  assert.equal((await t.llamar('POST', '/batch/exportar', { cuerpo: { dataset: 'ventas', formato: 'xml' } })).status, 400);
});

test('restablecer: elimina lo agregado en la base y en S3', async () => {
  const r = await t.llamar('DELETE', '/batch/agregados');
  assert.equal(r.status, 200);
  assert.equal(r.json.ventasEliminadas, 1);
  assert.equal(r.json.resenasEliminadas, 1);
  assert.ok(!t.almacen.objetos.has('export_batch/ventas/ventas_agregadas.csv'));
  const res = await t.llamar('GET', '/batch/resumen', { clave: null });
  assert.equal(res.json.ventas, 2874 + 1229);
  assert.equal(res.json.ventas_agregadas, 0);
  const a = await t.llamar('GET', '/batch/archivos', { clave: null });
  assert.equal(a.json.length, 6);
});

test('la semilla es idempotente: reiniciar no duplica datos', async () => {
  const { sembrar } = require('../src/services/seed');
  const { silencio } = require('./helpers');
  await sembrar(t.pool, DATOS_DIR, silencio);
  const res = await t.llamar('GET', '/batch/resumen', { clave: null });
  assert.equal(res.json.ventas, 2874 + 1229);
  assert.equal(res.json.productos, 59);
});

test('valores de control: los tamaños coinciden con los archivos que realmente se exportan', async () => {
  const c = await t.llamar('GET', '/batch/controles', { clave: '' });
  assert.equal(c.status, 200);
  assert.equal(c.json.periodo, 2025);
  assert.deepEqual(c.json.meses, ['2025-01', '2025-02']);
  assert.ok(c.json.pasos_enero.length === 5 && c.json.total_limpio.filas > 0);
  assert.equal((await t.llamar('GET', '/sistema/info', { clave: '' })).json.periodoDatos, 2025);
  // se exporta todo el lote y se comparan bytes y saltos de línea con lo informado
  const ex = await t.llamar('POST', '/batch/exportar', { cuerpo: { dataset: 'todo', formato: 'csv' } });
  assert.equal(ex.status, 201);
  let comparados = 0;
  for (const [nombre, v] of Object.entries(c.json.archivos)) {
    const obj = [...t.almacen.objetos.entries()].find(([k]) => k.endsWith('/' + nombre));
    assert.ok(obj, `no se exportó ${nombre}`);
    const cuerpo = obj[1].cuerpo;
    assert.equal(v.bytes, cuerpo.length, `bytes de ${nombre}`);
    assert.equal(v.lineas, [...cuerpo].filter((b) => b === 10).length, `líneas de ${nombre}`);
    comparados++;
  }
  assert.equal(comparados, 6); // 2 de ventas, 2 de inventario y 2 de reseñas
  // el archivo truncado (febrero) no termina en salto de línea; el de enero sí
  const feb = [...t.almacen.objetos.entries()].find(([k]) => k.endsWith('ventas_2025-02.csv'))[1].cuerpo;
  assert.notEqual(feb[feb.length - 1], 10);
});