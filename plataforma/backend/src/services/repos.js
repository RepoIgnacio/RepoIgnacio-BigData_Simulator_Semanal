'use strict';
const { formatoFuente } = require('../validators');

const iso = (d) => (d instanceof Date ? d.toISOString() : d ? new Date(d).toISOString() : null);
const num = (x) => Number(x);

// Columnas de cada tabla que el estudiante puede ver en «Últimos 10 registros»
const TABLAS = {
  ventas: { tabla: 'ventas_fuente', orden: 'id DESC', columnas: ['id', 'archivo', 'id_ticket', 'id_linea', 'fecha_hora', 'id_tienda', 'id_caja', 'id_producto', 'cantidad', 'precio_unitario', 'descuento_pct', 'id_cliente', 'medio_pago', 'canal'] },
  inventario: { tabla: 'inventario_fuente', orden: 'id DESC', columnas: ['id', 'archivo', 'fecha', 'id_tienda', 'id_producto', 'stock_cierre', 'unidades_repuestas', 'unidades_merma'] },
  resenas: { tabla: 'resenas', orden: 'id DESC', columnas: ['id', 'archivo', 'id_resena', 'fecha', 'id_producto', 'id_tienda', 'canal', 'puntuacion', 'texto'] },
  productos: { tabla: 'productos', orden: 'id_producto DESC', columnas: ['id_producto', 'nombre_producto', 'categoria', 'marca', 'presentacion', 'perecible', 'precio_lista', 'costo_unitario', 'id_proveedor'] },
  tiendas: { tabla: 'tiendas', orden: 'id_tienda DESC', columnas: ['id_tienda', 'nombre_tienda', 'formato', 'comuna', 'region', 'fecha_apertura', 'metros_cuadrados', 'canal'] },
  proveedores: { tabla: 'proveedores', orden: 'id_proveedor DESC', columnas: ['id_proveedor', 'nombre_proveedor', 'pais', 'plazo_entrega_dias'] },
  parametros_stock: { tabla: 'parametros_stock', orden: 'id_tienda DESC, id_producto DESC', columnas: ['id_tienda', 'id_producto', 'demanda_diaria_estimada', 'punto_reorden', 'stock_objetivo', 'plazo_entrega_dias'] },
  clientes: { tabla: 'clientes', orden: 'id_cliente DESC', columnas: ['id_cliente', 'rut', 'nombre', 'apellido', 'email', 'telefono', 'comuna', 'fecha_registro', 'segmento_fidelizacion'] },
};

async function ultimos(db, dataset, limite) {
  const t = TABLAS[dataset];
  if (!t) return null;
  const r = await db.query(`SELECT ${t.columnas.join(', ')} FROM ${t.tabla} ORDER BY ${t.orden} LIMIT $1`, [limite]);
  const filas = r.rows.map((f) => {
    const o = {};
    for (const c of t.columnas) {
      const v = f[c];
      o[c] = v instanceof Date ? v.toISOString().slice(0, 10) : v;
    }
    return o;
  });
  return { dataset, columnas: t.columnas, filas };
}

async function resumenBatch(db) {
  const c = await db.query(
    `SELECT
       (SELECT count(*) FROM ventas_fuente)     AS ventas,
       (SELECT count(*) FROM ventas_fuente v JOIN fuente_archivos a ON a.archivo = v.archivo WHERE a.agregado) AS ventas_agregadas,
       (SELECT count(*) FROM inventario_fuente) AS inventario,
       (SELECT count(*) FROM resenas)           AS resenas,
       (SELECT count(*) FROM resenas r JOIN fuente_archivos a ON a.archivo = r.archivo WHERE a.agregado) AS resenas_agregadas,
       (SELECT count(*) FROM productos)         AS productos,
       (SELECT count(*) FROM tiendas)           AS tiendas,
       (SELECT count(*) FROM proveedores)       AS proveedores,
       (SELECT count(*) FROM clientes)          AS clientes,
       (SELECT count(*) FROM parametros_stock)  AS parametros_stock`
  );
  const f = c.rows[0];
  return Object.fromEntries(Object.entries(f).map(([k, v]) => [k, num(v)]));
}

async function archivos(db) {
  const r = await db.query(
    `SELECT a.archivo, a.dataset, a.formato, a.agregado,
            CASE a.dataset
              WHEN 'ventas' THEN (SELECT count(*) FROM ventas_fuente x WHERE x.archivo = a.archivo)
              WHEN 'inventario' THEN (SELECT count(*) FROM inventario_fuente x WHERE x.archivo = a.archivo)
              ELSE (SELECT count(*) FROM resenas x WHERE x.archivo = a.archivo) END AS filas
     FROM fuente_archivos a ORDER BY a.dataset, a.archivo`
  );
  return r.rows.map((x) => ({ ...x, filas: num(x.filas) }));
}

async function existe(db, tabla, columna, valor) {
  const r = await db.query(`SELECT 1 FROM ${tabla} WHERE ${columna} = $1`, [valor]);
  return r.rowCount > 0;
}

async function precioLista(db, idProducto) {
  const r = await db.query('SELECT precio_lista FROM productos WHERE id_producto = $1', [idProducto]);
  return r.rows[0] ? num(r.rows[0].precio_lista) : null;
}

async function asegurarArchivoAgregado(db, archivo, dataset) {
  await db.query(
    `INSERT INTO fuente_archivos (archivo, dataset, formato, agregado) VALUES ($1, $2, 'estandar', TRUE)
     ON CONFLICT (archivo) DO NOTHING`,
    [archivo, dataset]
  );
}

const ARCHIVO_VENTAS_AGREGADAS = 'ventas_agregadas.csv';
const ARCHIVO_RESENAS_AGREGADAS = 'resenas_agregadas.jsonl';

async function agregarVenta(db, v, precio) {
  await asegurarArchivoAgregado(db, ARCHIVO_VENTAS_AGREGADAS, 'ventas');
  const f = v.fecha;
  const dia = `${f.getUTCFullYear()}${String(f.getUTCMonth() + 1).padStart(2, '0')}${String(f.getUTCDate()).padStart(2, '0')}`;
  const sec = await db.query("SELECT nextval(pg_get_serial_sequence('ventas_fuente', 'id')) AS n");
  const ticket = `${v.id_tienda}-${dia}-A${String(sec.rows[0].n).padStart(6, '0')}`;
  const r = await db.query(
    `INSERT INTO ventas_fuente (id, archivo, id_ticket, id_linea, fecha_hora, id_tienda, id_caja, id_producto,
                               cantidad, precio_unitario, descuento_pct, id_cliente, medio_pago, canal)
     VALUES ($1, $2, $3, $4, $5, $6, NULL, $7, $8, $9, $10, $11, $12, 'TIENDA') RETURNING *`,
    [sec.rows[0].n, ARCHIVO_VENTAS_AGREGADAS, ticket, `${ticket}-01`, formatoFuente(f), v.id_tienda, v.id_producto,
      String(v.cantidad), String(precio), String(v.descuento_pct), v.id_cliente || null, v.medio_pago]
  );
  return r.rows[0];
}

async function agregarResena(db, v) {
  await asegurarArchivoAgregado(db, ARCHIVO_RESENAS_AGREGADAS, 'resenas');
  const hoy = new Date().toISOString().slice(0, 10);
  const r = await db.query(
    `INSERT INTO resenas (archivo, id_resena, fecha, id_producto, id_tienda, canal, puntuacion, texto)
     VALUES ($1, 'RA' || lpad(nextval(pg_get_serial_sequence('resenas', 'id'))::text, 6, '0'), $2, $3, $4,
             CASE WHEN (SELECT canal FROM tiendas WHERE id_tienda = $4) = 'WEB' THEN 'WEB' ELSE 'TIENDA' END, $5, $6)
     RETURNING *`,
    [ARCHIVO_RESENAS_AGREGADAS, hoy, v.id_producto, v.id_tienda, v.puntuacion, v.texto]
  );
  return r.rows[0];
}

async function eliminarAgregados(db) {
  const a = await db.query(`SELECT archivo, dataset FROM fuente_archivos WHERE agregado`);
  const cuenta = { ventas: 0, resenas: 0 };
  for (const f of a.rows) {
    const t = f.dataset === 'ventas' ? 'ventas_fuente' : 'resenas';
    const n = await db.query(`SELECT count(*) AS n FROM ${t} WHERE archivo = $1`, [f.archivo]);
    cuenta[f.dataset] += num(n.rows[0].n);
  }
  await db.query('DELETE FROM fuente_archivos WHERE agregado');
  return { ventasEliminadas: cuenta.ventas, resenasEliminadas: cuenta.resenas };
}

// ---------------------------------------------------------------------------- eventos
function aEvento(f) {
  const n = (x) => (x === null || x === undefined ? null : Number(x));
  return {
    id: Number(f.id),
    tipo_evento: f.tipo_evento,
    id_ticket: f.id_ticket, id_linea: f.id_linea, id_tienda: f.id_tienda, id_caja: n(f.id_caja),
    id_producto: f.id_producto, cantidad: n(f.cantidad), precio_unitario: n(f.precio_unitario),
    descuento_pct: n(f.descuento_pct), id_cliente: f.id_cliente, medio_pago: f.medio_pago, canal: f.canal,
    tipo_movimiento: f.tipo_movimiento, stock_resultante: n(f.stock_resultante),
    evento_utc: iso(f.evento_utc), ingesta_utc: iso(f.ingesta_utc),
    origen: f.origen, publicado: !!f.publicado, creado_en: iso(f.creado_en), actualizado_en: iso(f.actualizado_en),
  };
}

const CAMPOS_EVENTO = ['tipo_evento', 'id_ticket', 'id_linea', 'id_tienda', 'id_caja', 'id_producto', 'cantidad',
  'precio_unitario', 'descuento_pct', 'id_cliente', 'medio_pago', 'canal', 'tipo_movimiento', 'stock_resultante',
  'evento_utc', 'ingesta_utc', 'origen'];

async function insertarEventos(db, eventos, origenPorDefecto = 'manual') {
  const salida = [];
  for (let i = 0; i < eventos.length; i += 300) {
    const lote = eventos.slice(i, i + 300);
    const params = [];
    const filas = lote.map((e, k) => {
      const base = k * CAMPOS_EVENTO.length;
      for (const c of CAMPOS_EVENTO) {
        let v = e[c];
        if (c === 'ingesta_utc' && !v) v = new Date().toISOString();
        if (c === 'origen' && !v) v = origenPorDefecto;
        params.push(v === undefined ? null : v);
      }
      return `(${CAMPOS_EVENTO.map((_, j) => `$${base + j + 1}`).join(',')})`;
    });
    const r = await db.query(`INSERT INTO eventos_streaming (${CAMPOS_EVENTO.join(',')}) VALUES ${filas.join(',')} RETURNING *`, params);
    salida.push(...r.rows.map(aEvento));
  }
  return salida;
}

async function ultimosEventos(db, limite) {
  const r = await db.query('SELECT * FROM eventos_streaming ORDER BY id DESC LIMIT $1', [limite]);
  return r.rows.map(aEvento);
}

async function obtenerEvento(db, id) {
  const r = await db.query('SELECT * FROM eventos_streaming WHERE id = $1', [id]);
  return r.rows[0] ? aEvento(r.rows[0]) : null;
}

async function actualizarEvento(db, id, cambios) {
  const sets = [];
  const params = [];
  for (const c of CAMPOS_EVENTO) {
    if (c !== 'ingesta_utc' && c !== 'origen' && cambios[c] !== undefined) {
      params.push(cambios[c]);
      sets.push(`${c} = $${params.length}`);
    }
  }
  if (!sets.length) return obtenerEvento(db, id);
  params.push(id);
  const r = await db.query(
    `UPDATE eventos_streaming SET ${sets.join(', ')}, actualizado_en = now(), publicado = FALSE
     WHERE id = $${params.length} RETURNING *`,
    params
  );
  return r.rows[0] ? aEvento(r.rows[0]) : null;
}

async function eliminarEvento(db, id) {
  const r = await db.query('DELETE FROM eventos_streaming WHERE id = $1', [id]);
  return r.rowCount > 0;
}

async function vaciarEventos(db) {
  const r = await db.query('DELETE FROM eventos_streaming');
  return r.rowCount;
}

/** Eventos con id mayor a `despues`, en orden. Es lo que lee el productor de CloudShell. */
async function feed(db, despues, limite) {
  const r = await db.query('SELECT * FROM eventos_streaming WHERE id > $1 ORDER BY id ASC LIMIT $2', [despues, limite]);
  return r.rows.map(aEvento);
}

async function ultimoIdEvento(db) {
  const r = await db.query('SELECT COALESCE(max(id), 0) AS id FROM eventos_streaming');
  return num(r.rows[0].id);
}

async function marcarPublicados(db, ids) {
  if (!ids.length) return;
  await db.query('UPDATE eventos_streaming SET publicado = TRUE WHERE id = ANY($1::bigint[])', [ids]);
}

async function resumenStreaming(db) {
  const t = await db.query(
    `SELECT count(*) AS total,
            count(*) FILTER (WHERE tipo_evento = 'venta_pos') AS ventas,
            count(*) FILTER (WHERE tipo_evento = 'movimiento_inventario') AS movimientos,
            count(*) FILTER (WHERE publicado) AS publicados,
            max(evento_utc) AS ultimo_evento
     FROM eventos_streaming`
  );
  const c = await db.query('SELECT count(*) AS n FROM v_stock_critico');
  const q = await db.query("SELECT count(*) AS n FROM v_stock_critico WHERE estado = 'Quiebre'");
  const e = await db.query(
    `SELECT DISTINCT ON (formato) formato, filas, s3_uri, creado_en
     FROM exportaciones WHERE dataset = 'eventos' ORDER BY formato, id DESC`
  );
  const x = t.rows[0];
  return {
    total: num(x.total), ventas: num(x.ventas), movimientos: num(x.movimientos), publicados: num(x.publicados),
    ultimoEvento: iso(x.ultimo_evento), stockCritico: num(c.rows[0].n), enQuiebre: num(q.rows[0].n),
    ultimasExportaciones: e.rows.map((y) => ({ ...y, filas: num(y.filas), creado_en: iso(y.creado_en) })),
  };
}

/** Conserva solo los últimos `maximo` eventos para no llenar el disco. */
async function recortarEventos(db, maximo) {
  const r = await db.query(
    `DELETE FROM eventos_streaming
     WHERE id <= COALESCE((SELECT id FROM eventos_streaming ORDER BY id DESC OFFSET $1 LIMIT 1), 0)`,
    [maximo]
  );
  return r.rowCount;
}

// ---------------------------------------------------------------------------- configuración y exportaciones
async function leerConfig(db, clave, porDefecto) {
  const r = await db.query('SELECT valor FROM configuracion WHERE clave = $1', [clave]);
  return r.rows[0] ? r.rows[0].valor : porDefecto;
}

async function guardarConfig(db, clave, valor) {
  await db.query(
    `INSERT INTO configuracion (clave, valor) VALUES ($1, $2::jsonb)
     ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`,
    [clave, JSON.stringify(valor)]
  );
}

async function registrarExportacion(db, { dataset, formato, archivo, filas, s3Uri }) {
  const r = await db.query(
    `INSERT INTO exportaciones (dataset, formato, archivo, filas, s3_uri) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [dataset, formato, archivo, filas, s3Uri]
  );
  const x = r.rows[0];
  return { id: num(x.id), dataset: x.dataset, formato: x.formato, archivo: x.archivo, filas: num(x.filas), s3_uri: x.s3_uri, creado_en: iso(x.creado_en) };
}

async function ultimasExportaciones(db, datasets, limite = 12) {
  const r = await db.query(
    'SELECT * FROM exportaciones WHERE dataset = ANY($1::text[]) ORDER BY id DESC LIMIT $2',
    [datasets, limite]
  );
  return r.rows.map((x) => ({
    id: num(x.id), dataset: x.dataset, formato: x.formato, archivo: x.archivo,
    filas: num(x.filas), s3_uri: x.s3_uri, creado_en: iso(x.creado_en),
  }));
}

module.exports = {
  TABLAS, ARCHIVO_VENTAS_AGREGADAS, ARCHIVO_RESENAS_AGREGADAS,
  ultimos, resumenBatch, archivos, existe, precioLista, agregarVenta, agregarResena, eliminarAgregados,
  aEvento, insertarEventos, ultimosEventos, obtenerEvento, actualizarEvento, eliminarEvento, vaciarEventos,
  feed, ultimoIdEvento, marcarPublicados, resumenStreaming, recortarEventos,
  leerConfig, guardarConfig, registrarExportacion, ultimasExportaciones,
};
