'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const controles = require('../src/services/controles');

function dirCon(contenido) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'controles-'));
  fs.writeFileSync(path.join(dir, 'controles.json'), JSON.stringify(contenido));
  return dir;
}

test('el periodo de los datos se lee del campo periodo', () => {
  assert.equal(controles.periodoDatos({ datosDir: dirCon({ periodo: 2026 }) }), 2026);
});

test('un controles.json anterior al cambio de nombre (campo anio) sigue entregando el periodo', () => {
  assert.equal(controles.periodoDatos({ datosDir: dirCon({ anio: 2025 }) }), 2025);
});

test('sin controles.json el periodo es null', () => {
  assert.equal(controles.periodoDatos({ datosDir: fs.mkdtempSync(path.join(os.tmpdir(), 'controles-')) }), null);
});
