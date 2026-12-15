'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { claveFecha, claveHora, textoPendientes, revisarYNotificar, RUTA_MARCA } = require('../server/avisos');

const ZONA = 'Europe/Madrid';
// Lunes 2026-09-28 09:30 en Madrid.
const AHORA = Date.UTC(2026, 8, 28, 7, 30);

function tarea(extra) {
  return { id: 't1', titulo: 'Tarea', tipo: 'lectura', asignaturaId: null, objetivoId: null, fecha: '2026-09-28', hecha: false, notas: '', plantilla: false, ...extra };
}

test('claveFecha y claveHora convierten a la zona de la app', () => {
  assert.strictEqual(claveFecha(AHORA, ZONA), '2026-09-28');
  // 07:30 UTC = 09:30 en Madrid (DST de verano, +2).
  assert.strictEqual(claveHora(AHORA, ZONA), '2026-09-28T09');
});

test('textoPendientes: sin nada que hacer no avisa', () => {
  const texto = textoPendientes({ tareas: [tarea({ hecha: true }), tarea({ fecha: '2026-10-01' })], zona: ZONA, ahora: AHORA });
  assert.strictEqual(texto, null);
});

test('textoPendientes: cuenta las de hoy y las atrasadas, y menciona la clase', () => {
  const texto = textoPendientes({
    tareas: [tarea({ id: 'a', fecha: '2026-09-28' }), tarea({ id: 'b', fecha: '2026-09-27' }), tarea({ id: 'c', hecha: true })],
    eventos: [{ inicio: Date.UTC(2026, 8, 28, 8, 0), etiqueta: 'Sistemas Oper.' }],
    zona: ZONA,
    ahora: AHORA,
  });
  assert.match(texto, /2 tareas sin hacer/);
  assert.match(texto, /1 para hoy/);
  assert.match(texto, /1 atrasadas/);
  assert.match(texto, /Clase a las 10:00/);
  assert.match(texto, /Sistemas Oper\./);
  assert.match(texto, /Hazlas o marcalas como hechas/);
});

test('textoPendientes: una clase fuera de la franja no cuenta', () => {
  const texto = textoPendientes({
    tareas: [],
    eventos: [{ inicio: Date.UTC(2026, 8, 28, 10, 0), etiqueta: 'Física' }],
    zona: ZONA,
    ahora: AHORA,
  });
  // 10:00 UTC = 12:00 UTC+2: más de una hora vista.
  assert.strictEqual(texto, null);
});

test('una clase en curso o en la siguiente hora se menciona aunque no haya tareas', () => {
  const texto = textoPendientes({
    tareas: [],
    eventos: [{ inicio: Date.UTC(2026, 8, 28, 7, 0), etiqueta: 'Arquitectura' }],
    zona: ZONA,
    ahora: AHORA,
  });
  assert.match(texto, /Clase a las 09:00/);
});

test('revisarYNotificar escribe la marca y no repite en la misma hora', () => {
  const dirDatos = fs.mkdtempSync(path.join(os.tmpdir(), 'unical-avisos-'));
  const tareas = [tarea({ fecha: '2026-09-28' })];
  const log = [];

  const primero = revisarYNotificar({ dirDatos, zona: ZONA, tareas, log: (l) => log.push(l), ahora: AHORA });
  assert.ok(primero, 'la primera vez avisa');
  assert.match(primero, /1 tarea sin hacer/);
  const marca = JSON.parse(fs.readFileSync(path.join(dirDatos, RUTA_MARCA), 'utf8'));
  assert.strictEqual(marca.hora, '2026-09-28T09');

  // La misma hora, aunque siga habiendo pendiente, no vuelve a molestar.
  const segundo = revisarYNotificar({ dirDatos, zona: ZONA, tareas, log: (l) => log.push(l), ahora: AHORA + 60000 });
  assert.strictEqual(segundo, null);

  // Una hora después sí que toca de nuevo.
  const tercera = revisarYNotificar({ dirDatos, zona: ZONA, tareas, log: (l) => log.push(l), ahora: AHORA + 3600 * 1000 });
  assert.ok(tercera);
});

test('revisarYNotificar no crea la marca cuando no hay nada que decir', () => {
  const dirDatos = fs.mkdtempSync(path.join(os.tmpdir(), 'unical-avisos-'));
  const resultado = revisarYNotificar({ dirDatos, zona: ZONA, tareas: [], ahora: AHORA });
  assert.strictEqual(resultado, null);
  assert.ok(!fs.existsSync(path.join(dirDatos, RUTA_MARCA)), 'sin pendientes no hay marca');
});