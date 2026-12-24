'use strict';
/**
 * Valores de control del entorno.
 *
 * Las cifras que dependen de los datos (filas limpias, productos más vendidos, quiebres, etc.) las calcula el generador
 * al crear los datos y quedan en controles.json. Los tamaños de los archivos se miden aquí, sobre el contenido que
 * realmente se exporta (marzo sale cortado y abril con ';', por ejemplo), así que coinciden con lo que ve el estudiante.
 */
const fs = require('fs');
const path = require('path');
const { AppError } = require('../errors');
const exportaciones = require('./exportaciones');

let cache = null;

function contarSaltos(buf) {
  let n = 0;
  for (let i = 0; i < buf.length; i++) if (buf[i] === 10) n++;
  return n;
}

function leerBase(config) {
  const ruta = path.join(config.datosDir, 'controles.json');
  if (!fs.existsSync(ruta)) throw new AppError(404, 'Este entorno no tiene valores de control.');
  const base = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  // Entornos creados antes del cambio de nombre guardan el periodo como 'anio'.
  if (base.periodo === undefined && base.anio !== undefined) {
    base.periodo = base.anio;
    delete base.anio;
  }
  return base;
}

/** Periodo de los datos (el del histórico batch), o null si no se pudo leer. */
function periodoDatos(config) {
  try {
    return leerBase(config).periodo;
  } catch (_) {
    return null;
  }
}

async function obtener({ pool, config }) {
  if (cache && cache.dir === config.datosDir) return cache.valor;
  const base = leerBase(config);
  const lista = await pool.query(
    'SELECT archivo, dataset, formato FROM fuente_archivos WHERE agregado = false ORDER BY dataset, archivo');
  const archivos = {};
  for (const f of lista.rows) {
    const x = await exportaciones.exportarArchivoFuente({ pool, almacen: null }, f);
    archivos[f.archivo] = { bytes: x.cuerpo.length, lineas: contarSaltos(x.cuerpo) };
  }
  const valor = { ...base, archivos };
  cache = { dir: config.datosDir, valor };
  return valor;
}

function reiniciarCache() {
  cache = null;
}

module.exports = { obtener, periodoDatos, reiniciarCache };
