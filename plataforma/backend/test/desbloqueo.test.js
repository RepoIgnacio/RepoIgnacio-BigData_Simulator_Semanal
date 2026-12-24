'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { levantarApi, firmarCodigo, PAR_AJENO, PAR_DOCENTE2, CLAVE } = require('./helpers');

const valido = (extra = {}) => firmarCodigo({ plataforma: 'semanal', fase: 'streaming', seccion: 'SEC-001', expira: '2999-12-31', ...extra });

test('desbloqueo de streaming', async (t) => {
  const ctx = await levantarApi({ sembrarDatos: false, desbloqueado: false });
  t.after(() => ctx.cerrar());
  const { llamar } = ctx;

  await t.test('al inicio solo batch está habilitado', async () => {
    const r = await llamar('GET', '/sistema/fases', { clave: '' });
    assert.equal(r.status, 200);
    assert.equal(r.json.batch.habilitado, true);
    assert.equal(r.json.streaming.habilitado, false);
  });

  await t.test('las rutas de streaming responden 423 mientras esté bloqueado, incluso con la clave', async () => {
    for (const [metodo, ruta] of [['GET', '/streaming/eventos'], ['GET', '/streaming/feed'], ['GET', '/streaming/estado'],
      ['POST', '/streaming/fuente'], ['POST', '/streaming/exportar']]) {
      const r = await llamar(metodo, ruta, { cuerpo: metodo === 'POST' ? {} : undefined });
      assert.equal(r.status, 423, `${metodo} ${ruta}`);
      assert.match(r.json.error, /bloqueada/);
    }
  });

  await t.test('batch no se ve afectado', async () => {
    const r = await llamar('GET', '/batch/resumen', { clave: '' });
    assert.equal(r.status, 200);
  });

  await t.test('desbloquear exige la clave de acceso', async () => {
    const r = await llamar('POST', '/sistema/desbloquear', { cuerpo: { codigo: valido() }, clave: '' });
    assert.equal(r.status, 401);
  });

  await t.test('rechaza códigos inválidos', async () => {
    const casos = [
      ['sin código', undefined, 400],
      ['texto cualquiera', 'hola', 400],
      ['firmado por una clave no registrada', firmarCodigo({ plataforma: 'semanal', fase: 'streaming', expira: '2999-12-31' }, PAR_AJENO), 403],
      ['de otra plataforma', valido({ plataforma: 'parcial' }), 403],
      ['de otra fase', valido({ fase: 'batch' }), 403],
      ['caducado', valido({ expira: '2020-01-01' }), 403],
      ['fecha mal escrita', valido({ expira: '31-12-2999' }), 400],
    ];
    for (const [nombre, codigo, esperado] of casos) {
      const r = await llamar('POST', '/sistema/desbloquear', { cuerpo: { codigo } });
      assert.equal(r.status, esperado, nombre);
    }
    const adulterado = valido();
    const partes = adulterado.split('.');
    const carga = JSON.parse(Buffer.from(partes[1], 'base64url').toString());
    carga.expira = '3000-01-01';
    partes[1] = Buffer.from(JSON.stringify(carga)).toString('base64url');
    const r = await llamar('POST', '/sistema/desbloquear', { cuerpo: { codigo: partes.join('.') } });
    assert.equal(r.status, 403, 'carga modificada');
    assert.equal((await llamar('GET', '/streaming/eventos')).status, 423);
  });

  await t.test('un código válido habilita streaming y queda guardado', async () => {
    const r = await llamar('POST', '/sistema/desbloquear', { cuerpo: { codigo: valido() } });
    assert.equal(r.status, 200);
    assert.equal(r.json.streaming.habilitado, true);
    assert.equal(r.json.streaming.seccion, 'SEC-001');
    assert.equal((await llamar('GET', '/streaming/eventos')).status, 200);
    const f = await llamar('GET', '/sistema/fases', { clave: '' });
    assert.equal(f.json.streaming.habilitado, true);
    const fila = await ctx.pool.query("SELECT valor FROM configuracion WHERE clave = 'fase_streaming'");
    assert.equal(fila.rows[0].valor.seccion, 'SEC-001');
  });

  await t.test('no se puede volver a bloquear y un segundo código no cambia nada', async () => {
    const r = await llamar('POST', '/sistema/desbloquear', { cuerpo: { codigo: 'basura' } });
    assert.equal(r.status, 200);
    assert.equal(r.json.streaming.habilitado, true);
  });
});

test('el estado de desbloqueo sobrevive a un reinicio de la aplicación', async (t) => {
  const ctx = await levantarApi({ sembrarDatos: false, desbloqueado: false });
  await ctx.llamar('POST', '/sistema/desbloquear', { cuerpo: { codigo: valido() } });
  const { crearApp } = require('../src/app');
  const nueva = crearApp({ pool: ctx.pool, config: ctx.cfg, almacen: ctx.almacen, kinesis: ctx.kinesis, fuente: ctx.fuente, log: { info() {}, warn() {}, error() {}, log() {} } });
  const srv = await new Promise((res) => { const s = nueva.listen(0, '127.0.0.1', () => res(s)); });
  t.after(async () => { await new Promise((r) => srv.close(r)); await ctx.cerrar(); });
  const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/streaming/eventos`, { headers: { 'x-api-key': CLAVE } });
  assert.equal(r.status, 200);
});

test('acepta el código de cualquier docente registrado', async (t) => {
  const ctx = await levantarApi({ sembrarDatos: false, desbloqueado: false });
  t.after(() => ctx.cerrar());
  const codigo = firmarCodigo({ plataforma: 'semanal', fase: 'streaming', seccion: 'SEC-002', docente: 'otro', expira: '2999-12-31' }, PAR_DOCENTE2);
  const r = await ctx.llamar('POST', '/sistema/desbloquear', { cuerpo: { codigo } });
  assert.equal(r.status, 200);
  assert.equal(r.json.streaming.seccion, 'SEC-002');
});

test('un código sin sección ni caducidad (el que genera el docente) desbloquea', async (t) => {
  const ctx = await levantarApi({ sembrarDatos: false, desbloqueado: false });
  t.after(() => ctx.cerrar());
  const codigo = firmarCodigo({ plataforma: 'semanal', fase: 'streaming' });
  const r = await ctx.llamar('POST', '/sistema/desbloquear', { cuerpo: { codigo } });
  assert.equal(r.status, 200);
  assert.equal(r.json.streaming.habilitado, true);
  assert.equal((await ctx.llamar('GET', '/streaming/eventos')).status, 200);
});
