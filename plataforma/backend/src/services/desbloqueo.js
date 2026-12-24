'use strict';
/**
 * Desbloqueo de la actividad de streaming con un código firmado por el docente.
 *
 * Formato del código:  BIY1.<carga en base64url>.<firma Ed25519 en base64url>
 * La carga es un JSON: { plataforma, fase } y, opcionalmente, { seccion, expira } (AAAA-MM-DD).
 * La aplicación solo contiene las claves públicas de los docentes (carpeta claves_publicas): verifica la firma,
 * pero no puede fabricar códigos. Cada docente guarda su clave privada en su equipo.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { AppError } = require('../errors');
const repos = require('./repos');

const CLAVE_FASE = 'fase_streaming';
const PREFIJO = 'BIY1';
const MENSAJE_BLOQUEADO = 'La actividad de streaming está bloqueada. Tu docente entregará el código cuando llegues a la experiencia 3.';

/** Claves públicas de los docentes: una por archivo .pem en config.clavesPublicasDir (o una lista en config.clavesPublicasPem). */
function clavesPublicas(config) {
  let pems = config.clavesPublicasPem;
  if (!Array.isArray(pems)) {
    pems = [];
    try {
      for (const f of fs.readdirSync(config.clavesPublicasDir)) {
        if (f.endsWith('.pem')) pems.push(fs.readFileSync(path.join(config.clavesPublicasDir, f), 'utf8'));
      }
    } catch (_) { /* carpeta inexistente: no hay claves registradas */ }
  }
  const claves = [];
  for (const pem of pems) {
    try { claves.push(crypto.createPublicKey(pem)); } catch (_) { /* archivo que no es una clave pública */ }
  }
  return claves;
}

/** Valida el código y devuelve su carga. Lanza AppError si no es válido. */
function verificarCodigo(codigo, config, ahora = new Date()) {
  const partes = String(codigo || '').trim().split('.');
  if (partes.length !== 3 || partes[0] !== PREFIJO) throw new AppError(400, 'El código no tiene el formato esperado.');
  const claves = clavesPublicas(config);
  if (!claves.length) throw new AppError(503, 'La plataforma no tiene claves de docentes registradas. Avisa a tu docente.');
  const datos = Buffer.from(`${partes[0]}.${partes[1]}`);
  const firma = Buffer.from(partes[2], 'base64url');
  const firmaOk = claves.some((k) => {
    try { return crypto.verify(null, datos, k, firma); } catch (_) { return false; }
  });
  if (!firmaOk) throw new AppError(403, 'El código no es válido.');
  let carga;
  try {
    carga = JSON.parse(Buffer.from(partes[1], 'base64url').toString('utf8'));
  } catch (_) {
    throw new AppError(400, 'El código no tiene el formato esperado.');
  }
  if (carga.plataforma !== config.plataforma) throw new AppError(403, 'El código no corresponde a esta plataforma.');
  if (carga.fase !== 'streaming') throw new AppError(403, 'El código no habilita la actividad de streaming.');
  if (carga.expira !== undefined) { // la caducidad es opcional
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(carga.expira))) throw new AppError(400, 'El código no tiene el formato esperado.');
    if (ahora.toISOString().slice(0, 10) > carga.expira) throw new AppError(403, 'El código caducó. Pide uno nuevo a tu docente.');
  }
  return carga;
}

function crearFases({ pool, config }) {
  let habilitado = false; // una vez desbloqueado no vuelve a bloquearse

  async function estado() {
    if (habilitado) return { habilitado: true };
    const guardado = await repos.leerConfig(pool, CLAVE_FASE, null);
    if (guardado) {
      habilitado = true;
      return { habilitado: true, desde: guardado.desde, seccion: guardado.seccion };
    }
    return { habilitado: false };
  }

  async function desbloquear(codigo) {
    const actual = await estado();
    if (actual.habilitado) return actual;
    const carga = verificarCodigo(codigo, config);
    const registro = { desde: new Date().toISOString(), seccion: carga.seccion || null, expira: carga.expira || null };
    await repos.guardarConfig(pool, CLAVE_FASE, registro);
    habilitado = true;
    return { habilitado: true, desde: registro.desde, seccion: registro.seccion };
  }

  /** Middleware: deja pasar solo si streaming está desbloqueado. */
  function requerirStreaming(req, res, next) {
    if (habilitado) return next();
    return estado().then((e) => (e.habilitado ? next() : next(new AppError(423, MENSAJE_BLOQUEADO)))).catch(next);
  }

  return { estado, desbloquear, requerirStreaming };
}

module.exports = { crearFases, verificarCodigo, PREFIJO, CLAVE_FASE };
