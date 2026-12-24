'use strict';
const express = require('express');
const { AppError, asyncHandler } = require('../errors');
const { validarVentaAgregada, validarResena } = require('../validators');
const repos = require('../services/repos');
const exportaciones = require('../services/exportaciones');
const controles = require('../services/controles');

function limite(valor) {
  const n = parseInt(valor, 10);
  return Number.isFinite(n) ? Math.min(100, Math.max(1, n)) : 10;
}

module.exports = function rutasBatch({ pool, config, almacen, requerirClave }) {
  const r = express.Router();

  r.get('/batch/resumen', asyncHandler(async (req, res) => {
    const [conteos, ultimas] = await Promise.all([repos.resumenBatch(pool), repos.ultimasExportaciones(pool, ['ventas', 'inventario', 'resenas', ...Object.keys(exportaciones.MAESTROS)], 1)]);
    res.json({ ...conteos, ultimaExportacion: ultimas[0] || null });
  }));

  // Listas para los formularios: tiendas y productos válidos
  r.get('/batch/catalogo', asyncHandler(async (req, res) => {
    const [t, p] = await Promise.all([
      pool.query('SELECT id_tienda AS id, nombre_tienda AS nombre, canal FROM tiendas ORDER BY id_tienda'),
      pool.query('SELECT id_producto AS id, nombre_producto AS nombre, precio_lista AS precio FROM productos ORDER BY id_producto'),
    ]);
    res.json({ tiendas: t.rows, productos: p.rows });
  }));

  // Valores de control del entorno: lo que el estudiante debe obtener al seguir las guías con los datos de su periodo
  r.get('/batch/controles', asyncHandler(async (req, res) => {
    res.json(await controles.obtener({ pool, config }));
  }));
  r.get('/batch/archivos', asyncHandler(async (req, res) => {
    res.json(await repos.archivos(pool));
  }));

  // Últimos registros de cualquier tabla del lote: ventas, inventario, resenas y los maestros
  r.get('/batch/ultimos', asyncHandler(async (req, res) => {
    const out = await repos.ultimos(pool, String(req.query.dataset || 'ventas'), limite(req.query.limite));
    if (!out) throw new AppError(400, `dataset debe ser uno de: ${Object.keys(repos.TABLAS).join(', ')}`);
    res.json(out);
  }));

  // Agregar una línea de venta a la base fuente. Se exporta en ventas_agregadas.csv
  r.post('/batch/ventas', requerirClave, asyncHandler(async (req, res) => {
    const v = validarVentaAgregada(req.body);
    if (!v.ok) throw new AppError(400, 'Datos de la venta no válidos', v.errores);
    const { id_tienda: tienda, id_producto: producto } = v.valor;
    if (!(await repos.existe(pool, 'tiendas', 'id_tienda', tienda))) throw new AppError(400, `La tienda ${tienda} no existe en los maestros`);
    const precioLista = await repos.precioLista(pool, producto);
    if (precioLista === null) throw new AppError(400, `El producto ${producto} no existe en los maestros`);
    const fila = await repos.agregarVenta(pool, v.valor, v.valor.precio_unitario || precioLista);
    res.status(201).json(fila);
  }));

  r.post('/batch/resenas', requerirClave, asyncHandler(async (req, res) => {
    const v = validarResena(req.body);
    if (!v.ok) throw new AppError(400, 'Datos de la reseña no válidos', v.errores);
    if (!(await repos.existe(pool, 'tiendas', 'id_tienda', v.valor.id_tienda))) throw new AppError(400, `La tienda ${v.valor.id_tienda} no existe en los maestros`);
    if (!(await repos.existe(pool, 'productos', 'id_producto', v.valor.id_producto))) throw new AppError(400, `El producto ${v.valor.id_producto} no existe en los maestros`);
    res.status(201).json(await repos.agregarResena(pool, v.valor));
  }));

  // Vuelve al lote original: borra lo agregado por los estudiantes (y sus archivos en S3, si se pueden eliminar)
  r.delete('/batch/agregados', requerirClave, asyncHandler(async (req, res) => {
    const out = await repos.eliminarAgregados(pool);
    await almacen.eliminar(`export_batch/ventas/${repos.ARCHIVO_VENTAS_AGREGADAS}`);
    await almacen.eliminar(`export_batch/resenas/${repos.ARCHIVO_RESENAS_AGREGADAS}`);
    res.json(out);
  }));

  r.post('/batch/exportar', requerirClave, asyncHandler(async (req, res) => {
    const { dataset = 'todo', formato = 'csv' } = req.body || {};
    res.status(201).json(await exportaciones.exportarBatch({ pool, almacen }, { dataset, formato }));
  }));

  r.get('/batch/exportaciones', asyncHandler(async (req, res) => {
    res.json(await repos.ultimasExportaciones(pool, ['ventas', 'inventario', 'resenas', ...Object.keys(exportaciones.MAESTROS)], 15));
  }));

  return r;
};
