/* Utilidades compartidas por las tres páginas. Todo el texto dinámico se inserta con textContent para evitar XSS. */
(function () {
  'use strict';
  const CLAVE_SS = 'centro-datos-clave';

  // ---------------------------------------------------------------- DOM
  function el(tag, props, ...hijos) {
    const e = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (k === 'class') e.className = v;
        else if (k === 'texto') e.textContent = v;
        else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
        else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const h of hijos.flat()) {
      if (h === null || h === undefined || h === false) continue;
      e.append(h.nodeType ? h : document.createTextNode(String(h)));
    }
    return e;
  }
  const $ = (sel, raiz) => (raiz || document).querySelector(sel);

  // ---------------------------------------------------------------- avisos
  function aviso(mensaje, tipo, ms) {
    let cont = document.getElementById('avisos');
    if (!cont) {
      cont = el('div', { id: 'avisos', role: 'status', 'aria-live': 'polite' });
      document.body.append(cont);
    }
    const a = el('div', { class: 'aviso ' + (tipo || '') , texto: mensaje });
    cont.append(a);
    setTimeout(() => a.remove(), ms || (tipo === 'error' ? 9000 : 4500));
  }

  // ---------------------------------------------------------------- clave de acceso
  const clave = {
    obtener: () => sessionStorage.getItem(CLAVE_SS) || '',
    guardar: (c) => sessionStorage.setItem(CLAVE_SS, c),
    borrar: () => sessionStorage.removeItem(CLAVE_SS),
  };

  function dialogoClave() {
    let d = document.getElementById('dlg-clave');
    if (d) return d;
    d = el('dialog', { id: 'dlg-clave', 'aria-labelledby': 'dlg-clave-t' },
      el('div', { class: 'titulo', id: 'dlg-clave-t', texto: 'Clave de acceso' }),
      el('form', { method: 'dialog', class: 'cuerpo', id: 'frm-clave' },
        el('p', { texto: 'Para crear, editar, eliminar o exportar datos ingresa la clave que definiste al crear la pila de CloudFormation.' }),
        el('label', { for: 'inp-clave', texto: 'Clave' }),
        el('input', { id: 'inp-clave', type: 'password', autocomplete: 'off', required: true, minlength: 8 }),
        el('p', { class: 'pequeno', id: 'msg-clave', texto: 'La clave se guarda solo mientras esta pestaña esté abierta.' }),
        el('div', { class: 'fila-botones' },
          el('button', { type: 'submit', class: 'amarillo', id: 'btn-clave-ok', texto: 'Validar' }),
          el('button', { type: 'button', class: 'secundario', id: 'btn-clave-no', texto: 'Cancelar' }))));
    document.body.append(d);
    return d;
  }

  /** Devuelve una promesa con la clave validada; abre el diálogo si hace falta. */
  function requerirClave() {
    if (clave.obtener()) return Promise.resolve(clave.obtener());
    return new Promise((resolve, reject) => {
      const d = dialogoClave();
      const inp = $('#inp-clave', d);
      const msg = $('#msg-clave', d);
      const form = $('#frm-clave', d);
      inp.value = '';
      msg.textContent = 'La clave se guarda solo mientras esta pestaña esté abierta.';
      const limpiar = () => { form.onsubmit = null; $('#btn-clave-no', d).onclick = null; d.onclose = null; };
      form.onsubmit = async (ev) => {
        ev.preventDefault();
        msg.textContent = 'Validando...';
        try {
          const r = await fetch('/api/sistema/clave', { headers: { 'x-api-key': inp.value } });
          if (!r.ok) {
            const j = await r.json().catch(() => ({}));
            msg.textContent = j.error || 'Clave incorrecta.';
            return;
          }
          clave.guardar(inp.value);
          actualizarEstadoClave();
          limpiar();
          d.close();
          resolve(inp.value);
        } catch (err) {
          msg.textContent = 'No se pudo contactar al servidor.';
        }
      };
      $('#btn-clave-no', d).onclick = () => { limpiar(); d.close(); reject(new Error('cancelado')); };
      d.onclose = () => { if (!clave.obtener()) { limpiar(); reject(new Error('cancelado')); } };
      d.showModal();
      inp.focus();
    });
  }

  function actualizarEstadoClave() {
    const caja = document.getElementById('estado-clave');
    if (!caja) return;
    caja.replaceChildren();
    if (clave.obtener()) {
      caja.append(el('span', { class: 'punto ok' }), el('span', { texto: 'Clave activa' }),
        el('button', { class: 'secundario chico', type: 'button', texto: 'Cerrar sesión', onclick: () => { clave.borrar(); actualizarEstadoClave(); aviso('Clave olvidada en este navegador.'); } }));
    } else {
      caja.append(el('span', { class: 'punto' }), el('span', { texto: 'Solo lectura' }),
        el('button', { class: 'amarillo chico', type: 'button', texto: 'Ingresar clave', onclick: () => requerirClave().catch(() => {}) }));
    }
  }

  // ---------------------------------------------------------------- API
  class ErrorApi extends Error {
    constructor(mensaje, status, detalle) { super(mensaje); this.status = status; this.detalle = detalle; }
  }

  /**
   * Llama a la API. Con { auth: true } pide la clave si falta y la reintenta si el servidor la rechaza.
   */
  async function api(ruta, { metodo = 'GET', cuerpo, formData, auth = false } = {}) {
    const headers = {};
    let body;
    if (auth) headers['x-api-key'] = await requerirClave();
    if (formData) body = formData;
    else if (cuerpo !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(cuerpo); }
    const r = await fetch('/api' + ruta, { method: metodo, headers, body });
    const texto = await r.text();
    let json = null;
    try { json = texto ? JSON.parse(texto) : null; } catch (_) { /* respuesta sin JSON */ }
    if (!r.ok) {
      if (r.status === 401 && auth) { clave.borrar(); actualizarEstadoClave(); }
      const detalle = json && json.detalle ? [].concat(json.detalle) : [];
      throw new ErrorApi((json && json.error) || `Error ${r.status}`, r.status, detalle);
    }
    return json;
  }

  function mensajeDeError(err) {
    if (err && err.message === 'cancelado') return null;
    let m = err.message || 'Ocurrió un error';
    if (err.detalle && err.detalle.length) {
      const d = err.detalle.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).slice(0, 4).join('; ');
      m += ': ' + d;
    }
    return m;
  }

  /** Ejecuta una acción mostrando errores como aviso y bloqueando el botón mientras corre. */
  async function accion(boton, fn) {
    if (boton) boton.disabled = true;
    try {
      return await fn();
    } catch (err) {
      const m = mensajeDeError(err);
      if (m) aviso(m, 'error');
      return undefined;
    } finally {
      if (boton) boton.disabled = false;
    }
  }

  // ---------------------------------------------------------------- formato
  const fmtNum = (n, dec) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '' : Number(n).toLocaleString('es-CL', { minimumFractionDigits: dec || 0, maximumFractionDigits: dec === undefined ? 0 : dec }));
  const fmtUtc = (iso) => (iso ? iso.replace('T', ' ').replace(/\.\d+Z$/, 'Z').replace('Z', ' UTC') : '');
  const fmtHora = (iso) => (iso ? new Date(iso).toISOString().slice(11, 19) : '');

  function copiarTexto(texto) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(texto);
    const t = el('textarea', { class: 'visualmente-oculto' });
    t.value = texto;
    document.body.append(t);
    t.select();
    document.execCommand('copy');
    t.remove();
    return Promise.resolve();
  }

  function bloqueCodigo(texto) {
    const pre = el('pre', { class: 'codigo', texto });
    const b = el('button', { type: 'button', class: 'copiar', texto: 'Copiar', onclick: () => copiarTexto(texto).then(() => aviso('Copiado al portapapeles', 'ok', 1800)) });
    return el('div', { class: 'copiable' }, pre, b);
  }

  function cajaUri(uri) {
    return el('div', { class: 'uri' }, el('strong', { texto: 'Archivo en S3:' }), el('code', { texto: uri }),
      el('button', { type: 'button', class: 'secundario chico', texto: 'Copiar URI', onclick: () => copiarTexto(uri).then(() => aviso('URI copiada', 'ok', 1800)) }));
  }

  function tablaVacia(tbody, columnas, texto) {
    tbody.replaceChildren(el('tr', null, el('td', { class: 'vacio', colspan: columnas, texto })));
  }

  // ---------------------------------------------------------------- conexión para Superset
  function seccionSuperset(contenedor) {
    contenedor.replaceChildren(
      el('p', { texto: 'Cuando llegues a la actividad de visualización desplegarás Superset como contenedor. Estos son los datos para conectarlo a la base de esta aplicación, en modo solo lectura.' }),
      el('div', { class: 'fila-botones' },
        el('button', { type: 'button', class: 'secundario', id: 'btn-superset', texto: 'Mostrar datos de conexión', onclick: async (ev) => {
          await accion(ev.currentTarget, async () => {
            const d = await api('/sistema/superset', { auth: true });
            const filas = [
              ['Host (dentro de la red Docker)', d.host], ['Puerto', d.puerto], ['Base de datos', d.baseDeDatos],
              ['Usuario', d.usuario], ['Clave', d.clave], ['Red Docker que debe unirse Superset', d.red],
            ];
            const tabla = el('div', { class: 'tabla-wrap' }, el('table', null, el('tbody', null,
              filas.map(([k, v]) => el('tr', null, el('th', { texto: k }), el('td', { class: 'mono', texto: String(v) }))))));
            cont.replaceChildren(tabla,
              el('h3', { texto: 'URI de SQLAlchemy' }), bloqueCodigo(d.cadenaSqlAlchemy),
              el('h3', { texto: 'Vistas listas para usar' }),
              el('p', { class: 'mono', texto: d.vistas.join('   ·   ') }),
              el('h3', { texto: 'Tablas' }), el('p', { class: 'mono', texto: d.tablas.join('   ·   ') }));
          });
        } })),
      el('div', { id: 'datos-superset' }),
      el('div', { class: 'nota', texto: 'Para que el panel de Superset refleje de inmediato lo que haces aquí, desactiva la caché de consultas y fija un intervalo de actualización automática en el panel (por ejemplo, 10 segundos). La guía de despliegue está en la carpeta superset/ del repositorio.' }));
    const cont = contenedor.querySelector('#datos-superset');
  }

  // ---------------------------------------------------------------- inicio común
  async function iniciarPagina() {
    actualizarEstadoClave();
    try {
      const i = await api('/sistema/info');
      const b = document.getElementById('info-bucket');
      if (b) b.textContent = i.bucket || 'sin configurar';
    } catch (_) { /* la API puede estar arrancando */ }
  }

  window.Centro = { el, $, aviso, api, accion, requerirClave, actualizarEstadoClave, fmtNum, fmtUtc, fmtHora, copiarTexto, bloqueCodigo, cajaUri, tablaVacia, seccionSuperset, iniciarPagina, mensajeDeError, clave };
  document.addEventListener('DOMContentLoaded', iniciarPagina);
})();
