'use strict';

/** Escapa un valor para CSV (RFC 4180): entrecomilla si hay coma, comilla o salto de línea. */
function celda(valor) {
  if (valor === null || valor === undefined) return '';
  const s = String(valor);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Genera el texto CSV con encabezado. columnas: [{ encabezado, valor: (fila) => any }] */
function generarCsv(filas, columnas) {
  const lineas = [columnas.map((c) => celda(c.encabezado)).join(',')];
  for (const fila of filas) lineas.push(columnas.map((c) => celda(c.valor(fila))).join(','));
  return lineas.join('\n') + '\n';
}

module.exports = { celda, generarCsv };
