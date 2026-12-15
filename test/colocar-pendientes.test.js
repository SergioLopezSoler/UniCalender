'use strict';

// Tests de colocarPendientes: la funcion pura que reparte las tareas sin hora
// y rellena los dias con trabajo con sesiones de estudio nuevas. Se prueba con
// fechas y horas fijas (lunes 2026-03-02, Madrid) para que no dependa del dia
// en que se ejecuten.

const test = require('node:test');
const assert = require('node:assert');

const planificador = require('../server/planificador');

const LUNES = '2026-03-02';
const ahora = Date.parse('2026-03-02T08:00:00Z');

const aMin = planificador.aMinutos;
const aHora = planificador.aHora;

/** Evento de clase en fecha y hora locales de Madrid, en milisegundos. */
function evento(clave, hora, duracionMin) {
  return {
    tipo: 'clase',
    inicio: Date.parse(`${clave}T${hora}:00+01:00`),
    fin: Date.parse(`${clave}T${aHora(aMin(hora) + duracionMin)}:00+01:00`),
  };
}

function tarea(extra) {
  return {
    id: extra.id || 't',
    titulo: extra.titulo || 'Tarea',
    tipo: extra.tipo || 'repaso',
    asignaturaId: extra.asignaturaId || null,
    fecha: extra.fecha,
    hora: extra.hora === undefined ? null : extra.hora,
    duracionMin: extra.duracionMin || 60,
    prioridad: extra.prioridad || 3,
    hecha: Boolean(extra.hecha),
    enPanel: Boolean(extra.enPanel),
    panelFila: extra.panelFila || 1,
  };
}

test('colocaPendientes pone una tarea sin hora en su dia', () => {
  const eventos = [evento(LUNES, '09:00', 120)];
  const tareas = [tarea({ id: 'a', fecha: LUNES, duracionMin: 60 })];
  const r = planificador.colocarPendientes({ ahora, eventos, tareas, rellenar: false, horizonteDias: 0 });
  assert.strictEqual(r.colocadas.length, 1);
  assert.strictEqual(r.colocadas[0].fecha, LUNES);
  // 8:00 (antes de la 1a clase) y 9:00-11:00 (clase) quedan fuera: el primer hueco es 11:00.
  assert.strictEqual(r.colocadas[0].hora, '11:00');
  assert.deepStrictEqual(r.sinColocar, []);
  assert.deepStrictEqual(r.generadas, []);
});

test('colocaPendientes respeta las tareas esperando en el panel', () => {
  const eventos = [evento(LUNES, '09:00', 120)];
  const tareas = [
    tarea({ id: 'panel', fecha: null, duracionMin: 60, enPanel: true, panelFila: 1 }),
    tarea({ id: 'normal', fecha: LUNES, duracionMin: 60 }),
  ];
  const r = planificador.colocarPendientes({ ahora, eventos, tareas, rellenar: false, horizonteDias: 0 });
  assert.deepStrictEqual(r.colocadas.map((c) => c.id), ['normal']);
  assert.deepStrictEqual(r.sinColocar, []);
});

test('colocaPendientes no usa la hora anterior a la primera clase', () => {
  const eventos = [evento(LUNES, '09:00', 60)];
  const tareas = [tarea({ id: 'a', fecha: LUNES, duracionMin: 60 })];
  const r = planificador.colocarPendientes({ ahora, eventos, tareas, rellenar: false, horizonteDias: 0 });
  assert.strictEqual(r.colocadas.length, 1);
  assert.notStrictEqual(r.colocadas[0].hora, '08:00');
  assert.notStrictEqual(r.colocadas[0].hora, '08:30');
  // La clase ocupa 9:00-10:00, asi que la tarea va despues.
  assert.strictEqual(r.colocadas[0].hora, '10:00');
});

test('colocaPendientes deja libre el descanso de comer', () => {
  // Clase de 12:00 a 16:00: tapa toda la franja de comer (13:00-16:00) y no
  // queda ninguna hora contigua libre, asi que la tarea no se puede colocar.
  const eventos = [evento(LUNES, '12:00', 240)];
  const tareas = [tarea({ id: 'a', fecha: LUNES, duracionMin: 60 })];
  const r = planificador.colocarPendientes({ ahora, eventos, tareas, rellenar: false, horizonteDias: 0 });
  assert.deepStrictEqual(r.colocadas, []);
  assert.strictEqual(r.sinColocar.length, 1);
});

test('colocaPendientes respeta el maximo de horas de estudio al dia', () => {
  const tareas = [
    tarea({ id: 'fija', fecha: LUNES, hora: '08:00', duracionMin: 120 }),
    tarea({ id: 'suelta', fecha: LUNES, duracionMin: 90 }),
  ];
  const r = planificador.colocarPendientes({ ahora, tareas, rellenar: false, horizonteDias: 0 });
  // 2 h ya colocadas + 1,5 h se pasarian del tope de 3 h: la suelta no cabe.
  assert.deepStrictEqual(r.colocadas, []);
  assert.strictEqual(r.sinColocar.length, 1);
  assert.strictEqual(r.sinColocar[0].id, 'suelta');
});

test('colocarPendientes con rellenar genera sesiones hasta el tope', () => {
  const eventos = [evento(LUNES, '09:00', 120)];
  const tareas = [tarea({ id: 'a', fecha: LUNES, duracionMin: 60, asignaturaId: 'eda1' })];
  const r = planificador.colocarPendientes({
    ahora,
    eventos,
    tareas,
    rellenar: true,
    horizonteDias: 0,
    minutosSesion: 60,
    topeHorasDia: 3,
  });
  assert.strictEqual(r.colocadas.length, 1);
  assert.strictEqual(r.colocadas[0].hora, '11:00');
  // Tras colocar 1 h, caben dos sesiones de 1 h mas hasta llegar a las 3 h.
  assert.strictEqual(r.generadas.length, 2);
  assert.ok(r.generadas.every((g) => g.fecha === LUNES && g.duracionMin === 60));
  assert.ok(r.generadas.every((g) => g.asignaturaId === 'eda1'));
});

test('colocaPendientes deja sinColocar si no cabe en el horizonte', () => {
  // Un dia tapado de 8:00 a 21:00 no deja hueco para nada.
  const eventos = [evento(LUNES, '08:00', 780)];
  const tareas = [tarea({ id: 'a', fecha: LUNES, duracionMin: 60 })];
  const r = planificador.colocarPendientes({ ahora, eventos, tareas, rellenar: false, horizonteDias: 0 });
  assert.deepStrictEqual(r.colocadas, []);
  assert.strictEqual(r.sinColocar.length, 1);
});

test('colocaPendientes coloca una tarea apuntada mas alla del horizonte', () => {
  // El horizonte se cuenta desde la propia tarea, no desde hoy: un repaso de la
  // semilla apuntado para dentro de dos meses debe colocarse en su dia.
  const FUTURO = '2026-11-16';
  const eventos = [evento(FUTURO, '09:00', 120)];
  const tareas = [tarea({ id: 'a', fecha: FUTURO, duracionMin: 60 })];
  const r = planificador.colocarPendientes({ ahora, eventos, tareas, rellenar: false, horizonteDias: 30 });
  assert.strictEqual(r.colocadas.length, 1);
  assert.strictEqual(r.colocadas[0].fecha, FUTURO);
  assert.strictEqual(r.colocadas[0].hora, '11:00');
  assert.deepStrictEqual(r.sinColocar, []);
});
