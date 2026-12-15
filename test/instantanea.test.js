'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const instantanea = require('../server/instantanea');

const RAIZ = path.join(__dirname, '..');
const DIR_PUBLIC = path.join(RAIZ, 'public');

function datos() {
  return {
    ahora: Date.UTC(2026, 9, 8, 12),
    config: { asignaturas: [{ id: 'arq', nombre: 'Arquitectura', corto: 'Arquitectura', color: '#7c9cff', activa: true }] },
    tareas: [{ id: 't1', titulo: 'Estudiar', hecha: false, fecha: '2026-10-09' }],
    eventos: [
      { uid: 'ev1', titulo: 'Arquitectura de Computadores', inicio: Date.UTC(2026, 9, 8, 8), fin: Date.UTC(2026, 9, 8, 10), lugar: 'Aula 12' },
    ],
    progreso: { global: { total: 1, hechas: 0, porcentaje: 0 } },
  };
}

test('generarHtml incrusta CSS, JS y datos y no deja nada que pida red', () => {
  const html = instantanea.generarHtml({ dirPublic: DIR_PUBLIC, datos: datos(), titulo: 'UniCalendario · solo lectura' });
  assert.ok(html.includes('window.__MODO_SOLO_LECTURA__ = true'), 'lleva la bandera de solo lectura');
  assert.ok(html.includes('id="datos-iniciales"'), 'lleva el bloque de datos');
  assert.ok(html.includes('function pintarProgreso'), 'el JS va incrustado');
  assert.ok(html.includes('--acento'), 'el CSS va incrustado');
  assert.ok(!html.includes('href="/styles.css"'), 'ya no enlaza el CSS externo');
  assert.ok(!html.includes('src="/app.js"'), 'ya no enlaza app.js externo');
  assert.ok(html.includes('<title>UniCalendario · solo lectura</title>'));
});

test('generarHtml no se rompe si un dato contiene "</script>"', () => {
  const d = datos();
  d.tareas[0].titulo = 'cierre </script> inyectado <img src=x>';
  const html = instantanea.generarHtml({ dirPublic: DIR_PUBLIC, datos: d });
  const m = html.match(/id="datos-iniciales" type="application\/json">([\s\S]*?)<\/script>/);
  assert.ok(m, 'encuentra el bloque de datos');
  assert.ok(!m[1].includes('</script>'), 'el "<" va escapado, no cierra el script');
  const vuelta = JSON.parse(m[1]);
  assert.strictEqual(vuelta.tareas[0].titulo, d.tareas[0].titulo, 'el dato se recupera entero');
});

test('generarIcs saca un VEVENT por evento, con CRLF y sin cabecera rota', () => {
  const ics = instantanea.generarIcs(datos(), { generado: new Date(Date.UTC(2026, 9, 8, 12)) });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.ok(ics.trimEnd().endsWith('END:VCALENDAR'), 'cierra el calendario');
  assert.strictEqual((ics.match(/BEGIN:VEVENT/g) || []).length, 1);
  assert.match(ics, /DTSTART:20261008T080000Z/);
  assert.match(ics, /DTEND:20261008T100000Z/);
  assert.match(ics, /SUMMARY:Arquitectura de Computadores/);
  assert.match(ics, /LOCATION:Aula 12/);
});

test('generarIcs escapa comas, punto y coma y saltos de línea', () => {
  const d = datos();
  d.eventos[0].titulo = 'Repaso, tema 3; con\nsalto';
  const ics = instantanea.generarIcs(d);
  assert.match(ics, /SUMMARY:Repaso\\, tema 3\\; con\\nsalto/);
});

test('plegarIcs parte las líneas largas a 75 octetos con continuación', () => {
  const larga = `SUMMARY:${'x'.repeat(200)}`;
  const plegada = instantanea.plegarIcs(larga);
  const lineas = plegada.split('\r\n');
  assert.ok(lineas.length > 1, 'se parte en varias');
  for (const l of lineas) assert.ok(Buffer.byteLength(l, 'utf8') <= 75, `"${l.slice(0, 6)}…" no pasa de 75 octetos`);
  assert.ok(lineas.slice(1).every((l) => l.startsWith(' ')), 'las continuaciones empiezan por espacio');
});

test('publicar escribe index.html y el .ics en la carpeta de salida', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uni-inst-'));
  try {
    const r = instantanea.publicar({ dirPublic: DIR_PUBLIC, datos: datos(), dirSalida: tmp });
    assert.ok(fs.existsSync(r.rutaHtml));
    assert.ok(fs.existsSync(r.rutaIcs));
    assert.ok(r.bytesHtml > 1000);
    const html = fs.readFileSync(r.rutaHtml, 'utf8');
    assert.ok(html.includes('datos-iniciales'), 'el fichero escrito lleva los datos');
    assert.match(fs.readFileSync(r.rutaIcs, 'utf8'), /BEGIN:VCALENDAR/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
