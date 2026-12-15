'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { leerEventos, desplegar, parseLinea, desescapar, parseDuracion, utcACivil, DIA_MS } = require('../server/ical');

const FIXTURE = path.join(__dirname, 'fixtures', 'ual-real.ics');
const ZONA = 'Europe/Madrid';

test('desplega lineas de continuacion segun RFC 5545', () => {
  // RFC 5545: se quita el espacio o tabulador inicial de la linea de continuacion.
  // Con un tabulador el resultado queda pegado al valor anterior; con un espacio,
  // separado.
  const entrada = 'SUMMARY:Prueba\n  con continuacion\nDTSTART:20260101T090000\n\tcon tabulador';
  const salida = desplegar(entrada);
  assert.deepStrictEqual(salida, [
    'SUMMARY:Prueba con continuacion',
    'DTSTART:20260101T090000con tabulador',
  ]);
});

test('despliega respeta CRLF y no une bloques distintos', () => {
  const salida = desplegar('A:1\r\nB:2\r\nC:3');
  assert.deepStrictEqual(salida, ['A:1', 'B:2', 'C:3']);
});

test('parseLinea separa nombre, parametros y valor', () => {
  const { nombre, params, valor } = parseLinea('DTSTART;TZID=Europe/Madrid:20260928T090000');
  assert.strictEqual(nombre, 'DTSTART');
  assert.strictEqual(params.TZID, 'Europe/Madrid');
  assert.strictEqual(valor, '20260928T090000');
});

test('parseLinea no se confunde con un dos puntos dentro del valor', () => {
  const { nombre, valor } = parseLinea('SUMMARY:Examen: parte 1');
  assert.strictEqual(nombre, 'SUMMARY');
  assert.strictEqual(valor, 'Examen: parte 1');
});

test('desescapar devuelve los caracteres especiales de iCal', () => {
  assert.strictEqual(desescapar('Tema 1\\, tema 2\\; y \\n linea'), 'Tema 1, tema 2; y   linea');
  assert.strictEqual(desescapar('C:\\\\ruta\\\\falsa'), 'C:\\ruta\\falsa');
});

test('parseDuracion entiende semanas, dias, horas y minutos', () => {
  assert.strictEqual(parseDuracion('PT1H30M'), 90 * 60000);
  assert.strictEqual(parseDuracion('P1D'), 24 * 3600000);
  assert.strictEqual(parseDuracion('P2W'), 14 * 24 * 3600000);
  assert.strictEqual(parseDuracion('PT15M'), 15 * 60000);
});

test('lee un VEVENT con DTSTART;TZID y calcula bien la hora de Madrid', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:abc-1',
    'DTSTART;TZID=Europe/Madrid:20260928T090000',
    'DTEND;TZID=Europe/Madrid:20260928T100000',
    'SUMMARY:Arquitectura de Computadores',
    'LOCATION:AULA 08',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const eventos = leerEventos(ics, { zona: ZONA, desdeMs: 0, hastaMs: Date.UTC(2030, 0, 1) });
  assert.strictEqual(eventos.length, 1);
  const ev = eventos[0];
  // 28 de septiembre de 2026 es horario de verano: 09:00 en Madrid = 07:00 UTC.
  assert.strictEqual(ev.inicio, Date.UTC(2026, 8, 28, 7, 0, 0));
  assert.strictEqual(ev.fin, Date.UTC(2026, 8, 28, 8, 0, 0));
  assert.strictEqual(ev.titulo, 'Arquitectura de Computadores');
  assert.strictEqual(ev.lugar, 'AULA 08');
  assert.strictEqual(ev.todoElDia, false);
});

test('respeta el cambio de hora: misma hora de reloj, distinto UTC en invierno', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:invierno',
    'DTSTART;TZID=Europe/Madrid:20261201T090000',
    'DTEND;TZID=Europe/Madrid:20261201T100000',
    'SUMMARY:Clase de invierno',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const [ev] = leerEventos(ics, { zona: ZONA, desdeMs: 0, hastaMs: Date.UTC(2030, 0, 1) });
  // 1 de diciembre: horario estándar, 09:00 en Madrid = 08:00 UTC.
  assert.strictEqual(ev.inicio, Date.UTC(2026, 11, 1, 8, 0, 0));
  const civil = utcACivil(ev.inicio, ZONA);
  assert.strictEqual(civil.hora, 9);
});

test('expande RRULE semanal con BYDAY contando las ocurrencias correctas', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:semanal',
    'DTSTART;TZID=Europe/Madrid:20260928T100000',
    'DTEND;TZID=Europe/Madrid:20260928T110000',
    'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6',
    'SUMMARY:Double sesion',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const desde = Date.UTC(2026, 8, 20);
  const hasta = Date.UTC(2026, 11, 31);
  const eventos = leerEventos(ics, { zona: ZONA, desdeMs: desde, hastaMs: hasta });
  assert.strictEqual(eventos.length, 6, 'COUNT=6 con dos dias por semana son 6 ocurrencias');
  const dias = [...new Set(eventos.map((e) => utcACivil(e.inicio, ZONA).diaSemana))].sort();
  assert.deepStrictEqual(dias, [1, 3], 'solo lunes (1) y miercoles (3)');
});

test('el RRULE del VTIMEZONE no se convierte en eventos', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VTIMEZONE',
    'TZID:Europe/Madrid',
    'BEGIN:DAYLIGHT',
    'DTSTART:19700329T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
    'END:DAYLIGHT',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    'UID:real',
    'DTSTART;TZID=Europe/Madrid:20260928T090000',
    'DTEND;TZID=Europe/Madrid:20260928T100000',
    'SUMMARY:Unica',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const eventos = leerEventos(ics, { zona: ZONA, desdeMs: 0, hastaMs: Date.UTC(2030, 0, 1) });
  assert.strictEqual(eventos.length, 1);
  assert.strictEqual(eventos[0].titulo, 'Unica');
});

test('no expande eventos fuera de la ventana pedida', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:dentro',
    'DTSTART;TZID=Europe/Madrid:20261215T100000',
    'DTEND;TZID=Europe/Madrid:20261215T110000',
    'SUMMARY:Dentro',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:fuera',
    'DTSTART;TZID=Europe/Madrid:20300101T100000',
    'DTEND;TZID=Europe/Madrid:20300101T110000',
    'SUMMARY:Fuera',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const eventos = leerEventos(ics, {
    zona: ZONA,
    desdeMs: Date.UTC(2026, 11, 1),
    hastaMs: Date.UTC(2027, 0, 31),
  });
  assert.strictEqual(eventos.length, 1);
  assert.strictEqual(eventos[0].titulo, 'Dentro');
});

test('un evento sin DTEND de un dia entero dura 24 horas', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:todo-el-dia',
    'DTSTART;VALUE=DATE:20261115',
    'SUMMARY:Entrega',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const [ev] = leerEventos(ics, { zona: ZONA, desdeMs: 0, hastaMs: Date.UTC(2030, 0, 1) });
  assert.strictEqual(ev.todoElDia, true);
  assert.strictEqual(ev.fin - ev.inicio, DIA_MS);
});

test('los eventos cancelados se descartan', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:fuera',
    'DTSTART;TZID=Europe/Madrid:20260101T100000',
    'SUMMARY:Clase anulada',
    'STATUS:CANCELLED',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  assert.strictEqual(leerEventos(ics, { zona: ZONA, desdeMs: 0, hastaMs: Date.UTC(2030, 0, 1) }).length, 0);
});

test('sobre el feed real de la UAL: 614 eventos y 21 asignaturas distintas', () => {
  const ics = fs.readFileSync(FIXTURE, 'utf8');
  const eventos = leerEventos(ics, { zona: ZONA, desdeMs: 0, hastaMs: Date.UTC(2030, 0, 1) });
  assert.strictEqual(eventos.length, 614);

  const porTitulo = new Map();
  for (const ev of eventos) porTitulo.set(ev.titulo, (porTitulo.get(ev.titulo) || 0) + 1);
  assert.strictEqual(porTitulo.size, 21);
  assert.strictEqual(porTitulo.get('Arquitectura de Computadores'), 43);
  assert.strictEqual(porTitulo.get('Sistemas Operativos'), 33);
  assert.strictEqual(porTitulo.get('Bases de Datos'), 37);

  const arq = eventos.find((e) => e.titulo === 'Arquitectura de Computadores');
  assert.strictEqual(utcACivil(arq.inicio, ZONA).hora, 9, 'la primera clase de AC es a las 09:00');
  assert.match(arq.lugar, /AULA 08/);
});

test('sobre el feed real: los eventos de las 13 asignaturas elegidas son 544 de 614', () => {
  const { ASIGNATURAS_POR_DEFECTO } = require('../server/feeds');
  const ics = fs.readFileSync(FIXTURE, 'utf8');
  const eventos = leerEventos(ics, { zona: ZONA, desdeMs: 0, hastaMs: Date.UTC(2030, 0, 1) });
  const nombres = new Set(ASIGNATURAS_POR_DEFECTO.map((a) => a.nombre));
  const losOur = eventos.filter((e) => nombres.has(e.titulo.trim()));
  // 544 de las 13 subjects; los 70 restantes son Cálculo, Álgebra, IP, ETC,
  // Electrónica, Lógica, OGE y el acto de San Isidro Labrador.
  assert.strictEqual(losOur.length, 544);
  assert.strictEqual(eventos.length - losOur.length, 70);
  assert.strictEqual(ASIGNATURAS_POR_DEFECTO.length, 13);
});

test('el feed real no contiene ningun evento de examen ni entrega', () => {
  const ics = fs.readFileSync(FIXTURE, 'utf8');
  const eventos = leerEventos(ics, { zona: ZONA, desdeMs: 0, hastaMs: Date.UTC(2030, 0, 1) });
  const sospecha = eventos.filter((e) => /examen|entrega|evaluaci|convocatoria/i.test(e.titulo));
  assert.strictEqual(sospecha.length, 0, 'por eso las fechas de examen hay que meterlas a mano');
});
