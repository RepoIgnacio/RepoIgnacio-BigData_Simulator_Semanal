'use strict';
const express = require('express');
const { AppError } = require('./errors');
const { crearAuth } = require('./auth');
const rutasSistema = require('./routes/sistema');
const rutasBatch = require('./routes/batch');
const rutasStreaming = require('./routes/streaming');
const { crearFases } = require('./services/desbloqueo');

function crearApp({ pool, config, almacen, kinesis, fuente, log = console }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // detrás de nginx: la IP real llega en X-Forwarded-For
  app.use(express.json({ limit: '1mb' }));

  const requerirClave = crearAuth(config);
  const fases = crearFases({ pool, config });
  const deps = { pool, config, almacen, kinesis, fuente, requerirClave, fases };
  app.use('/api', rutasSistema(deps));
  app.use('/api', rutasBatch(deps));
  app.use('/api/streaming', fases.requerirStreaming); // streaming queda bloqueado hasta ingresar el código del docente
  app.use('/api', rutasStreaming(deps));

  app.use('/api', (req, res, next) => next(new AppError(404, 'Ruta no encontrada')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: err.message, detalle: err.detalle });
    }
    if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'El cuerpo de la solicitud no es JSON válido' });
    if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'La solicitud es demasiado grande' });
    if (err && err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'El archivo supera los 2 MB permitidos' });
    if (err && err.code === '23505') return res.status(409).json({ error: 'Ya existe un registro con ese valor único' });
    log.error('Error no controlado:', err);
    return res.status(500).json({ error: 'Error interno del servidor' });
  });

  return app;
}

module.exports = { crearApp };
