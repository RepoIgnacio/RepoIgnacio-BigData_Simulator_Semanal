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

  // ------------------------------------------------------------------ valores de control del entorno
  function tablaControl(cabecera, filas, derecha) {
    const alinear = (i) => (derecha && derecha.includes(i) ? { class: 'der' } : null);
    return el('div', { class: 'tabla-wrap libre' }, el('table', null,
      el('thead', null, el('tr', null, ...cabecera.map((c, i) => el('th', alinear(i), c)))),
      el('tbody', null, ...filas.map((f) => el('tr', null, ...f.map((v, i) => el('td', alinear(i), typeof v === 'number' ? fmtNum(v) : String(v))))))));
  }
  function bloqueControl(titulo, ayuda, ...contenido) {
    return el('details', { class: 'control' }, el('summary', { texto: titulo }), ayuda ? el('p', { class: 'pequeno', texto: ayuda }) : null, ...contenido);
  }
  async function cargarControles() {
    const cont = $('#ctl-contenido');
    let c;
    try {
      c = await api('/batch/controles');
    } catch (err) {
      cont.replaceChildren(el('p', { class: 'pequeno', texto: 'Los valores de control no están disponibles en este entorno.' }));
      return;
    }
    document.querySelectorAll('.periodo-datos').forEach((n) => { n.textContent = String(c.periodo); });
    const mm = c.meses.map((m) => m.slice(-2));
    const perfil = c.perfil_ventas_enero;
    const etiquetasPerfil = [
      ['Filas del archivo', perfil.filas], ['Líneas de venta distintas (id_linea)', perfil.lineas_distintas],
      ['Sin producto (id_producto)', perfil.nulos_producto], ['Sin cantidad', perfil.nulos_cantidad], ['Sin precio', perfil.nulos_precio],
      ['Fecha escrita dd/mm/aaaa', perfil.fecha_dd_mm_aaaa], ['Precio escrito con $', perfil.precio_con_simbolo],
      ['Producto fuera del catálogo (SKU-9…)', perfil.sku_fuera_catalogo], ['Cantidad cero o negativa', perfil.cantidad_cero_o_negativa],
      ['Código de tienda inconsistente', perfil.tienda_inconsistente]];
    const q = c.quiebre_global;
    cont.replaceChildren(
      bloqueControl('1. Archivos que exporta tu Centro de datos', 'Tamaño en bytes y cantidad de líneas (como las cuenta wc -l) de cada archivo exportado. Marzo sale cortado y abril con punto y coma, por eso sus tamaños son los de lo que recibes.',
        tablaControl(['Archivo', 'Bytes', 'Líneas'], Object.entries(c.archivos).map(([n, v]) => [n, v.bytes, v.lineas]), [1, 2])),
      bloqueControl(`2. Calidad del archivo de ventas de enero (${c.meses[0]}), antes de limpiar`, 'Lo que encuentras en el archivo recibido, sin corregir.',
        tablaControl(['Dato', 'Valor'], etiquetasPerfil, [1])),
      bloqueControl('3. Enero paso a paso', 'Filas que quedan después de cada regla de limpieza (guía de transformación y calidad).',
        tablaControl(['Paso', 'Filas'], c.pasos_enero, [1]),
        el('p', { class: 'pequeno', texto: `Resultado final: ${fmtNum(c.enero_final.filas)} filas, ${c.enero_final.tiendas.length} tiendas (${c.enero_final.tiendas[0]} a ${c.enero_final.tiendas[c.enero_final.tiendas.length - 1]}), fechas del ${c.enero_final.fecha_min.slice(0, 10)} al ${c.enero_final.fecha_max.slice(0, 10)}.` })),
      bloqueControl('4. Los meses, antes y después de limpiar', 'Ventas e inventario por mes. «Crudas» es lo que llega en el archivo y «limpias» lo que queda al aplicar las reglas.',
        tablaControl(['Mes', 'Ventas crudas', 'Ventas limpias', 'Unidades', 'Inventario crudo', 'Inventario limpio'],
          mm.map((m, i) => [c.meses[i], c.ventas_mensual[m].crudo, c.ventas_mensual[m].limpias, c.ventas_mensual[m].unidades, c.inventario_mensual[m].crudo, c.inventario_mensual[m].limpias]), [1, 2, 3, 4, 5]),
        el('p', { class: 'pequeno', texto: `Total limpio: ${fmtNum(c.total_limpio.filas)} líneas de venta, ${fmtNum(c.total_limpio.unidades)} unidades y $${fmtNum(c.total_limpio.monto)} en ventas.` })),
      bloqueControl('5. Resultados de negocio del lote limpio', 'Lo que responden las consultas de la actividad integradora.',
        tablaControl(['Indicador', 'Valor'], [
          ['Registros de inventario con stock cero (quiebre)', q.dias_en_cero], ['Registros de inventario limpios', q.registros], ['Tasa de quiebre global (%)', String(q.tasa_pct).replace('.', ',')],
          ['Tiendas con más quiebre (%)', c.quiebre_por_tienda_top3.map(([t, v]) => `${t} ${String(v).replace('.', ',')}`).join(' · ')],
          ['Productos con quiebre en más del 15 % de sus registros', c.productos_quiebre_recurrente],
          ['Productos sin ninguna venta en el período', c.productos_sin_ventas], ['Reseñas', c.resenas.total]], [1]),
        el('h4', { texto: 'Los 10 productos más vendidos' }), tablaControl(['Producto', 'Nombre', 'Categoría', 'Unidades'], c.top10_unidades.map((r) => r.slice(0, 4)), [3]),
        el('h4', { texto: 'Los 10 productos menos vendidos (entre los que vendieron)' }), tablaControl(['Producto', 'Nombre', 'Categoría', 'Unidades'], c.bottom10_unidades.map((r) => r.slice(0, 4)), [3]),
        el('h4', { texto: 'Las 5 categorías con más monto' }), tablaControl(['Categoría', 'Unidades', 'Monto ($)'], c.top5_categorias_monto, [1, 2])),
      bloqueControl(`6. Enero (${c.meses[0]}) para las actividades de data lake y visualización`, 'Valores sobre las ventas limpias de enero.',
        el('h4', { texto: 'Por tienda' }), tablaControl(['Tienda', 'Líneas', 'Unidades'], c.enero_tiendas, [1, 2]),
        el('h4', { texto: 'Los 5 productos más vendidos' }), tablaControl(['Producto', 'Nombre', 'Categoría', 'Unidades'], c.enero_top5, [3]),
        el('h4', { texto: 'Los 5 productos menos vendidos' }), tablaControl(['Producto', 'Nombre', 'Categoría', 'Unidades'], c.enero_bottom5, [3]),
        el('h4', { texto: 'Las 3 categorías con más monto' }), tablaControl(['Categoría', 'Unidades', 'Monto ($)'], c.enero_categorias, [1, 2]),
        el('p', { class: 'pequeno', texto: `Productos del catálogo con alguna venta en enero: ${fmtNum(c.enero_productos_con_venta)} de ${fmtNum(c.catalogo.productos)}.` })));
  }
  pintarSelector();
  seccionSuperset($('#bloque-superset'));
  cargarCatalogo().catch(() => {});
  cargarControles();
  refrescar();
})();
