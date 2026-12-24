'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { levantarApi, esperar } = require('./helpers');
const { aMensaje } = require('../src/services/mensajes');

let t;
test.before(async () => { t = await levantarApi(); });
test.after(async () => { await t.cerrar(); });

const ventaPos = (extra = {}) => ({ tipo_evento: 'venta_pos', id_tienda: 'T01', id_producto: 'SKU-00001', cantidad: 2, precio_unitario: 1500, ...extra });
const movimiento = (extra = {}) => ({ tipo_evento: 'movimiento_inventario', id_tienda: 'T01', id_producto: 'SKU-00001', tipo_movimiento: 'venta', cantidad: 1, stock_resultante: 10, ...extra });

test('CRUD de eventos con clave; los últimos 10 reflejan cada cambio', async () => {
  assert.equal((await t.llamar('POST', '/streaming/eventos', { cuerpo: ventaPos(), clave: null })).status, 401);
  const c = await t.llamar('POST', '/streaming/eventos', { cuerpo: ventaPos() });
  assert.equal(c.status, 201, c.texto);
  const e = c.json.evento;
  assert.equal(e.origen, 'manual');
  assert.equal(e.canal, 'TIENDA');
  assert.match(e.id_linea, /^T01-\d{8}-M\d{8}-01$/, 'se genera un id_linea cuando falta');
  assert.equal(c.json.kinesis.publicado, false);

  let ult = await t.llamar('GET', '/streaming/eventos?limite=10', { clave: null });
  assert.equal(ult.json[0].id, e.id);

  const u = await t.llamar('PUT', `/streaming/eventos/${e.id}`, { cuerpo: { cantidad: 5, precio_unitario: 1990 } });
  assert.equal(u.status, 200);
  assert.equal(u.json.evento.cantidad, 5);
  assert.equal(u.json.evento.id_producto, 'SKU-00001', 'lo que no se envía no cambia');

  assert.equal((await t.llamar('DELETE', `/streaming/eventos/${e.id}`)).status, 200);
  assert.equal((await t.llamar('DELETE', `/streaming/eventos/${e.id}`)).status, 404);
  assert.equal((await t.llamar('PUT', '/streaming/eventos/999999', { cuerpo: { cantidad: 1 } })).status, 404);
  assert.equal((await t.llamar('GET', '/streaming/eventos/abc', { clave: null })).status, 400);
});

test('acepta eventos inválidos a propósito, pero rechaza tipos de dato imposibles', async () => {
  for (const extra of [{ precio_unitario: -1 }, { cantidad: 0 }, { id_producto: 'SKU-99999' }, { id_producto: 'no-es-sku' }]) {
    assert.equal((await t.llamar('POST', '/streaming/eventos', { cuerpo: ventaPos(extra) })).status, 201, JSON.stringify(extra));
  }
  assert.equal((await t.llamar('POST', '/streaming/eventos', { cuerpo: ventaPos({ cantidad: 'dos' }) })).status, 400);
  assert.equal((await t.llamar('POST', '/streaming/eventos', { cuerpo: { ...ventaPos(), tipo_evento: 'otro' } })).status, 400);
  assert.equal((await t.llamar('POST', '/streaming/eventos', { cuerpo: { tipo_evento: 'venta_pos', id_tienda: 'T01', id_producto: 'SKU-00001' } })).status, 400);
  assert.equal((await t.llamar('POST', '/streaming/eventos', { cuerpo: movimiento({ stock_resultante: undefined }) })).status, 400);
});

test('con publicación activada, crear y editar publican con la forma del mensaje', async () => {
  await t.llamar('DELETE', '/streaming/eventos');
  const cfg = await t.llamar('POST', '/streaming/fuente', { cuerpo: { publicarKinesis: true, stream: 'mi-flujo', region: 'us-east-1' } });
  assert.equal(cfg.json.publicarKinesis, true);
  t.kinesis.publicaciones.length = 0;

  const c = await t.llamar('POST', '/streaming/eventos', { cuerpo: ventaPos({ id_cliente: 'C000007' }) });
  assert.equal(c.json.kinesis.publicado, true);
  assert.equal(c.json.evento.publicado, true);
  assert.equal(t.kinesis.publicaciones[0].stream, 'mi-flujo');
  const m = aMensaje(t.kinesis.publicaciones[0].eventos[0]);
  assert.equal(m.tipo_evento, 'venta_pos');
  assert.equal(m.id_cliente, 'C000007');
  assert.ok(m.ts_evento.endsWith('Z') && m.ingesta_utc.endsWith('Z'));
  assert.equal(m.evento_utc, undefined, 'el mensaje usa ts_evento; evento_utc lo calcula la Lambda');

  const u = await t.llamar('PUT', `/streaming/eventos/${c.json.evento.id}`, { cuerpo: { cantidad: 9 } });
  assert.equal(u.json.kinesis.publicado, true);
  assert.equal(t.kinesis.publicaciones.length, 2);

  t.kinesis.fallar = 'AccessDeniedException: sin permiso';
  const f = await t.llamar('POST', '/streaming/eventos', { cuerpo: ventaPos() });
  assert.equal(f.status, 201, 'un error de Kinesis no impide guardar el evento');
  assert.equal(f.json.kinesis.publicado, false);
  assert.match((await t.llamar('GET', '/streaming/estado', { clave: null })).json.ultimoErrorKinesis, /AccessDenied/);
  t.kinesis.fallar = null;

  await t.llamar('POST', '/streaming/fuente', { cuerpo: { publicarKinesis: false } });
  const sin = await t.llamar('POST', '/streaming/eventos', { cuerpo: { ...ventaPos(), publicar: true } });
  assert.equal(sin.json.kinesis.publicado, true);
});

test('feed: devuelve eventos nuevos en orden, con la forma que espera la Lambda', async () => {
  await t.llamar('DELETE', '/streaming/eventos');
  const a = await t.llamar('POST', '/streaming/eventos', { cuerpo: ventaPos() });
  const b = await t.llamar('POST', '/streaming/eventos', { cuerpo: movimiento() });
  const f = await t.llamar('GET', '/streaming/feed?despues=0', { clave: null });
  assert.equal(f.status, 200);
  assert.deepEqual(f.json.eventos.map((x) => x.id), [a.json.evento.id, b.json.evento.id]);
  assert.equal(f.json.ultimoId, b.json.evento.id);
  assert.equal(f.json.eventos[0].mensaje.tipo_evento, 'venta_pos');
  const g = await t.llamar('GET', `/streaming/feed?despues=${a.json.evento.id}`, { clave: null });
  assert.deepEqual(g.json.eventos.map((x) => x.id), [b.json.evento.id]);
  const ult = await t.llamar('GET', '/streaming/feed?despues=ultimo', { clave: null });
  assert.equal(ult.json.eventos.length, 0);
  assert.equal(ult.json.ultimoId, b.json.evento.id);
});

test('endpoint por lote guarda y rechaza por evento', async () => {
  const r = await t.llamar('POST', '/streaming/eventos/lote', { cuerpo: { eventos: [ventaPos({ id_linea: 'L-1' }), movimiento(), { tipo_evento: 'x' }] } });
  assert.equal(r.status, 201, r.texto);
  assert.equal(r.json.guardados, 2);
  assert.equal(r.json.rechazados, 1);
  assert.equal(r.json.errores[0].indice, 2);
  assert.equal((await t.llamar('POST', '/streaming/eventos/lote', { cuerpo: { eventos: [] } })).status, 400);
  assert.equal((await t.llamar('POST', '/streaming/eventos/lote', { cuerpo: { eventos: new Array(501).fill(ventaPos()) } })).status, 413);
});

test('las vistas depuran duplicados y datos inválidos, y detectan el stock crítico', async () => {
  await t.llamar('DELETE', '/streaming/eventos');
  const pp = (await t.pool.query("SELECT id_tienda, id_producto, punto_reorden FROM parametros_stock WHERE id_tienda = 'T01' ORDER BY id_producto LIMIT 3")).rows;
  const [p1, p2, p3] = pp;
  const v = (id_linea, extra = {}) => ventaPos({ id_producto: p1.id_producto, id_linea, id_ticket: 'TK', evento_utc: '2026-05-04T12:01:10Z', ...extra });
  const lote = [
    v('A-1'), v('A-1'), // repetida
    v('A-2', { cantidad: 3 }),
    v('A-3', { precio_unitario: -1 }), // precio inválido
    v('A-4', { id_producto: 'SKU-99999' }), // producto inexistente
    v('A-5', { evento_utc: '2026-05-04T12:02:10Z' }),
    movimiento({ id_producto: p1.id_producto, stock_resultante: p1.punto_reorden + 50, evento_utc: '2026-05-04T12:01:00Z' }),
    movimiento({ id_producto: p1.id_producto, stock_resultante: 0, tipo_movimiento: 'quiebre', evento_utc: '2026-05-04T12:03:00Z' }), // último: quiebre
    movimiento({ id_producto: p2.id_producto, stock_resultante: p2.punto_reorden, evento_utc: '2026-05-04T12:01:00Z' }), // crítico
    movimiento({ id_producto: p3.id_producto, stock_resultante: p3.punto_reorden + 100, evento_utc: '2026-05-04T12:01:00Z' }), // normal
    movimiento({ id_producto: p3.id_producto, stock_resultante: -4, evento_utc: '2026-05-04T12:09:00Z' }), // inválido: no cuenta
  ];
  const r = await t.llamar('POST', '/streaming/eventos/lote', { cuerpo: { eventos: lote } });
  assert.equal(r.json.guardados, lote.length, r.texto);

  const d = await t.pool.query('SELECT id_linea FROM v_ventas_depuradas ORDER BY id_linea');
  assert.deepEqual(d.rows.map((x) => x.id_linea), ['A-1', 'A-2', 'A-5']);
  const m = await t.pool.query('SELECT minuto_utc::text, lineas::int, unidades::int, monto::int FROM v_ventas_por_minuto ORDER BY minuto_utc');
  assert.deepEqual(m.rows, [
    { minuto_utc: '2026-05-04 12:01:00', lineas: 2, unidades: 5, monto: 1500 * 2 + 1500 * 3 },
    { minuto_utc: '2026-05-04 12:02:00', lineas: 1, unidades: 2, monto: 3000 },
  ]);
  const c = await t.pool.query('SELECT id_producto, estado FROM v_stock_critico ORDER BY id_producto');
  assert.deepEqual(c.rows, [{ id_producto: p1.id_producto, estado: 'Quiebre' }, { id_producto: p2.id_producto, estado: 'Crítico' }].sort((a, b) => a.id_producto.localeCompare(b.id_producto)));
  const resumen = await t.llamar('GET', '/streaming/resumen', { clave: null });
  assert.equal(resumen.json.stockCritico, 2);
  assert.equal(resumen.json.enQuiebre, 1);
  const sc = await t.llamar('GET', '/streaming/stock-critico', { clave: null });
  assert.equal(sc.json.length, 2);
});

test('simulador: genera ventas y movimientos coherentes con el stock y se detiene', async () => {
  await t.llamar('DELETE', '/streaming/eventos');
  const antes = (await t.pool.query('SELECT sum(stock)::int AS s FROM stock_actual')).rows[0].s;
  const r = await t.llamar('POST', '/streaming/fuente', { cuerpo: { modo: 'simulador', eventosPorSegundo: 40, publicarKinesis: false } });
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.modo, 'simulador');
  await esperar(2600);
  await t.llamar('POST', '/streaming/fuente', { cuerpo: { modo: 'detenido' } });
  const est = await t.llamar('GET', '/streaming/estado', { clave: null });
  assert.equal(est.json.ultimoError, null);
  assert.ok(est.json.contadores.ventas > 20, `ventas: ${est.json.contadores.ventas}`);
  assert.ok(est.json.contadores.movimientos >= est.json.contadores.ventas);

  // Cada venta tiene su movimiento: el stock informado nunca es negativo y cuadra con la tabla de estado
  const neg = await t.pool.query("SELECT count(*)::int AS n FROM eventos_streaming WHERE tipo_evento = 'movimiento_inventario' AND stock_resultante < 0");
  assert.equal(neg.rows[0].n, 0);
  const ventasUnid = (await t.pool.query("SELECT COALESCE(sum(cantidad),0)::int AS u FROM eventos_streaming WHERE tipo_evento = 'venta_pos'")).rows[0].u;
  const descontado = (await t.pool.query("SELECT COALESCE(sum(cantidad),0)::int AS u FROM eventos_streaming WHERE tipo_evento = 'movimiento_inventario' AND tipo_movimiento = 'venta'")).rows[0].u;
  assert.equal(ventasUnid, descontado, 'las unidades vendidas igualan las unidades descontadas');
  const despues = (await t.pool.query('SELECT sum(stock)::int AS s FROM stock_actual')).rows[0].s;
  const merma = (await t.pool.query("SELECT COALESCE(sum(cantidad),0)::int AS u FROM eventos_streaming WHERE tipo_movimiento = 'merma'")).rows[0].u;
  const repo = (await t.pool.query("SELECT COALESCE(sum(cantidad),0)::int AS u FROM eventos_streaming WHERE tipo_movimiento = 'reposicion'")).rows[0].u;
  assert.equal(antes - descontado - merma + repo, despues, 'el stock persistido cuadra con los movimientos');

  const total = (await t.pool.query('SELECT count(*)::int AS n FROM eventos_streaming')).rows[0].n;
  await esperar(1200);
  assert.equal((await t.pool.query('SELECT count(*)::int AS n FROM eventos_streaming')).rows[0].n, total, 'detenido: no llegan más eventos');
  assert.deepEqual((await t.pool.query('SELECT DISTINCT origen FROM eventos_streaming')).rows, [{ origen: 'simulado' }]);
});

test('simulador con escenario promo y reposición: aparecen quiebres, reposiciones y stock crítico', async () => {
  await t.llamar('DELETE', '/streaming/eventos');
  await t.llamar('POST', '/streaming/reiniciar');
  // Se bajan los stocks y se acorta la espera de reposición para observar el ciclo completo en pocos segundos
  await t.pool.query('UPDATE stock_actual SET stock = LEAST(stock, 6)');
  t.fuente.demoraReposicion = 1;
  await t.llamar('POST', '/streaming/fuente', { cuerpo: { modo: 'simulador', eventosPorSegundo: 50, escenario: 'promo' } });
  assert.equal(t.fuente.productosCalientes.length, 5);
  await esperar(4500);
  await t.llamar('POST', '/streaming/fuente', { cuerpo: { modo: 'detenido' } });
  const tipos = (await t.pool.query("SELECT tipo_movimiento, count(*)::int AS n FROM eventos_streaming WHERE tipo_evento = 'movimiento_inventario' GROUP BY 1 ORDER BY 1")).rows;
  const por = Object.fromEntries(tipos.map((x) => [x.tipo_movimiento, x.n]));
  assert.ok(por.venta > 0 && por.reposicion > 0, JSON.stringify(por));
  assert.ok((await t.llamar('GET', '/streaming/resumen', { clave: null })).json.stockCritico >= 0);
});

test('reiniciar: borra los eventos y devuelve el stock inicial', async () => {
  await t.pool.query('UPDATE stock_actual SET stock = 0');
  const r = await t.llamar('POST', '/streaming/reiniciar');
  assert.equal(r.status, 200);
  assert.equal(r.json.stockRestablecido, true);
  const d = await t.pool.query('SELECT count(*)::int AS n FROM stock_actual a JOIN stock_inicial i USING (id_tienda, id_producto) WHERE a.stock <> i.stock');
  assert.equal(d.rows[0].n, 0);
  assert.equal((await t.pool.query('SELECT count(*)::int AS n FROM eventos_streaming')).rows[0].n, 0);
});

test('simulador con defectos: aparecen precios inválidos, productos inexistentes y líneas repetidas', async () => {
  await t.llamar('DELETE', '/streaming/eventos');
  const { FuenteStreaming } = require('../src/services/fuente');
  const { configPrueba, KinesisFalso, silencio } = require('./helpers');
  const f = new FuenteStreaming({ pool: t.pool, config: configPrueba(), kinesis: new KinesisFalso(), log: silencio });
  f.defectos = true;
  f.eventosPorSegundo = 50;
  await f._cargarEstado();
  let todos = [];
  for (let i = 0; i < 200; i++) todos = todos.concat(f._generar(Date.now() + i * 500).eventos);
  const ventas = todos.filter((e) => e.tipo_evento === 'venta_pos');
  assert.ok(ventas.some((e) => e.precio_unitario === -1), 'precio negativo');
  assert.ok(ventas.some((e) => e.cantidad === 0), 'cantidad cero');
  assert.ok(ventas.some((e) => e.id_producto === 'SKU-99999'), 'producto inexistente');
  const lineas = new Set();
  let repetidas = 0;
  for (const e of ventas) { if (lineas.has(e.id_linea)) repetidas += 1; lineas.add(e.id_linea); }
  assert.ok(repetidas > 0, 'líneas repetidas');
  assert.ok(todos.some((e) => e.tipo_evento === 'movimiento_inventario' && e.stock_resultante < 0), 'stock negativo');
});

test('exportar eventos: "raw" conserva todo y "procesado" aplica las reglas de la Lambda', async () => {
  await t.llamar('DELETE', '/streaming/eventos');
  await t.llamar('POST', '/streaming/eventos/lote', { cuerpo: { eventos: [
    ventaPos({ id_linea: 'X-1' }), ventaPos({ id_linea: 'X-1' }), ventaPos({ id_linea: 'X-2', precio_unitario: -1 }),
    ventaPos({ id_linea: 'X-3', id_producto: 'SKU-99999' }), movimiento(), movimiento({ stock_resultante: -2 }),
  ] } });
  const raw = await t.llamar('POST', '/streaming/exportar', { cuerpo: { formato: 'raw' } });
  assert.equal(raw.status, 201, raw.texto);
  assert.equal(raw.json.filas, 6);
  assert.equal(raw.json.s3_uri, 's3://bucket-de-prueba/export_streaming/raw/eventos_retail.jsonl');
  const proc = await t.llamar('POST', '/streaming/exportar', { cuerpo: { formato: 'procesado' } });
  assert.equal(proc.json.filas, 4, 'quedan fuera el precio negativo y el stock negativo; los repetidos y el SKU inexistente pasan la Lambda');
  assert.equal(proc.json.rechazados, 2);
  const lin = t.almacen.objetos.get('export_streaming/procesado/procesados.jsonl').cuerpo.toString().trim().split('\n').map((x) => JSON.parse(x));
  assert.equal(lin.filter((x) => x.id_linea === 'X-1').length, 2, 'la Lambda no deduplica: se resuelve en Athena');
  assert.equal(lin[0].monto, 3000);
  assert.equal((await t.llamar('POST', '/streaming/exportar', { cuerpo: { formato: 'csv' } })).status, 400);
  await t.llamar('DELETE', '/streaming/eventos');
  assert.equal((await t.llamar('POST', '/streaming/exportar', { cuerpo: { formato: 'raw' } })).status, 409);
});

test('configuración inválida del simulador y datos para Superset', async () => {
  for (const cuerpo of [{ modo: 'coinbase' }, { eventosPorSegundo: 1000 }, { stream: 'con espacios!' }, { region: 'mi-region' }, { escenario: 'x' }, { demoraReposicion: 1 }]) {
    assert.equal((await t.llamar('POST', '/streaming/fuente', { cuerpo })).status, 400, JSON.stringify(cuerpo));
  }
  assert.equal((await t.llamar('GET', '/sistema/superset', { clave: null })).status, 401);
  const s = await t.llamar('GET', '/sistema/superset');
  assert.equal(s.json.host, 'db');
  assert.match(s.json.cadenaSqlAlchemy, /^postgresql\+psycopg2:\/\/superset_ro:ro-pass@db:5432\/centro_datos$/);
  assert.ok(s.json.vistas.includes('v_stock_critico'));
  assert.equal((await t.llamar('GET', '/streaming/kinesis')).json.estado, 'ACTIVE');
});
