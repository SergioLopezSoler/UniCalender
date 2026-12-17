'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const feeds = require('../server/feeds');
const { leerJson } = require('../server/store');

test('config.json con BOM de UTF-8 se lee sin descartarlo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unical-bom-'));
  const ruta = path.join(dir, 'config.json');
  const datos = { ...feeds.configPorDefecto(), puerto: 4321, institucion: 'Mi centro' };
  fs.writeFileSync(ruta, '\ufeff' + JSON.stringify(datos, null, 2), 'utf8');

  assert.strictEqual(leerJson(ruta).puerto, 4321);
  assert.strictEqual(feeds.cargarConfig(ruta).puerto, 4321);
  assert.ok(fs.existsSync(ruta), 'el fichero no se ha renombrado a .roto');
  assert.deepStrictEqual(fs.readdirSync(dir), ['config.json']);
});

test('refrescar sin URL de horario no inventa un error de red', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unical-refresco-'));
  const dirCache = path.join(dir, 'cache');
  fs.mkdirSync(dirCache, { recursive: true });

  const resultado = await feeds.refrescar(feeds.configPorDefecto(), dirCache);

  assert.strictEqual(resultado.fuentes.ual.ok, true);
  assert.strictEqual(resultado.fuentes.ual.sinConfigurar, true);
  assert.strictEqual(resultado.fuentes.ual.error, null);
  assert.strictEqual(resultado.fuentes.google.sinConfigurar, true);
  assert.deepStrictEqual(resultado.eventos, []);
});
