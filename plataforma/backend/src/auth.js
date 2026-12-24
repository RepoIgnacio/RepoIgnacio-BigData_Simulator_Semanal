'use strict';
const crypto = require('crypto');
const { AppError } = require('./errors');

/**
 * Exige la clave de acceso (cabecera x-api-key) en las operaciones que escriben.
 * Limita los intentos fallidos por IP para dificultar la adivinanza de la clave.
 */
function crearAuth(config, { maxFallos = 10, ventanaMs = 60000 } = {}) {
  const fallos = new Map();

  function iguales(a, b) {
    const ba = Buffer.from(String(a));
    const bb = Buffer.from(String(b));
    return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
  }

  return function requerirClave(req, res, next) {
    if (!config.apiKey) return next(new AppError(503, 'El servidor no tiene una clave de acceso configurada (API_KEY).'));
    const ip = req.ip || 'desconocida';
    const ahora = Date.now();
    const reg = fallos.get(ip);
    if (reg && reg.hasta > ahora && reg.n >= maxFallos) {
      return next(new AppError(429, 'Demasiados intentos con clave incorrecta. Espere un minuto.'));
    }
    const dada = req.get('x-api-key');
    if (dada && iguales(dada, config.apiKey)) {
      fallos.delete(ip);
      return next();
    }
    const n = reg && reg.hasta > ahora ? reg.n + 1 : 1;
    fallos.set(ip, { n, hasta: reg && reg.hasta > ahora ? reg.hasta : ahora + ventanaMs });
    return next(new AppError(401, 'Clave de acceso ausente o incorrecta.'));
  };
}

module.exports = { crearAuth };
