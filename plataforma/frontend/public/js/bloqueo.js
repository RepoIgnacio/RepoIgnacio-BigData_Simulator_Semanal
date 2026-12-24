/* Puerta de la página de streaming: si la actividad está bloqueada pide el código del docente;
   si ya está habilitada, carga el script de la página. */
(function () {
  'use strict';
  const { el, $, api, accion, aviso } = window.Centro;

  function cargarPagina() {
    const s = document.createElement('script');
    s.src = 'js/streaming.js';
    document.body.append(s);
  }

  function mostrarBloqueo() {
    const main = $('main');
    main.hidden = true;
    const dlg = $('#dlg-editar');
    if (dlg) dlg.remove();
    const entrada = el('input', { id: 'inp-codigo', type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: 'BIY1.…', maxlength: 600 });
    const boton = el('button', { type: 'button', class: 'amarillo', id: 'btn-desbloquear', texto: 'Desbloquear streaming' });
    const panel = el('main', { class: 'panel-bloqueo' },
      el('section', { class: 'tarjeta', 'aria-labelledby': 'bloq-t' },
        el('div', { class: 'candado', 'aria-hidden': 'true', texto: '\uD83D\uDD12' }),
        el('h2', { id: 'bloq-t', texto: 'La actividad de streaming está bloqueada' }),
        el('p', { texto: 'Primero trabajas con el procesamiento batch. Cuando llegues a la experiencia 3, tu docente te entregará un código para habilitar esta parte del Centro de datos.' }),
        el('label', { for: 'inp-codigo', texto: 'Código de desbloqueo' }),
        entrada,
        el('div', { class: 'fila-botones' }, boton, el('a', { class: 'boton secundario', href: 'batch.html', texto: 'Ir a procesamiento batch' })),
        el('p', { class: 'pequeno', texto: 'Al desbloquear también se te pedirá la clave de acceso que definiste al crear la pila. Una vez habilitada, la actividad no vuelve a bloquearse.' })));
    main.after(panel);
    boton.addEventListener('click', () => accion(boton, async () => {
      const codigo = entrada.value.trim();
      if (!codigo) { aviso('Escribe el código que te entregó tu docente.', 'error'); return; }
      await api('/sistema/desbloquear', { metodo: 'POST', cuerpo: { codigo }, auth: true });
      aviso('Streaming habilitado.', 'ok');
      setTimeout(() => location.reload(), 600);
    }));
    entrada.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') boton.click(); });
  }

  api('/sistema/fases').then((f) => {
    if (f.streaming && f.streaming.habilitado) cargarPagina();
    else mostrarBloqueo();
  }).catch(() => aviso('No se pudo consultar el estado de las actividades.', 'error'));
})();
