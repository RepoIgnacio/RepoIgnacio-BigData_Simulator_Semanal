'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const CARPETA = path.join(__dirname, '..', '..', 'cloudformation');

test('la plantilla de CloudFormation se llama centro-datos-bigdata-semanal.yaml', () => {
  const plantillas = fs.readdirSync(CARPETA).filter((f) => f.endsWith('.yaml') || f.endsWith('.yml'));
  assert.deepEqual(plantillas, ['centro-datos-bigdata-semanal.yaml']);
});

test('la plantilla solo usa caracteres ASCII (la consola de CloudFormation muestra mal las tildes)', () => {
  const bytes = fs.readFileSync(path.join(CARPETA, 'centro-datos-bigdata-semanal.yaml'));
  const malos = [];
  bytes.toString('latin1').split('\n').forEach((linea, i) => {
    if ([...linea].some((c) => c.charCodeAt(0) > 127)) malos.push(`línea ${i + 1}: ${linea.trim().slice(0, 60)}`);
  });
  assert.deepEqual(malos, []);
});

test('la plantilla no depende de openssl para las claves internas', () => {
  const texto = fs.readFileSync(path.join(CARPETA, 'centro-datos-bigdata-semanal.yaml'), 'utf8');
  assert.ok(!/openssl rand/.test(texto));
  assert.match(texto, /\/dev\/urandom/);
});

test('AbrirSSH viene en si por defecto (para instalar Superset con EC2 Instance Connect)', () => {
  const texto = fs.readFileSync(path.join(CARPETA, 'centro-datos-bigdata-semanal.yaml'), 'utf8');
  assert.match(texto, /  AbrirSSH:\n    Type: String\n    Default: 'si'/);
});

test('NombreParDeClaves viene en vockey e indica donde descargarlo', () => {
  const texto = fs.readFileSync(path.join(CARPETA, 'centro-datos-bigdata-semanal.yaml'), 'utf8');
  assert.match(texto, /  NombreParDeClaves:\n    Type: String\n    Default: 'vockey'\n    Description: .*AWS Details/);
});

test('el bucket se llama centro-datos-bigdata-semanal-bucket- y un sufijo de la pila', () => {
  const texto = fs.readFileSync(path.join(CARPETA, 'centro-datos-bigdata-semanal.yaml'), 'utf8');
  assert.match(texto, /BucketName: !Join/);
  assert.match(texto, /- - centro-datos-bigdata-semanal-bucket\n/);
  assert.match(texto, /!Split \['\/', !Ref 'AWS::StackId'\]/);
});

test('el periodo de los datos se elige con el parámetro PeriodoDatos, en auto por defecto', () => {
  const texto = fs.readFileSync(path.join(CARPETA, 'centro-datos-bigdata-semanal.yaml'), 'utf8');
  assert.match(texto, /  PeriodoDatos:\n    Type: String\n    Default: auto/);
  assert.match(texto, /PERIODO_DATOS_PARAM=\"\$\{PeriodoDatos\}\"/);
  assert.ok(!texto.includes('AnioDatos'));
});
