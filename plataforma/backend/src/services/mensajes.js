'use strict';
/**
 * Forma de los eventos de streaming en cada etapa del recorrido:
 *   evento de la base  ->  mensaje "raw" (lo que se envía a Kinesis)  ->  línea "procesada" (la salida de la Lambda)
 * La función procesarMensaje replica las reglas de lambda_function.py, la que reciben los estudiantes.
 */

const RE_TIENDA = /^T\d{2}$/;
const RE_PRODUCTO = /^SKU-\d{5}$/;
const MOVIMIENTOS = ['venta', 'reposicion', 'merma', 'quiebre', 'ajuste'];

const isoZ = (v) => new Date(v).toISOString();

/** Evento de la base a mensaje raw. */
function aMensaje(e) {
  const m = { tipo_evento: e.tipo_evento };
  if (e.tipo_evento === 'venta_pos') {
    Object.assign(m, {
      id_ticket: e.id_ticket ?? null, id_linea: e.id_linea ?? null, id_tienda: e.id_tienda, id_caja: e.id_caja ?? null,
      id_producto: e.id_producto, cantidad: e.cantidad ?? null, precio_unitario: e.precio_unitario ?? null,
      descuento_pct: e.descuento_pct ?? null, id_cliente: e.id_cliente ?? null, medio_pago: e.medio_pago ?? null,
      canal: e.canal ?? null,
    });
  } else {
    Object.assign(m, {
      id_tienda: e.id_tienda, id_producto: e.id_producto, tipo_movimiento: e.tipo_movimiento ?? null,
      cantidad: e.cantidad ?? null, stock_resultante: e.stock_resultante ?? null,
    });
  }
  m.ts_evento = isoZ(e.evento_utc);
  m.ingesta_utc = e.ingesta_utc ? isoZ(e.ingesta_utc) : isoZ(Date.now());
  return m;
}

function entero(v) {
  if (typeof v === 'number' && Number.isInteger(v)) return v;
  if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) return Number(v.trim());
  throw new Error('no es un entero');
}

const pad = (n) => String(n).padStart(2, '0');

/** Isoformat de Python: sin fracción si los microsegundos son 0 y con 6 dígitos si no. */
function isoPython(d) {
  const base = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  const ms = d.getUTCMilliseconds();
  return `${base}${ms ? `.${String(ms).padStart(3, '0')}000` : ''}+00:00`;
}

/**
 * Aplica las reglas de la Lambda. Devuelve el objeto procesado o lanza un Error si el registro se rechaza.
 */
function procesarMensaje(m) {
  if (!m || typeof m !== 'object') throw new Error('mensaje inválido');
  const tipo = m.tipo_evento;
  if (tipo !== 'venta_pos' && tipo !== 'movimiento_inventario') throw new Error('tipo_evento no permitido');
  if (typeof m.id_tienda !== 'string' || !RE_TIENDA.test(m.id_tienda)) throw new Error('id_tienda inválido');
  if (typeof m.id_producto !== 'string' || !RE_PRODUCTO.test(m.id_producto)) throw new Error('id_producto inválido');
  const fecha = new Date(m.ts_evento);
  if (typeof m.ts_evento !== 'string' || Number.isNaN(fecha.getTime()) || !/(Z|[+-]\d{2}:?\d{2})$/.test(m.ts_evento)) {
    throw new Error('fecha inválida o sin zona horaria');
  }
  const f = `${fecha.getUTCFullYear()}-${pad(fecha.getUTCMonth() + 1)}-${pad(fecha.getUTCDate())}`;
  const h = `${pad(fecha.getUTCHours())}:${pad(fecha.getUTCMinutes())}:${pad(fecha.getUTCSeconds())}`;
  const salida = {
    tipo_evento: tipo, id_tienda: m.id_tienda, id_producto: m.id_producto,
    id_ticket: null, id_linea: null, id_caja: null, cantidad: null, precio_unitario: null, descuento_pct: null,
    monto: null, id_cliente: null, medio_pago: null, canal: null, tipo_movimiento: null, stock_resultante: null,
    fecha_utc: f, hora_utc: h, minuto_utc: `${f} ${h.slice(0, 5)}`, evento_utc: isoPython(fecha),
    ingesta_utc: m.ingesta_utc ?? null,
  };
  if (tipo === 'venta_pos') {
    if (typeof m.id_linea !== 'string' || !m.id_linea.trim()) throw new Error('falta id_linea');
    const cantidad = entero(m.cantidad);
    const precio = entero(m.precio_unitario);
    const desc = m.descuento_pct === null || m.descuento_pct === undefined ? 0 : entero(m.descuento_pct);
    if (cantidad <= 0) throw new Error('cantidad inválida');
    if (precio <= 0) throw new Error('precio inválido');
    if (desc < 0 || desc > 100) throw new Error('descuento inválido');
    Object.assign(salida, {
      id_ticket: m.id_ticket ?? null, id_linea: m.id_linea, id_caja: m.id_caja ?? null, cantidad, precio_unitario: precio,
      descuento_pct: desc, monto: Math.floor((cantidad * precio * (100 - desc) + 50) / 100),
      id_cliente: m.id_cliente ?? null, medio_pago: m.medio_pago ?? null, canal: m.canal ?? null,
    });
  } else {
    if (!MOVIMIENTOS.includes(m.tipo_movimiento)) throw new Error('tipo_movimiento inválido');
    const cantidad = entero(m.cantidad);
    const stock = entero(m.stock_resultante);
    if (cantidad < 0) throw new Error('cantidad inválida');
    if (stock < 0) throw new Error('stock negativo');
    Object.assign(salida, { tipo_movimiento: m.tipo_movimiento, cantidad, stock_resultante: stock });
  }
  return salida;
}

module.exports = { aMensaje, procesarMensaje, isoPython, MOVIMIENTOS };
