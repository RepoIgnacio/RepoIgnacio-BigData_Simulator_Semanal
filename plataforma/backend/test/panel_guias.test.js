'use strict';
// Las guías de las actividades remiten a los bloques del panel «Valores de control de tu entorno» por su número y
// nombre (por ejemplo «bloque 3. Enero paso a paso»). Si se cambian aquí, hay que actualizar las guías.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const JS = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'public', 'js', 'batch.js'), 'utf8');

test('el panel conserva los seis bloques que citan las guías', () => {
  for (const titulo of [
    "'1. Archivos que exporta tu Centro de datos'",
    '`2. Calidad del archivo de ventas de enero',
    "'3. Enero paso a paso'",
    "'4. Los meses, antes y después de limpiar'",
    "'5. Resultados de negocio del lote limpio'",
    '`6. Enero (',
  ]) assert.ok(JS.includes(titulo), `falta el bloque ${titulo}`);
});

test('el panel conserva las tablas y filas que citan las guías', () => {
  for (const texto of ['Por tienda', 'Los 5 productos más vendidos', 'Los 5 productos menos vendidos', 'Las 3 categorías con más monto',
    'Los 10 productos más vendidos', 'Los 10 productos menos vendidos', 'Precio escrito con $', 'Fecha escrita dd/mm/aaaa',
    'Producto fuera del catálogo', 'Productos con quiebre en más del 15 % de sus registros']) {
    assert.ok(JS.includes(texto), `falta «${texto}»`);
  }
});
