/* Página de procesamiento streaming: caso Cordillera Retail */
(function () {
  'use strict';
  const { el, $, api, accion, aviso, fmtNum, fmtUtc, cajaUri, tablaVacia, bloqueCodigo, seccionSuperset, mensajeDeError } = window.Centro;

  const MODOS = { detenido: 'Detenida', simulador: 'Simulador' };
  let formularioCargado = false;
  let ocupado = false;

  // ------------------------------------------------------------------ estado
  function pintarEstado(est, res) {
    $('#s-modo').textContent = MODOS[est.modo] || est.modo;
    $('#s-total').textContent = fmtNum(res.total);
    $('#s-tipos').textContent = `${fmtNum(res.ventas)} · ${fmtNum(res.movimientos)}`;
    $('#s-publicados').textContent = fmtNum(res.publicados);
    $('#s-critico').textContent = fmtNum(res.stockCritico);
    $('#s-quiebre').textContent = fmtNum(res.enQuiebre);
    $('#s-ultimo').textContent = res.ultimoEvento ? fmtUtc(res.ultimoEvento) : 'sin eventos';
    const avisos = [];
    if (est.ultimoError) avisos.push(el('div', { class: 'nota peligro' }, el('strong', { texto: 'Fuente: ' }), est.ultimoError));
    if (est.ultimoErrorKinesis) {
      avisos.push(el('div', { class: 'nota peligro' }, el('strong', { texto: 'Kinesis: ' }), est.ultimoErrorKinesis,
        el('br'), el('span', { class: 'pequeno', texto: 'Revisa que el flujo exista y esté Activo, que el nombre y la región coincidan, y que el rol del laboratorio permita escribir. Si el permiso está bloqueado, informa al docente sin modificar IAM.' })));
    }
    $('#aviso-error').replaceChildren(...avisos);
    if (!formularioCargado) cargarFormulario(est);
  }

  function cargarFormulario(est) {
    $('#c-modo').value = est.modo;
    $('#c-eps').value = est.eventosPorSegundo;
    $('#c-demora').value = est.demoraReposicion;
    $('#c-escenario').value = est.escenario;
    $('#c-defectos').checked = est.defectos;
    $('#c-publicar').checked = est.publicarKinesis;
    $('#c-stream').value = est.stream;
    $('#c-region').value = est.region;
    formularioCargado = true;
  }

  // ------------------------------------------------------------------ tabla de eventos
  const celda = (v, num) => el('td', { class: num ? 'num' : '', texto: v === null || v === undefined ? '—' : String(v) });

  function pintarEventos(filas) {
    const tb = $('#tb-eventos');
    if (!filas.length) return tablaVacia(tb, 12, 'Aún no hay eventos. Inicia el simulador o crea uno a mano.');
    tb.replaceChildren(...filas.map((e) => {
      const venta = e.tipo_evento === 'venta_pos';
      return el('tr', null,
        celda(e.id, true),
        el('td', null, el('span', { class: 'etiqueta ' + (venta ? '' : 'morada'), texto: venta ? 'venta' : 'inventario' })),
        celda(e.id_tienda), celda(e.id_producto), celda(e.cantidad, true),
        el('td', { class: 'num' + (e.precio_unitario !== null && e.precio_unitario <= 0 ? ' negativo' : ''), texto: e.precio_unitario === null ? '—' : fmtNum(e.precio_unitario) }),
        celda(e.tipo_movimiento),
        el('td', { class: 'num' + (e.stock_resultante !== null && e.stock_resultante < 0 ? ' negativo' : ''), texto: e.stock_resultante === null ? '—' : String(e.stock_resultante) }),
        el('td', { class: 'mono', texto: e.evento_utc.slice(11, 23) }),
        el('td', null, el('span', { class: 'etiqueta ' + (e.origen === 'manual' ? 'amarilla' : ''), texto: e.origen })),
        el('td', null, e.publicado ? el('span', { class: 'etiqueta verde', texto: 'publicado' }) : el('span', { class: 'pequeno', texto: 'no' })),
        el('td', null,
          el('button', { type: 'button', class: 'secundario chico', texto: 'Editar', 'aria-label': `Editar evento ${e.id}`, onclick: () => abrirEdicion(e) }), ' ',
          el('button', { type: 'button', class: 'peligro chico', texto: 'Eliminar', 'aria-label': `Eliminar evento ${e.id}`, onclick: (ev) => eliminar(ev.currentTarget, e) })));
    }));
  }

  function pintarCritico(filas) {
    const tb = $('#tb-critico');
    if (!filas.length) return tablaVacia(tb, 6, 'Ningún producto bajo su punto de reorden todavía.');
    tb.replaceChildren(...filas.map((f) => el('tr', null,
      celda(f.id_tienda), celda(f.id_producto), celda(f.nombre_producto), celda(f.stock, true), celda(f.punto_reorden, true),
      el('td', null, el('span', { class: 'etiqueta ' + (f.estado === 'Quiebre' ? 'roja' : 'amarilla'), texto: f.estado })))));
  }

  function pintarHistorial(filas) {
    const tb = $('#tb-historial');
    if (!filas || !filas.length) return tablaVacia(tb, 4, 'Todavía no has exportado nada.');
    tb.replaceChildren(...filas.map((f) => el('tr', null,
      el('td', { texto: fmtUtc(f.creado_en) }),
      el('td', null, el('span', { class: 'etiqueta', texto: f.formato === 'raw' ? 'ORIGINAL' : 'PROCESADO' })),
      el('td', { class: 'num', texto: fmtNum(f.filas) }),
      el('td', { class: 'mono', texto: f.s3_uri }))));
  }

  async function refrescar() {
    if (ocupado) return;
    ocupado = true;
    try {
      const [est, res, evs, crit] = await Promise.all([api('/streaming/estado'), api('/streaming/resumen'), api('/streaming/eventos?limite=10'), api('/streaming/stock-critico?limite=10')]);
      pintarEstado(est, res);
      pintarEventos(evs);
      pintarCritico(crit);
      pintarHistorial(res.ultimasExportaciones);
    } catch (err) {
      $('#s-modo').textContent = 'Sin respuesta';
    } finally {
      ocupado = false;
    }
  }

  // ------------------------------------------------------------------ fuente
  $('#frm-fuente').addEventListener('submit', (ev) => {
    ev.preventDefault();
    accion(ev.currentTarget.querySelector('button[type="submit"]'), async () => {
      const est = await api('/streaming/fuente', {
        metodo: 'POST', auth: true,
        cuerpo: {
          modo: $('#c-modo').value, eventosPorSegundo: Number($('#c-eps').value), demoraReposicion: Number($('#c-demora').value),
          escenario: $('#c-escenario').value, defectos: $('#c-defectos').checked, publicarKinesis: $('#c-publicar').checked,
          stream: $('#c-stream').value.trim(), region: $('#c-region').value.trim(),
        },
      });
      aviso(`Configuración aplicada. Fuente: ${MODOS[est.modo]}.`, 'ok');
      formularioCargado = false;
      await refrescar();
    });
  });

  $('#btn-kinesis').addEventListener('click', (ev) => accion(ev.currentTarget, async () => {
    const r = await api('/streaming/kinesis', { auth: true });
    const caja = $('#resultado-kinesis');
    if (r.existe) caja.replaceChildren(el('div', { class: r.estado === 'ACTIVE' ? 'nota ok' : 'nota' }, `El flujo existe. Estado: ${r.estado}. Shards abiertos: ${r.shards}.`));
    else caja.replaceChildren(el('div', { class: 'nota peligro' }, 'No se pudo acceder al flujo: ', r.error,
      el('br'), el('span', { class: 'pequeno', texto: 'Si el error es ResourceNotFoundException, crea el flujo en Kinesis o corrige el nombre y la región.' })));
  }));

  $('#btn-reiniciar').addEventListener('click', (ev) => accion(ev.currentTarget, async () => {
    if (!window.confirm('Se borrarán todos los eventos y el stock volverá al valor con que terminó el histórico. ¿Continuar?')) return;
    const r = await api('/streaming/reiniciar', { metodo: 'POST', auth: true });
    aviso(`Reiniciado: ${fmtNum(r.eventosEliminados)} eventos eliminados y stock restablecido`, 'ok');
    await refrescar();
  }));

  // ------------------------------------------------------------------ CRUD
  const aIsoUtc = (valor) => (valor ? (valor.length === 16 ? valor + ':00' : valor) + 'Z' : undefined);

  function ajustarFormulario() {
    const tipo = $('#e-tipo').value;
    for (const d of document.querySelectorAll('#frm-evento [data-solo]')) d.hidden = d.dataset.solo !== tipo;
  }
  $('#e-tipo').addEventListener('change', ajustarFormulario);

  function avisarKinesis(r, base) {
    if (r.kinesis && r.kinesis.publicado) aviso(`${base} y publicado en Kinesis (${r.kinesis.stream}).`, 'ok');
    else if (r.kinesis && r.kinesis.error) aviso(`${base}, pero Kinesis falló: ${r.kinesis.error}`, 'error');
    else aviso(`${base}.`, 'ok');
  }

  $('#frm-evento').addEventListener('submit', (ev) => {
    ev.preventDefault();
    accion(ev.currentTarget.querySelector('button[type="submit"]'), async () => {
      const tipo = $('#e-tipo').value;
      const cuerpo = { tipo_evento: tipo, id_tienda: $('#e-tienda').value.trim(), id_producto: $('#e-producto').value.trim(), cantidad: Number($('#e-cantidad').value) };
      if (tipo === 'venta_pos') {
        cuerpo.precio_unitario = Number($('#e-precio').value);
        if ($('#e-cliente').value.trim()) cuerpo.id_cliente = $('#e-cliente').value.trim();
      } else {
        cuerpo.tipo_movimiento = $('#e-mov').value;
        cuerpo.stock_resultante = Number($('#e-stock').value);
      }
      const hora = aIsoUtc($('#e-hora').value);
      if (hora) cuerpo.evento_utc = hora;
      if ($('#e-publicar').checked) cuerpo.publicar = true;
      const r = await api('/streaming/eventos', { metodo: 'POST', cuerpo, auth: true });
      avisarKinesis(r, `Evento ${r.evento.id} creado`);
      await refrescar();
    });
  });

  function abrirEdicion(e) {
    const venta = e.tipo_evento === 'venta_pos';
    $('#ed-id').value = e.id;
    $('#ed-tipo').value = e.tipo_evento;
    $('#ed-tienda').value = e.id_tienda;
    $('#ed-producto').value = e.id_producto;
    $('#ed-cantidad').value = e.cantidad === null ? '' : e.cantidad;
    $('#ed-venta').hidden = !venta;
    $('#ed-mov').hidden = venta;
    $('#ed-precio').value = e.precio_unitario === null ? '' : e.precio_unitario;
    $('#ed-movimiento').value = e.tipo_movimiento || 'venta';
    $('#ed-stock').value = e.stock_resultante === null ? '' : e.stock_resultante;
    $('#ed-hora').value = e.evento_utc.slice(0, 19);
    $('#ed-publicar').checked = false;
    $('#dlg-editar').showModal();
  }
  $('#ed-cancelar').addEventListener('click', () => $('#dlg-editar').close());

  $('#frm-editar').addEventListener('submit', (ev) => {
    ev.preventDefault();
    accion(ev.currentTarget.querySelector('button[type="submit"]'), async () => {
      const id = $('#ed-id').value;
      const venta = $('#ed-tipo').value === 'venta_pos';
      const cuerpo = { id_tienda: $('#ed-tienda').value.trim(), id_producto: $('#ed-producto').value.trim(), cantidad: $('#ed-cantidad').value === '' ? '' : Number($('#ed-cantidad').value), evento_utc: aIsoUtc($('#ed-hora').value) };
      if (venta) cuerpo.precio_unitario = $('#ed-precio').value === '' ? '' : Number($('#ed-precio').value);
      else { cuerpo.tipo_movimiento = $('#ed-movimiento').value; cuerpo.stock_resultante = $('#ed-stock').value === '' ? '' : Number($('#ed-stock').value); }
      if ($('#ed-publicar').checked) cuerpo.publicar = true;
      try {
        const r = await api(`/streaming/eventos/${id}`, { metodo: 'PUT', cuerpo, auth: true });
        $('#dlg-editar').close();
        avisarKinesis(r, `Evento ${id} actualizado`);
        await refrescar();
      } catch (err) {
        const m = mensajeDeError(err);
        if (m) aviso(m, 'error');
      }
    });
  });

  async function eliminar(boton, e) {
    if (!window.confirm(`¿Eliminar el evento ${e.id} (${e.tipo_evento}, ${e.id_producto})?`)) return;
    await accion(boton, async () => {
      await api(`/streaming/eventos/${e.id}`, { metodo: 'DELETE', auth: true });
      aviso(`Evento ${e.id} eliminado`, 'ok');
      await refrescar();
    });
  }

  // ------------------------------------------------------------------ exportar
  async function exportar(formato) {
    const r = await api('/streaming/exportar', { metodo: 'POST', cuerpo: { formato }, auth: true });
    const rechazados = r.rechazados ? ` (${fmtNum(r.rechazados)} descartados por las reglas de la Lambda)` : '';
    $('#resultado-export').replaceChildren(cajaUri(r.s3_uri), el('p', { class: 'pequeno', texto: `${fmtNum(r.filas)} eventos exportados${rechazados}.` }));
    aviso('Exportación lista en S3', 'ok');
    await refrescar();
  }
  $('#btn-exp-proc').addEventListener('click', (ev) => accion(ev.currentTarget, () => exportar('procesado')));
  $('#btn-exp-raw').addEventListener('click', (ev) => accion(ev.currentTarget, () => exportar('raw')));

  // ------------------------------------------------------------------ archivos, productor e integración
  const ARCHIVOS = [
    ['productor_retail.py', 'Productor para CloudShell: lee los eventos de este centro de datos y los envía a Kinesis (actividad 3.1.1).'],
    ['lambda_function.py', 'Función Lambda que valida y transforma cada evento (actividad 3.2.2).'],
    ['prueba_firehose.json', 'Evento de prueba para la Lambda: cinco registros, algunos inválidos a propósito (actividad 3.2.2).'],
    ['control.sql', 'Consulta de control de la entrega en Athena (actividad 3.3.2).'],
    ['consulta_ventas.sql', 'Una fila por línea de venta, sin repetidas (actividad 3.3.2).'],
    ['consulta_stock.sql', 'Productos en riesgo de quiebre, cruzando con los parámetros del batch (actividad 3.3.2).'],
  ];

  function pintarArchivos() {
    $('#descargas').replaceChildren(...ARCHIVOS.map(([nombre, desc]) => el('div', { class: 'descarga' },
      el('span', { class: 'nombre', texto: nombre }), el('span', { class: 'desc', texto: desc }),
      el('a', { class: 'boton secundario chico', href: `insumos/streaming/${nombre}`, download: nombre, texto: 'Descargar' }))));
    const origen = location.origin;
    const cmd = `source ~/venv_bigdata/bin/activate
python ~/productor_retail.py --prueba --segundos 20 --fuente ${origen}
python ~/productor_retail.py --stream retail-stream --region us-east-1 --segundos 300 --fuente ${origen}`;
    $('#bloque-productor').replaceChildren(
      el('p', { class: 'pequeno', texto: 'La primera orden solo muestra los eventos (modo prueba). La segunda los envía a tu flujo de Kinesis. La fuente debe estar iniciada y la dirección debe ser alcanzable desde CloudShell (por eso usa la IP pública de esta instancia).' }),
      bloqueCodigo(cmd));
  }

  function pintarIntegracion() {
    const url = `${location.origin}/api/streaming/eventos/lote`;
    const curl = `curl -X POST ${url} \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: TU_CLAVE" \\
  -d '{"eventos":[{"tipo_evento":"venta_pos","id_tienda":"T01","id_producto":"SKU-00001","cantidad":2,"precio_unitario":1990}]}'`;
    $('#bloque-integracion').replaceChildren(
      el('div', { class: 'cuadricula c2' },
        el('div', null, el('h3', { texto: 'Endpoints' }),
          el('div', { class: 'tabla-wrap libre' }, el('table', null,
            el('thead', null, el('tr', null, el('th', { texto: 'Método' }), el('th', { texto: 'Ruta' }), el('th', { texto: 'Uso' }))),
            el('tbody', null, [
              ['GET', '/api/streaming/feed?despues=N', 'Eventos nuevos (los lee el productor)'],
              ['GET', '/api/streaming/eventos', 'Últimos eventos'],
              ['POST', '/api/streaming/eventos', 'Crear un evento'],
              ['PUT', '/api/streaming/eventos/{id}', 'Editar un evento'],
              ['DELETE', '/api/streaming/eventos/{id}', 'Eliminar un evento'],
              ['POST', '/api/streaming/eventos/lote', 'Enviar hasta 500 eventos'],
            ].map(([m, r, u]) => el('tr', null, el('td', { texto: m }), el('td', { class: 'mono', texto: r }), el('td', { texto: u })))))),
          el('p', { class: 'pequeno', texto: 'Los eventos con tipo_evento venta_pos o movimiento_inventario usan los nombres de campo de la tabla de arriba.' })),
        el('div', null, el('h3', { texto: 'Ejemplo con curl' }), bloqueCodigo(curl))));
  }

  async function cargarCatalogo() {
    const c = await api('/batch/catalogo');
    $('#lista-productos').replaceChildren(...c.productos.map((p) => el('option', { value: p.id, label: p.nombre })));
  }

  pintarArchivos();
  pintarIntegracion();
  ajustarFormulario();
  seccionSuperset($('#bloque-superset'));
  cargarCatalogo().catch(() => {});
  refrescar();
  setInterval(() => { if ($('#auto').checked) refrescar(); }, 2000);
  $('#btn-refrescar').addEventListener('click', (ev) => accion(ev.currentTarget, refrescar));
})();
