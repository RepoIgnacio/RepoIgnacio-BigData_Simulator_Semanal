/* Página de procesamiento batch: caso Cordillera Retail */
(function () {
  'use strict';
  const { el, $, api, accion, aviso, fmtNum, fmtUtc, cajaUri, tablaVacia, seccionSuperset } = window.Centro;

  const DATASETS = [
    ['ventas', 'Ventas'], ['inventario', 'Inventario'], ['resenas', 'Reseñas'], ['productos', 'Productos'],
    ['tiendas', 'Tiendas'], ['proveedores', 'Proveedores'], ['parametros_stock', 'Parámetros de stock'], ['clientes', 'Clientes'],
  ];
  const ETIQUETA_DATASET = { ventas: 'Ventas', inventario: 'Inventario', resenas: 'Reseñas' };
  let datasetActual = 'ventas';

  // ------------------------------------------------------------------ indicadores y archivos
  async function cargarResumen() {
    const r = await api('/batch/resumen');
    $('#k-ventas').textContent = fmtNum(r.ventas);
    $('#k-inventario').textContent = fmtNum(r.inventario);
    $('#k-resenas').textContent = fmtNum(r.resenas);
    $('#k-agregados').textContent = fmtNum(r.ventas_agregadas + r.resenas_agregadas);
    $('#k-productos').textContent = fmtNum(r.productos);
    $('#k-tiendas').textContent = fmtNum(r.tiendas);
    $('#k-clientes').textContent = fmtNum(r.clientes);
    $('#k-parametros').textContent = fmtNum(r.parametros_stock);
  }

  async function cargarArchivos() {
    const filas = await api('/batch/archivos');
    const tb = $('#tb-archivos');
    if (!filas.length) return tablaVacia(tb, 3, 'No hay datos cargados. Pide al docente que revise el registro del generador de datos.');
    tb.replaceChildren(...filas.map((f) => el('tr', null,
      el('td', { class: 'mono', texto: f.archivo }),
      el('td', null, el('span', { class: 'etiqueta ' + (f.agregado ? 'amarilla' : ''), texto: (ETIQUETA_DATASET[f.dataset] || f.dataset) + (f.agregado ? ' (agregado)' : '') })),
      el('td', { class: 'num', texto: fmtNum(f.filas) }))));
  }

  // ------------------------------------------------------------------ últimos registros
  function pintarSelector() {
    $('#selector').replaceChildren(...DATASETS.map(([id, nombre]) => el('button', {
      type: 'button', 'aria-pressed': String(id === datasetActual), texto: nombre,
      onclick: () => { datasetActual = id; pintarSelector(); cargarUltimos(); },
    })));
  }

  async function cargarUltimos() {
    const d = await api(`/batch/ultimos?dataset=${datasetActual}&limite=10`);
    $('#th-ultimos').replaceChildren(el('tr', null, ...d.columnas.map((c) => el('th', { texto: c }))));
    const tb = $('#tb-ultimos');
    if (!d.filas.length) return tablaVacia(tb, d.columnas.length, 'No hay registros en este conjunto de datos.');
    tb.replaceChildren(...d.filas.map((f) => el('tr', null, ...d.columnas.map((c) => {
      const v = f[c];
      return el('td', { class: typeof v === 'number' ? 'num' : (c === 'texto' ? '' : ''), style: c === 'texto' ? 'white-space:normal;min-width:260px' : null, texto: v === null || v === undefined ? '' : String(v) });
    }))));
  }

  async function cargarHistorial() {
    const filas = await api('/batch/exportaciones');
    const tb = $('#tb-historial');
    if (!filas.length) return tablaVacia(tb, 5, 'Todavía no has exportado nada.');
    tb.replaceChildren(...filas.map((f) => el('tr', null,
      el('td', { texto: fmtUtc(f.creado_en) }),
      el('td', { class: 'mono', texto: f.archivo }),
      el('td', null, el('span', { class: 'etiqueta', texto: f.formato.toUpperCase() })),
      el('td', { class: 'num', texto: fmtNum(f.filas) }),
      el('td', { class: 'mono', texto: f.s3_uri }))));
  }

  async function refrescar() {
    await Promise.allSettled([cargarResumen(), cargarArchivos(), cargarUltimos(), cargarHistorial()]);
  }

  // ------------------------------------------------------------------ exportar
  async function exportar(dataset, formato) {
    const r = await api('/batch/exportar', { metodo: 'POST', cuerpo: { dataset, formato }, auth: true });
    $('#resultado-export').replaceChildren(
      el('p', { class: 'pequeno', texto: `${r.total} archivo(s) exportados, ${fmtNum(r.filas)} filas en total.` }),
      ...r.archivos.map((a) => cajaUri(a.s3_uri)));
    aviso(`Exportación lista: ${r.total} archivo(s) en S3`, 'ok');
    await Promise.allSettled([cargarHistorial()]);
  }

  $('#btn-todo').addEventListener('click', (ev) => accion(ev.currentTarget, () => exportar('todo', 'csv')));
  for (const b of document.querySelectorAll('[data-exp]')) {
    b.addEventListener('click', (ev) => accion(ev.currentTarget, () => exportar(b.dataset.exp, b.dataset.formato || 'csv')));
  }

  // ------------------------------------------------------------------ formularios
  async function cargarCatalogo() {
    const c = await api('/batch/catalogo');
    for (const id of ['#v-tienda', '#r-tienda']) {
      $(id).replaceChildren(...c.tiendas.map((t) => el('option', { value: t.id, texto: `${t.id} · ${t.nombre}` })));
    }
    $('#lista-productos').replaceChildren(...c.productos.map((p) => el('option', { value: p.id, label: `${p.nombre} ($${p.precio})` })));
  }

  const soloCodigo = (v) => (v.match(/SKU-\d{5}/) || [v.trim()])[0];

  $('#frm-venta').addEventListener('submit', (ev) => {
    ev.preventDefault();
    accion(ev.currentTarget.querySelector('button[type="submit"]'), async () => {
      const cuerpo = {
        id_tienda: $('#v-tienda').value, id_producto: soloCodigo($('#v-producto').value), cantidad: Number($('#v-cantidad').value),
        descuento_pct: Number($('#v-desc').value || 0), medio_pago: $('#v-pago').value,
      };
      if ($('#v-precio').value) cuerpo.precio_unitario = Number($('#v-precio').value);
      if ($('#v-cliente').value.trim()) cuerpo.id_cliente = $('#v-cliente').value.trim();
      const r = await api('/batch/ventas', { metodo: 'POST', cuerpo, auth: true });
      aviso(`Venta agregada: ${r.id_linea}`, 'ok');
      datasetActual = 'ventas';
      pintarSelector();
      await refrescar();
    });
  });

  $('#frm-resena').addEventListener('submit', (ev) => {
    ev.preventDefault();
    accion(ev.currentTarget.querySelector('button[type="submit"]'), async () => {
      const r = await api('/batch/resenas', {
        metodo: 'POST', auth: true,
        cuerpo: { id_tienda: $('#r-tienda').value, id_producto: soloCodigo($('#r-producto').value), puntuacion: Number($('#r-punt').value), texto: $('#r-texto').value },
      });
      aviso(`Reseña ${r.id_resena} agregada`, 'ok');
      $('#r-texto').value = '';
      datasetActual = 'resenas';
      pintarSelector();
      await refrescar();
    });
  });

  $('#btn-restablecer').addEventListener('click', (ev) => accion(ev.currentTarget, async () => {
    if (!window.confirm('Se eliminarán las ventas y reseñas que agregaste. El lote original se conserva. ¿Continuar?')) return;
    const r = await api('/batch/agregados', { metodo: 'DELETE', auth: true });
    aviso(`Eliminadas ${r.ventasEliminadas} ventas y ${r.resenasEliminadas} reseñas`, 'ok');
    await refrescar();
  }));

  pintarSelector();
  seccionSuperset($('#bloque-superset'));
  cargarCatalogo().catch(() => {});
  refrescar();
})();
