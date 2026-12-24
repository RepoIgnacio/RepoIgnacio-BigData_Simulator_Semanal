'use strict';

const RE_TIENDA = /^T\d{2}$/;
const RE_PRODUCTO = /^SKU-\d{5}$/;
const RE_CLIENTE = /^C\d{6}$/;
const MEDIOS_PAGO = ['Débito', 'Crédito', 'Efectivo', 'Transferencia'];
const TIPOS_EVENTO = ['venta_pos', 'movimiento_inventario'];
const TIPOS_MOVIMIENTO = ['venta', 'reposicion', 'merma', 'quiebre', 'ajuste'];

const vacio = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

function entero(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? v : NaN;
  if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) return Number(v.trim());
  return NaN;
}

function texto(v, { max = 60 } = {}) {
  const t = String(v).trim();
  return t.length >= 1 && t.length <= max ? t : null;
}

const pad = (n) => String(n).padStart(2, '0');
/** Fecha y hora como las entrega el sistema fuente: AAAA-MM-DD HH:MM:SS */
function formatoFuente(d) {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/**
 * Valida una línea de venta que agrega el estudiante a la base batch.
 * La existencia de la tienda y del producto se comprueba aparte, contra los maestros.
 */
function validarVentaAgregada(o) {
  const errores = [];
  const v = {};
  const e = o && typeof o === 'object' ? o : {};

  if (vacio(e.id_tienda) || !RE_TIENDA.test(String(e.id_tienda).trim())) errores.push('id_tienda debe tener el formato T01');
  else v.id_tienda = String(e.id_tienda).trim();
  if (vacio(e.id_producto) || !RE_PRODUCTO.test(String(e.id_producto).trim())) errores.push('id_producto debe tener el formato SKU-00001');
  else v.id_producto = String(e.id_producto).trim();

  const cant = vacio(e.cantidad) ? NaN : entero(e.cantidad);
  if (Number.isNaN(cant) || cant < 1 || cant > 1000) errores.push('cantidad debe ser un entero entre 1 y 1000');
  else v.cantidad = cant;

  if (!vacio(e.precio_unitario)) {
    const p = entero(e.precio_unitario);
    if (Number.isNaN(p) || p < 1 || p > 10000000) errores.push('precio_unitario debe ser un entero positivo');
    else v.precio_unitario = p;
  }
  const d = vacio(e.descuento_pct) ? 0 : entero(e.descuento_pct);
  if (Number.isNaN(d) || d < 0 || d > 100) errores.push('descuento_pct debe estar entre 0 y 100');
  else v.descuento_pct = d;

  if (!vacio(e.id_cliente)) {
    if (!RE_CLIENTE.test(String(e.id_cliente).trim())) errores.push('id_cliente debe tener el formato C000001');
    else v.id_cliente = String(e.id_cliente).trim();
  }
  const medio = vacio(e.medio_pago) ? 'Débito' : String(e.medio_pago).trim();
  if (!MEDIOS_PAGO.includes(medio)) errores.push(`medio_pago debe ser uno de: ${MEDIOS_PAGO.join(', ')}`);
  else v.medio_pago = medio;

  if (!vacio(e.fecha_hora)) {
    const f = new Date(String(e.fecha_hora).replace(' ', 'T') + (/[zZ]|[+-]\d{2}:?\d{2}$/.test(String(e.fecha_hora)) ? '' : 'Z'));
    if (Number.isNaN(f.getTime())) errores.push('fecha_hora no es una fecha válida');
    else v.fecha = f;
  } else {
    v.fecha = new Date();
  }
  return errores.length ? { ok: false, errores } : { ok: true, valor: v };
}

function validarResena(o) {
  const errores = [];
  const v = {};
  const e = o && typeof o === 'object' ? o : {};
  if (vacio(e.id_producto) || !RE_PRODUCTO.test(String(e.id_producto).trim())) errores.push('id_producto debe tener el formato SKU-00001');
  else v.id_producto = String(e.id_producto).trim();
  if (vacio(e.id_tienda) || !RE_TIENDA.test(String(e.id_tienda).trim())) errores.push('id_tienda debe tener el formato T01');
  else v.id_tienda = String(e.id_tienda).trim();
  const p = vacio(e.puntuacion) ? NaN : entero(e.puntuacion);
  if (Number.isNaN(p) || p < 1 || p > 5) errores.push('puntuacion debe ser un entero entre 1 y 5');
  else v.puntuacion = p;
  if (typeof e.texto !== 'string') errores.push('texto es obligatorio');
  else {
    const t = e.texto.replace(/\s+/g, ' ').trim();
    if (t.length < 1 || t.length > 1000) errores.push('texto debe tener entre 1 y 1000 caracteres');
    else v.texto = t;
  }
  return errores.length ? { ok: false, errores } : { ok: true, valor: v };
}

/**
 * Valida un evento de streaming (venta_pos o movimiento_inventario).
 * Solo exige los tipos de dato: un precio negativo, una cantidad cero o un producto inexistente se aceptan
 * a propósito, para que los estudiantes comprueben que su Lambda los rechaza.
 */
function validarEvento(entrada, { parcial = false } = {}) {
  const errores = [];
  const e = entrada && typeof entrada === 'object' ? entrada : {};
  const v = {};

  if (!parcial || e.tipo_evento !== undefined) {
    if (!TIPOS_EVENTO.includes(e.tipo_evento)) errores.push(`tipo_evento debe ser uno de: ${TIPOS_EVENTO.join(', ')}`);
    else v.tipo_evento = e.tipo_evento;
  }
  for (const campo of ['id_tienda', 'id_producto']) {
    if (e[campo] !== undefined || !parcial) {
      const t = vacio(e[campo]) ? null : texto(e[campo], { max: 20 });
      if (t === null) errores.push(`${campo} es obligatorio (hasta 20 caracteres)`);
      else v[campo] = t;
    }
  }
  for (const campo of ['cantidad', 'precio_unitario', 'descuento_pct', 'id_caja', 'stock_resultante']) {
    if (e[campo] !== undefined) {
      if (vacio(e[campo])) v[campo] = null;
      else {
        const n = entero(e[campo]);
        if (Number.isNaN(n) || Math.abs(n) > 2000000000) errores.push(`${campo} debe ser un número entero`);
        else v[campo] = n;
      }
    }
  }
  for (const campo of ['id_ticket', 'id_linea', 'id_cliente', 'medio_pago', 'canal', 'tipo_movimiento']) {
    if (e[campo] !== undefined) {
      if (vacio(e[campo])) v[campo] = null;
      else {
        const t = texto(e[campo], { max: 60 });
        if (t === null) errores.push(`${campo} es demasiado largo`);
        else v[campo] = t;
      }
    }
  }
  if (!parcial) {
    if (v.tipo_evento === 'venta_pos' && v.cantidad === undefined) errores.push('cantidad es obligatoria en una venta');
    if (v.tipo_evento === 'venta_pos' && v.precio_unitario === undefined) errores.push('precio_unitario es obligatorio en una venta');
    if (v.tipo_evento === 'movimiento_inventario' && v.stock_resultante === undefined) errores.push('stock_resultante es obligatorio en un movimiento');
  }
  const ts = e.evento_utc !== undefined ? e.evento_utc : e.ts_evento;
  if (ts !== undefined && !vacio(ts)) {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) errores.push('evento_utc debe ser una fecha ISO válida');
    else v.evento_utc = d.toISOString();
  } else if (!parcial) {
    v.evento_utc = new Date().toISOString();
  }
  return errores.length ? { ok: false, errores } : { ok: true, valor: v };
}

module.exports = {
  RE_TIENDA, RE_PRODUCTO, RE_CLIENTE, MEDIOS_PAGO, TIPOS_EVENTO, TIPOS_MOVIMIENTO,
  validarVentaAgregada, validarResena, validarEvento, formatoFuente, entero,
};
