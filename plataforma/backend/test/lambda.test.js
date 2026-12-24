'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const { procesarMensaje, aMensaje } = require('../src/services/mensajes');

const LAMBDA_DIR = path.join(__dirname, '..', '..', 'frontend', 'public', 'insumos', 'streaming');

const ok = (m) => procesarMensaje({ ...base(), ...m });
const base = () => ({
  tipo_evento: 'venta_pos', id_ticket: 'T01-20260504-S1', id_linea: 'T01-20260504-S1-01', id_tienda: 'T01', id_caja: 2,
  id_producto: 'SKU-00012', cantidad: 2, precio_unitario: 2490, descuento_pct: 0, id_cliente: 'C000123', medio_pago: 'Débito',
  canal: 'TIENDA', ts_evento: '2026-05-04T12:05:32.350Z', ingesta_utc: '2026-05-04T12:05:32.900Z',
});

test('reglas de la Lambda en JavaScript (las mismas que lambda_function.py)', () => {
  const s = ok({});
  assert.equal(s.monto, 4980);
  assert.equal(s.minuto_utc, '2026-05-04 12:05');
  assert.equal(s.evento_utc, '2026-05-04T12:05:32.350000+00:00');
  assert.equal(ok({ descuento_pct: 10 }).monto, 4482);
  assert.equal(ok({ cantidad: '3' }).cantidad, 3);
  for (const malo of [{ cantidad: 0 }, { precio_unitario: -1 }, { id_linea: '' }, { id_linea: null }, { id_tienda: 'T1' }, { id_producto: 'X' },
    { descuento_pct: 150 }, { ts_evento: '2026-05-04T12:00:00' }, { ts_evento: 'no' }, { cantidad: 1.5 }, { cantidad: true }, { tipo_evento: 'otro' }]) {
    assert.throws(() => ok(malo), Error, JSON.stringify(malo));
  }
  const mov = { tipo_evento: 'movimiento_inventario', id_tienda: 'T02', id_producto: 'SKU-00003', tipo_movimiento: 'reposicion', cantidad: 30, stock_resultante: 41, ts_evento: '2026-05-04T12:06:00Z' };
  assert.equal(procesarMensaje(mov).stock_resultante, 41);
  assert.equal(procesarMensaje(mov).evento_utc, '2026-05-04T12:06:00+00:00');
  assert.throws(() => procesarMensaje({ ...mov, stock_resultante: -1 }));
  assert.throws(() => procesarMensaje({ ...mov, tipo_movimiento: 'robo' }));
});

// Comprueba que lambda_function.py (la que reciben los estudiantes) y el exportador de la aplicación
// producen exactamente el mismo resultado. Se omite si no hay Python disponible.
test('lambda_function.py y la aplicación procesan igual los mismos mensajes', (ctx) => {
  const python = ['python', 'python3'].find((p) => spawnSync(p, ['--version']).status === 0);
  if (!python) return ctx.skip('Python no está disponible');
  const casos = [
    base(), { ...base(), precio_unitario: -1 }, { ...base(), cantidad: 0 }, { ...base(), id_linea: null }, { ...base(), descuento_pct: 25, cantidad: 3 },
    { ...base(), descuento_pct: null }, { ...base(), id_tienda: 'TX' }, { ...base(), ts_evento: '2026-05-04T12:05:32Z' },
    { ...base(), ts_evento: '2026-05-04T09:05:32.5-03:00' }, { ...base(), ts_evento: '2026-05-04T12:05:32' },
    { ...base(), id_caja: null, canal: 'WEB' },
    { tipo_evento: 'movimiento_inventario', id_tienda: 'T02', id_producto: 'SKU-00003', tipo_movimiento: 'reposicion', cantidad: 30, stock_resultante: 41, ts_evento: '2026-05-04T12:06:00.123Z', ingesta_utc: '2026-05-04T12:06:00.5Z' },
    { tipo_evento: 'movimiento_inventario', id_tienda: 'T02', id_producto: 'SKU-00003', tipo_movimiento: 'quiebre', cantidad: 0, stock_resultante: 0, ts_evento: '2026-05-04T12:06:00Z' },
    { tipo_evento: 'movimiento_inventario', id_tienda: 'T02', id_producto: 'SKU-00003', tipo_movimiento: 'venta', cantidad: 1, stock_resultante: -3, ts_evento: '2026-05-04T12:06:00Z' },
    { tipo_evento: 'movimiento_inventario', id_tienda: 'T02', id_producto: 'SKU-00003', tipo_movimiento: 'robo', cantidad: 1, stock_resultante: 3, ts_evento: '2026-05-04T12:06:00Z' },
    { tipo_evento: 'otro' }, { ...base(), cantidad: '4' }, { ...base(), cantidad: 2.5 },
  ];
  const registros = casos.map((c, i) => ({ recordId: `r${i}`, data: Buffer.from(JSON.stringify(c) + '\n').toString('base64') }));
  const script = `
import json, sys
sys.path.insert(0, ${JSON.stringify(LAMBDA_DIR)})
import lambda_function
ev = json.load(sys.stdin)
out = lambda_function.lambda_handler(ev, None)
print(json.dumps(out))
`;
  const r = spawnSync(python, ['-c', script], { input: JSON.stringify({ records: registros }), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const salida = JSON.parse(r.stdout.trim().split('\n').pop()).records;
  casos.forEach((c, i) => {
    let esperado = null;
    try { esperado = procesarMensaje(c); } catch (_) { /* rechazado */ }
    const py = salida[i];
    if (esperado === null) assert.equal(py.result, 'ProcessingFailed', `caso ${i}: ${JSON.stringify(c)}`);
    else {
      assert.equal(py.result, 'Ok', `caso ${i}: ${JSON.stringify(c)}`);
      assert.deepEqual(JSON.parse(Buffer.from(py.data, 'base64').toString()), esperado, `caso ${i}`);
    }
  });
});

test('prueba_firehose.json da los resultados que indica la guía', (ctx) => {
  const python = ['python', 'python3'].find((p) => spawnSync(p, ['--version']).status === 0);
  if (!python) return ctx.skip('Python no está disponible');
  const evento = fs.readFileSync(path.join(LAMBDA_DIR, 'prueba_firehose.json'), 'utf8');
  const script = `
import json, sys
sys.path.insert(0, ${JSON.stringify(LAMBDA_DIR)})
import lambda_function
print(json.dumps(lambda_function.lambda_handler(json.load(sys.stdin), None)))
`;
  const r = spawnSync(python, ['-c', script], { input: evento, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const res = Object.fromEntries(JSON.parse(r.stdout.trim().split('\n').pop()).records.map((x) => [x.recordId, x.result]));
  assert.deepEqual(res, { r1: 'Ok', r2: 'ProcessingFailed', r3: 'Ok', r4: 'Ok', r5: 'ProcessingFailed' });
});
