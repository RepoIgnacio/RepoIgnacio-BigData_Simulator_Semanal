'use strict';
const express = require('express');
const { AppError, asyncHandler } = require('../errors');
const { validarEvento } = require('../validators');
const repos = require('../services/repos');
const exportaciones = require('../services/exportaciones');
const { aMensaje } = require('../services/mensajes');

function limite(valor, max = 100) {
  const n = parseInt(valor, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(1, n)) : 10;
}

function idDe(req) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) throw new AppError(400, 'id no válido');
  return id;
}

/** Genera un id_linea único para los eventos de venta creados a mano que no lo traen. */
function idLineaManual(e) {
  const d = new Date(e.evento_utc);
  const dia = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  const n = String(Date.now() % 100000000).padStart(8, '0');
  return { id_ticket: `${e.id_tienda}-${dia}-M${n}`, id_linea: `${e.id_tienda}-${dia}-M${n}-01` };
}

module.exports = function rutasStreaming({ pool, almacen, fuente, kinesis, requerirClave }) {
  const r = express.Router();

  async function publicarSiCorresponde(eventos, solicitado) {
    const publicar = solicitado === undefined ? fuente.publicarKinesis : !!solicitado;
    if (!publicar) return { publicado: false };
    const conIngesta = eventos.map((e) => ({ ...e, ingesta_utc: new Date().toISOString() }));
    const res = await fuente.publicarEventos(conIngesta);
    return { publicado: res.fallidos === 0, confirmados: res.confirmados.length, fallidos: res.fallidos, error: res.ultimoError, stream: fuente.stream };
  }

  r.get('/streaming/eventos', asyncHandler(async (req, res) => {
    res.json(await repos.ultimosEventos(pool, limite(req.query.limite)));
  }));

  // El productor de CloudShell lee de aquí y envía a Kinesis. Devuelve mensajes con la forma que espera la Lambda.
  r.get('/streaming/feed', asyncHandler(async (req, res) => {
    const despues = req.query.despues === 'ultimo' ? await repos.ultimoIdEvento(pool) : Math.max(0, parseInt(req.query.despues, 10) || 0);
    const eventos = await repos.feed(pool, despues, limite(req.query.limite || 200, 500));
    res.json({
      ultimoId: eventos.length ? eventos[eventos.length - 1].id : despues,
      fuente: fuente.estado().modo,
      eventos: eventos.map((e) => ({ id: e.id, mensaje: aMensaje(e) })),
    });
  }));

  r.get('/streaming/eventos/:id', asyncHandler(async (req, res) => {
    const e = await repos.obtenerEvento(pool, idDe(req));
    if (!e) throw new AppError(404, 'Evento no encontrado');
    res.json(e);
  }));

  r.post('/streaming/eventos', requerirClave, asyncHandler(async (req, res) => {
    const v = validarEvento(req.body);
    if (!v.ok) throw new AppError(400, 'Datos del evento no válidos', v.errores);
    const datos = { ...v.valor, origen: 'manual' };
    if (datos.tipo_evento === 'venta_pos') {
      const auto = idLineaManual(datos);
      if (!datos.id_linea) datos.id_linea = auto.id_linea;
      if (!datos.id_ticket) datos.id_ticket = auto.id_ticket;
      if (!datos.canal) datos.canal = 'TIENDA';
    }
    const [evento] = await repos.insertarEventos(pool, [datos]);
    const kin = await publicarSiCorresponde([evento], req.body.publicar);
    res.status(201).json({ evento: (await repos.obtenerEvento(pool, evento.id)) || evento, kinesis: kin });
  }));

  r.put('/streaming/eventos/:id', requerirClave, asyncHandler(async (req, res) => {
    const id = idDe(req);
    const v = validarEvento(req.body, { parcial: true });
    if (!v.ok) throw new AppError(400, 'Datos del evento no válidos', v.errores);
    const actualizado = await repos.actualizarEvento(pool, id, v.valor);
    if (!actualizado) throw new AppError(404, 'Evento no encontrado');
    const kin = await publicarSiCorresponde([actualizado], req.body.publicar);
    res.json({ evento: (await repos.obtenerEvento(pool, id)) || actualizado, kinesis: kin });
  }));

  r.delete('/streaming/eventos/:id', requerirClave, asyncHandler(async (req, res) => {
    if (!(await repos.eliminarEvento(pool, idDe(req)))) throw new AppError(404, 'Evento no encontrado');
    res.json({ eliminado: true });
  }));

  r.delete('/streaming/eventos', requerirClave, asyncHandler(async (req, res) => {
    res.json({ eliminados: await repos.vaciarEventos(pool) });
  }));

  // Endpoint para que Lambda, un script o cualquier servicio envíe eventos a la aplicación
  r.post('/streaming/eventos/lote', requerirClave, asyncHandler(async (req, res) => {
    const lista = Array.isArray(req.body) ? req.body : req.body && req.body.eventos;
    if (!Array.isArray(lista) || lista.length === 0) throw new AppError(400, "Se espera un arreglo 'eventos' con al menos un evento");
    if (lista.length > 500) throw new AppError(413, 'El máximo es de 500 eventos por solicitud');
    const validos = [];
    const errores = [];
    lista.forEach((e, i) => {
      const v = validarEvento(e);
      if (v.ok) validos.push({ ...v.valor, origen: 'api' });
      else errores.push({ indice: i, errores: v.errores });
    });
    const guardados = validos.length ? await repos.insertarEventos(pool, validos) : [];
    const kin = guardados.length ? await publicarSiCorresponde(guardados, req.body && req.body.publicar) : { publicado: false };
    res.status(errores.length && !guardados.length ? 400 : 201).json({ recibidos: lista.length, guardados: guardados.length, rechazados: errores.length, errores: errores.slice(0, 20), kinesis: kin });
  }));

  r.get('/streaming/resumen', asyncHandler(async (req, res) => {
    res.json(await repos.resumenStreaming(pool));
  }));

  r.get('/streaming/stock-critico', asyncHandler(async (req, res) => {
    const q = await pool.query('SELECT id_tienda, id_producto, nombre_producto, stock, punto_reorden, estado FROM v_stock_critico ORDER BY stock, id_tienda, id_producto LIMIT $1', [limite(req.query.limite)]);
    res.json(q.rows);
  }));

  r.get('/streaming/estado', (req, res) => res.json(fuente.estado()));

  r.post('/streaming/fuente', requerirClave, asyncHandler(async (req, res) => {
    res.json(await fuente.configurar(req.body || {}));
  }));

  // Vuelve el stock al valor con que termina el histórico batch
  r.post('/streaming/reiniciar', requerirClave, asyncHandler(async (req, res) => {
    const eliminados = await repos.vaciarEventos(pool);
    await fuente.reiniciarStock();
    res.json({ eventosEliminados: eliminados, stockRestablecido: true });
  }));

  r.get('/streaming/kinesis', requerirClave, asyncHandler(async (req, res) => {
    res.json(await kinesis.estado({ stream: fuente.stream, region: fuente.region }));
  }));

  r.post('/streaming/exportar', requerirClave, asyncHandler(async (req, res) => {
    const { formato = 'procesado' } = req.body || {};
    res.status(201).json(await exportaciones.exportarEventos({ pool, almacen }, { formato }));
  }));

  r.get('/streaming/exportaciones', asyncHandler(async (req, res) => {
    res.json(await repos.ultimasExportaciones(pool, ['eventos'], 10));
  }));

  return r;
};
