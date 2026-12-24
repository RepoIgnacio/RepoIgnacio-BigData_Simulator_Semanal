'use strict';
const express = require('express');
const { asyncHandler } = require('../errors');
const { CARPETAS_RAIZ } = require('../services/exportaciones');
const controles = require('../services/controles');

module.exports = function rutasSistema({ pool, config, almacen, requerirClave, fases }) {
  const r = express.Router();

  r.get('/health', asyncHandler(async (req, res) => {
    await pool.query('SELECT 1');
    res.json({ ok: true, version: config.version });
  }));

  r.get('/sistema/info', (req, res) => {
    res.json({
      version: config.version,
      bucket: config.aws.bucket,
      region: config.aws.region,
      carpetasS3: CARPETAS_RAIZ.filter((p) => p.split('/').length === 2),
      kinesisPorDefecto: config.kinesisStreamDefault,
      claveConfigurada: !!config.apiKey,
      plataforma: config.plataforma,
      periodoDatos: controles.periodoDatos(config),
    });
  });

  // Qué actividades están habilitadas. Batch siempre; streaming con el código del docente.
  r.get('/sistema/fases', asyncHandler(async (req, res) => {
    res.json({ batch: { habilitado: true }, streaming: await fases.estado() });
  }));
  // Desbloquea streaming con el código firmado que entrega el docente (no se vuelve a bloquear)
  r.post('/sistema/desbloquear', requerirClave, asyncHandler(async (req, res) => {
    res.json({ streaming: await fases.desbloquear(req.body && req.body.codigo) });
  }));
  // Comprueba la clave sin hacer ningún cambio
  r.get('/sistema/clave', requerirClave, (req, res) => res.json({ ok: true }));

  r.get('/sistema/s3', requerirClave, asyncHandler(async (req, res) => {
    res.json(await almacen.comprobar());
  }));

  // Datos de conexión para el Superset que los estudiantes despliegan después
  r.get('/sistema/superset', requerirClave, (req, res) => {
    res.json({
      host: 'db',
      puerto: 5432,
      baseDeDatos: config.db.database,
      usuario: config.supersetRo.user,
      clave: config.supersetRo.password,
      red: config.supersetRo.network,
      cadenaSqlAlchemy: `postgresql+psycopg2://${config.supersetRo.user}:${encodeURIComponent(config.supersetRo.password)}@db:5432/${config.db.database}`,
      vistas: [
        'v_stock_ultimo', 'v_stock_critico', 'v_ventas_depuradas', 'v_ventas_por_minuto', 'v_ventas_por_producto',
      ],
      tablas: ['ventas_fuente', 'inventario_fuente', 'resenas', 'productos', 'tiendas', 'proveedores', 'clientes', 'parametros_stock', 'stock_actual', 'eventos_streaming'],
    });
  });

  return r;
};
