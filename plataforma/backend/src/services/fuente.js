'use strict';
const repos = require('./repos');
const { AppError } = require('../errors');

const TICK_MS = 500;

/** Cantidad de eventos de un intervalo con tasa lambda (Poisson, método de Knuth). */
function poisson(lambda, rng) {
  if (lambda <= 0) return 0;
  const limite = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k += 1;
    p *= rng();
  } while (p > limite);
  return k - 1;
}

const pad = (n, l = 2) => String(n).padStart(l, '0');
const MEDIOS = ['Débito', 'Crédito', 'Efectivo', 'Transferencia'];

/**
 * Fuente de eventos de streaming de Cordillera Retail.
 * Simula ventas del punto de venta y los movimientos de inventario que provocan, a partir del stock con que
 * termina el histórico batch. Guarda los eventos en PostgreSQL y, si está activado, los publica en Kinesis.
 * Los estudiantes también pueden leerlos por la API (feed) y enviarlos ellos mismos a Kinesis.
 */
class FuenteStreaming {
  constructor({ pool, config, kinesis, rng = Math.random, log = console }) {
    this.pool = pool;
    this.config = config;
    this.kinesis = kinesis;
    this.rng = rng;
    this.log = log;

    this.modo = 'detenido';
    this.eventosPorSegundo = 5;
    this.defectos = false;
    this.escenario = 'normal';
    this.demoraReposicion = 60;
    this.publicarKinesis = false;
    this.stream = config.kinesisStreamDefault;
    this.region = config.aws.region;

    this.contadores = { generados: 0, ventas: 0, movimientos: 0, publicados: 0, fallidosKinesis: 0 };
    this.ultimoError = null;
    this.ultimoErrorKinesis = null;
    this.iniciadoEn = null;

    this._timer = null;
    this._ocupado = false;
    this._pares = [];
    this._tiendas = [];
    this._pend = new Map();
    this._ultimoQuiebre = new Map();
    this._ultimaVenta = null;
    this._seq = Date.now() % 900000;
    this._nClientes = 0;
    this._ultimoRecorte = Date.now();
  }

  estado() {
    return {
      modo: this.modo,
      eventosPorSegundo: this.eventosPorSegundo,
      defectos: this.defectos,
      escenario: this.escenario,
      demoraReposicion: this.demoraReposicion,
      publicarKinesis: this.publicarKinesis,
      stream: this.stream,
      region: this.region,
      iniciadoEn: this.iniciadoEn,
      contadores: { ...this.contadores },
      ultimoError: this.ultimoError,
      ultimoErrorKinesis: this.ultimoErrorKinesis,
    };
  }

  async configurar(c) {
    if (c.modo !== undefined && !['detenido', 'simulador'].includes(c.modo)) throw new AppError(400, 'modo debe ser detenido o simulador');
    if (c.escenario !== undefined && !['normal', 'promo'].includes(c.escenario)) throw new AppError(400, 'escenario debe ser normal o promo');
    if (c.eventosPorSegundo !== undefined) {
      const n = Number(c.eventosPorSegundo);
      if (!Number.isFinite(n) || n < 0.1 || n > 50) throw new AppError(400, 'eventosPorSegundo debe estar entre 0,1 y 50');
      this.eventosPorSegundo = n;
    }
    if (c.demoraReposicion !== undefined) {
      const n = Number(c.demoraReposicion);
      if (!Number.isFinite(n) || n < 5 || n > 600) throw new AppError(400, 'demoraReposicion debe estar entre 5 y 600 segundos');
      this.demoraReposicion = n;
    }
    if (c.stream !== undefined) {
      if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(String(c.stream))) throw new AppError(400, 'stream tiene caracteres no permitidos');
      this.stream = String(c.stream);
    }
    if (c.region !== undefined) {
      if (!/^[a-z]{2}-[a-z]+-\d$/.test(String(c.region))) throw new AppError(400, 'region no tiene el formato esperado (us-east-1)');
      this.region = String(c.region);
    }
    for (const k of ['defectos', 'publicarKinesis']) {
      if (c[k] !== undefined) this[k] = !!c[k];
    }
    const cambioEscenario = c.escenario !== undefined && c.escenario !== this.escenario;
    if (c.escenario !== undefined) this.escenario = c.escenario;
    await repos.guardarConfig(this.pool, 'streaming', {
      stream: this.stream, region: this.region, publicarKinesis: this.publicarKinesis, eventosPorSegundo: this.eventosPorSegundo,
      defectos: this.defectos, escenario: this.escenario, demoraReposicion: this.demoraReposicion,
    });
    if (c.modo !== undefined && c.modo !== this.modo) await this._cambiarModo(c.modo);
    else if (cambioEscenario && this.modo === 'simulador') this._aplicarEscenario();
    return this.estado();
  }

  /** Recupera la configuración guardada. No reanuda la captura para no gastar presupuesto sin que lo pidan. */
  async cargarConfiguracion() {
    const g = await repos.leerConfig(this.pool, 'streaming', null);
    if (!g) return;
    if (g.stream) this.stream = g.stream;
    if (g.region) this.region = g.region;
    if (typeof g.publicarKinesis === 'boolean') this.publicarKinesis = g.publicarKinesis;
    if (g.eventosPorSegundo) this.eventosPorSegundo = g.eventosPorSegundo;
    if (typeof g.defectos === 'boolean') this.defectos = g.defectos;
    if (g.escenario) this.escenario = g.escenario;
    if (g.demoraReposicion) this.demoraReposicion = g.demoraReposicion;
  }

  // ------------------------------------------------------------------ estado del stock
  async _cargarEstado() {
    const r = await this.pool.query(
      `SELECT ps.id_tienda, ps.id_producto, ps.demanda_diaria_estimada::float AS demanda, ps.punto_reorden, ps.stock_objetivo,
              p.precio_lista, p.perecible, COALESCE(sa.stock, 0) AS stock, t.formato, t.canal
       FROM parametros_stock ps
       JOIN productos p ON p.id_producto = ps.id_producto
       JOIN tiendas t ON t.id_tienda = ps.id_tienda
       LEFT JOIN stock_actual sa ON sa.id_tienda = ps.id_tienda AND sa.id_producto = ps.id_producto
       ORDER BY ps.id_tienda, ps.id_producto`
    );
    if (!r.rows.length) throw new AppError(409, 'No hay parámetros de stock cargados: el simulador no puede iniciar.');
    this._pares = r.rows.map((x) => ({
      tienda: x.id_tienda, producto: x.id_producto, demanda: x.demanda, R: x.punto_reorden, S: x.stock_objetivo,
      precio: x.precio_lista, perecible: x.perecible === 'S', stock: x.stock, formato: x.formato, canal: x.canal,
    }));
    const c = await this.pool.query('SELECT count(*)::int AS n FROM clientes');
    this._nClientes = c.rows[0].n;
    this._pend.clear();
    this._ultimoQuiebre.clear();
    this._aplicarEscenario();
  }

  /** Reparte los pares por tienda y calcula las probabilidades acumuladas de venta. */
  _aplicarEscenario() {
    const calientes = new Set();
    if (this.escenario === 'promo') {
      const top = [...new Set([...this._pares].sort((a, b) => b.demanda - a.demanda).map((p) => p.producto))].slice(0, 60);
      while (calientes.size < 5) calientes.add(top[Math.floor(this.rng() * top.length)]);
      this.productosCalientes = [...calientes];
    } else {
      this.productosCalientes = [];
    }
    const porTienda = new Map();
    this._pares.forEach((p, i) => {
      const w = p.demanda * (calientes.has(p.producto) ? 30 : 1);
      if (!porTienda.has(p.tienda)) porTienda.set(p.tienda, { idx: [], acum: [], total: 0, datos: p });
      const t = porTienda.get(p.tienda);
      t.total += w;
      t.idx.push(i);
      t.acum.push(t.total);
    });
    const tiendas = [...porTienda.entries()].map(([id, t]) => ({ id, ...t }));
    const suma = tiendas.reduce((a, t) => a + t.total, 0);
    let acc = 0;
    this._tiendas = tiendas.map((t) => {
      acc += t.total / suma;
      return { id: t.id, idx: t.idx, acum: t.acum, total: t.total, cdf: acc, formato: t.datos.formato, canal: t.datos.canal };
    });
  }

  _elegirTienda() {
    const u = this.rng();
    return this._tiendas.find((t) => u <= t.cdf) || this._tiendas[this._tiendas.length - 1];
  }

  _elegirPar(t) {
    const u = this.rng() * t.total;
    let lo = 0;
    let hi = t.acum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (t.acum[mid] >= u) hi = mid;
      else lo = mid + 1;
    }
    return t.idx[lo];
  }

  async reiniciarStock() {
    await this.pool.query(
      `INSERT INTO stock_actual (id_tienda, id_producto, stock) SELECT id_tienda, id_producto, stock FROM stock_inicial
       ON CONFLICT (id_tienda, id_producto) DO UPDATE SET stock = EXCLUDED.stock, actualizado_en = now()`
    );
    if (this.modo === 'simulador') await this._cargarEstado();
  }

  // ------------------------------------------------------------------ ciclo de vida
  async _cambiarModo(nuevo) {
    this._detener();
    this.modo = nuevo;
    if (nuevo === 'detenido') return;
    try {
      await this._cargarEstado();
    } catch (err) {
      this.modo = 'detenido';
      throw err;
    }
    this.iniciadoEn = new Date().toISOString();
    this.ultimoError = null;
    this._timer = setInterval(() => this._tick().catch((e) => this._registrarError(e)), TICK_MS);
  }

  _detener() {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
    this._pend.clear();
  }

  async detener() {
    this._detener();
    this.modo = 'detenido';
  }

  _registrarError(err) {
    this.ultimoError = err.message;
    this.log.error('Fuente de streaming:', err.message);
  }

  // ------------------------------------------------------------------ generación de eventos
  _movimiento(p, tipo, cantidad, ts) {
    let stock = p.stock;
    if (this.defectos && this.rng() < 0.01) stock = -3; // movimiento con stock negativo: la Lambda lo rechaza
    return {
      tipo_evento: 'movimiento_inventario', id_tienda: p.tienda, id_producto: p.producto, tipo_movimiento: tipo,
      cantidad, stock_resultante: stock, evento_utc: ts, ingesta_utc: ts, origen: 'simulado',
    };
  }

  _generar(ahora) {
    const ts = new Date(ahora).toISOString();
    const eventos = [];
    const cambiados = new Set();

    for (const [idx, r] of [...this._pend.entries()]) {
      if (r.due <= ahora) {
        const p = this._pares[idx];
        p.stock += r.qty;
        eventos.push(this._movimiento(p, 'reposicion', r.qty, ts));
        cambiados.add(idx);
        this._pend.delete(idx);
      }
    }

    let restantes = poisson(this.eventosPorSegundo * (TICK_MS / 1000), this.rng);
    while (restantes > 0) {
      const t = this._elegirTienda();
      const nLineas = Math.min(restantes, 1 + Math.floor(this.rng() * 5));
      restantes -= nLineas;
      this._seq += 1;
      const dia = ts.slice(0, 10).replace(/-/g, '');
      const ticket = `${t.id}-${dia}-S${pad(this._seq, 6)}`;
      const web = t.canal === 'WEB';
      const caja = web ? null : 1 + Math.floor(this.rng() * (t.formato === 'Hipermercado' ? 8 : 4));
      const cliente = web || this.rng() < 0.55 ? `C${pad(1 + Math.floor(this.rng() ** 2 * this._nClientes), 6)}` : null;
      const medio = web ? ['Débito', 'Crédito', 'Transferencia'][Math.floor(this.rng() * 3)] : MEDIOS[Math.floor(this.rng() * 4)];
      for (let n = 1; n <= nLineas; n++) {
        const idx = this._elegirPar(t);
        const p = this._pares[idx];
        const u = this.rng();
        const qty = u < 0.7 ? 1 : u < 0.9 ? 2 : 3;
        if (p.stock <= 0) {
          const ult = this._ultimoQuiebre.get(idx) || 0;
          if (ahora - ult > 30000) {
            this._ultimoQuiebre.set(idx, ahora);
            eventos.push(this._movimiento(p, 'quiebre', 0, ts));
          }
          continue;
        }
        const vendida = Math.min(qty, p.stock);
        const venta = {
          tipo_evento: 'venta_pos', id_ticket: ticket, id_linea: `${ticket}-${pad(n)}`, id_tienda: p.tienda, id_caja: caja,
          id_producto: p.producto, cantidad: vendida, precio_unitario: p.precio, descuento_pct: 0, id_cliente: cliente,
          medio_pago: medio, canal: web ? 'WEB' : 'TIENDA', evento_utc: ts, ingesta_utc: ts, origen: 'simulado',
        };
        if (this.defectos) {
          const d = this.rng();
          if (d < 0.02) venta.precio_unitario = -1;
          else if (d < 0.03) venta.cantidad = 0;
          else if (d < 0.04) venta.id_producto = 'SKU-99999';
          else if (d < 0.07 && this._ultimaVenta) {
            eventos.push({ ...this._ultimaVenta, ingesta_utc: ts }); // la misma línea llega dos veces
            continue;
          }
        }
        if (venta.cantidad > 0 && venta.precio_unitario > 0 && venta.id_producto === p.producto) {
          p.stock -= vendida;
          cambiados.add(idx);
          this._ultimaVenta = venta;
          eventos.push(venta);
          eventos.push(this._movimiento(p, 'venta', vendida, ts));
          if (p.stock <= p.R && !this._pend.has(idx)) {
            this._pend.set(idx, { due: ahora + this.demoraReposicion * 1000, qty: Math.max(1, p.S - p.stock) });
          }
        } else {
          eventos.push(venta); // evento defectuoso: no modifica el stock
        }
      }
    }

    // Merma de productos perecibles (alrededor del 1 % de los eventos de venta)
    const nMerma = poisson(Math.max(0.05, this.eventosPorSegundo * (TICK_MS / 1000) * 0.01), this.rng);
    for (let i = 0; i < nMerma; i++) {
      const iM = Math.floor(this.rng() * this._pares.length);
      const p = this._pares[iM];
      if (p.perecible && p.stock > 3) {
        const q = 1 + Math.floor(this.rng() * 3);
        p.stock -= q;
        cambiados.add(iM);
        eventos.push(this._movimiento(p, 'merma', q, ts));
      }
    }
    return { eventos, cambiados };
  }

  async _persistirStock(cambiados) {
    if (!cambiados.size) return;
    const t = [];
    const pr = [];
    const s = [];
    for (const i of cambiados) {
      t.push(this._pares[i].tienda);
      pr.push(this._pares[i].producto);
      s.push(this._pares[i].stock);
    }
    await this.pool.query(
      `UPDATE stock_actual a SET stock = v.stock, actualizado_en = now()
       FROM unnest($1::text[], $2::text[], $3::int[]) AS v(t, p, stock)
       WHERE a.id_tienda = v.t AND a.id_producto = v.p`,
      [t, pr, s]
    );
  }

  async _tick() {
    if (this._ocupado) return; // evita solapar ciclos si la base está lenta
    this._ocupado = true;
    try {
      const { eventos, cambiados } = this._generar(Date.now());
      if (eventos.length) await this.guardarYPublicar(eventos);
      await this._persistirStock(cambiados);
      if (Date.now() - this._ultimoRecorte > 60000) {
        this._ultimoRecorte = Date.now();
        await repos.recortarEventos(this.pool, this.config.maxEventos);
      }
    } finally {
      this._ocupado = false;
    }
  }

  /** Guarda eventos en la base y, si corresponde, los publica en Kinesis. */
  async guardarYPublicar(eventos, { publicar } = {}) {
    const guardados = await repos.insertarEventos(this.pool, eventos);
    this.contadores.generados += guardados.length;
    this.contadores.ventas += guardados.filter((e) => e.tipo_evento === 'venta_pos').length;
    this.contadores.movimientos += guardados.filter((e) => e.tipo_evento === 'movimiento_inventario').length;
    const debePublicar = publicar === undefined ? this.publicarKinesis : publicar;
    if (debePublicar) await this.publicarEventos(guardados);
    return guardados;
  }

  /** Publica en Kinesis y marca como publicados los confirmados. No lanza error: lo deja en el estado. */
  async publicarEventos(eventos) {
    const r = await this.kinesis.publicar({ stream: this.stream, region: this.region, eventos });
    this.contadores.publicados += r.confirmados.length;
    this.contadores.fallidosKinesis += r.fallidos;
    this.ultimoErrorKinesis = r.fallidos ? r.ultimoError : null;
    await repos.marcarPublicados(this.pool, r.confirmados);
    return r;
  }
}

module.exports = { FuenteStreaming, poisson };
