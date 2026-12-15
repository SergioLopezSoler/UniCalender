'use strict';

// Tests de planificarSemanas: la funcion pura que genera las sesiones de
// estudio necesarias para que cada semana llegue a la meta de horas contando
// las clases, de hoy a la semana de los examenes. Se prueba con fechas y horas
// fijas (lunes 2026-03-02, Madrid) para que no dependa del dia real.

const test = require('node:test');
const assert = require('node:assert');

const planificador = require('../server/planificador');

const LUNES = '2026-03-02';
const DOMINGO = '2026-03-08';
const ahora = Date.parse('2026-03-02T08:00:00Z');

const aMin = planificador.aMinutos;
const aHora = planificador.aHora;

/** Evento de clase en fecha y hora locales de Madrid, en milisegundos. */
function clase(clave, hora, duracionMin) {
  return {
    tipo: 'clase',
    asignaturaId: 'arq',
    inicio: Date.parse(`${clave}T${hora}:00+01:00`),
    fin: Date.parse(`${clave}T${aHora(aMin(hora) + duracionMin)}:00+01:00`),
  };
}

/** Minutos de estudio colocados por fecha. */
function minutosPorDia(sesiones) {
  const mapa = new Map();
  for (const s of sesiones) mapa.set(s.fecha, (mapa.get(s.fecha) || 0) + s.duracionMin);
  return mapa;
}

test('planificarSemanas rellena la semana hasta la meta contando las clases', () => {
  // De lunes a viernes, 6 h de clase al dia = 30 h. Con meta de 50 h, faltan 20.
  const eventos = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06']
    .map((d) => clase(d, '09:00', 360));
  const r = planificador.planificarSemanas({
    ahora,
    metaHorasSemana: 50,
    hasta: DOMINGO,
    eventos,
    topeHorasDia: 5,
  });

  assert.strictEqual(r.semanas.length, 1);
  assert.strictEqual(r.semanas[0].lunes, LUNES);
  assert.strictEqual(r.semanas[0].minutosClase, 1800);
  assert.strictEqual(r.semanas[0].minutosObjetivo, 3000);
  assert.strictEqual(r.semanas[0].minutosFaltan, 1200);
  assert.ok(r.semanas[0].alcanzada, 'la semana debe llegar a la meta');
  assert.ok(r.semanas[0].minutosColocados >= 1200 - 90);
  assert.ok(r.sesiones.length >= 8);
  // Todas dentro de la ventana y sin salirse de la semana.
  for (const s of r.sesiones) {
    assert.ok(s.fecha >= LUNES && s.fecha <= DOMINGO);
    assert.ok(aMin(s.hora) >= planificador.VENTANA_INICIO);
    assert.ok(aMin(s.hora) + s.duracionMin <= planificador.VENTANA_FIN);
  }
});

test('planificarSemanas deja el fin de semana mas ligero', () => {
  const eventos = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06']
    .map((d) => clase(d, '09:00', 360));
  const r = planificador.planificarSemanas({ ahora, metaHorasSemana: 50, hasta: DOMINGO, eventos });

  const porDia = minutosPorDia(r.sesiones);
  const finde = (porDia.get('2026-03-07') || 0) + (porDia.get('2026-03-08') || 0);
  const entreSemana = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06']
    .reduce((t, d) => t + (porDia.get(d) || 0), 0);
  assert.ok(entreSemana > 0);
  assert.ok(finde < entreSemana, `finde (${finde}) debe ser mas ligero que entre semana (${entreSemana})`);
});

test('planificarSemanas no toca el dia del examen ni su vispera', () => {
  const eventos = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06']
    .map((d) => clase(d, '09:00', 360));
  const r = planificador.planificarSemanas({
    ahora,
    metaHorasSemana: 50,
    hasta: DOMINGO,
    eventos,
    fechasExamen: ['2026-03-05'],
  });
  assert.ok(r.sesiones.length > 0);
  assert.ok(!r.sesiones.some((s) => s.fecha === '2026-03-05'), 'nada el dia del examen');
  assert.ok(!r.sesiones.some((s) => s.fecha === '2026-03-04'), 'nada la vispera');
});

test('planificarSemanas sin clases pone 2 h por la tarde cada dia', () => {
  const r = planificador.planificarSemanas({ ahora, metaHorasSemana: 50, hasta: DOMINGO });
  assert.strictEqual(r.semanas[0].sinClase, true);
  assert.strictEqual(r.sesiones.length, 7, 'una sesion por dia de la semana');
  assert.ok(r.sesiones.every((s) => s.duracionMin === planificador.SIN_CLASE_MIN));
  assert.ok(r.sesiones.every((s) => aMin(s.hora) >= planificador.TARDE_INICIO), 'todas por la tarde');
  assert.strictEqual(r.semanas[0].alcanzada, true);
});

test('planificarSemanas deja libres las mananas de los domingos', () => {
  const eventos = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06']
    .map((d) => clase(d, '09:00', 360));
  const r = planificador.planificarSemanas({ ahora, metaHorasSemana: 60, hasta: DOMINGO, eventos });
  const domingo = r.sesiones.filter((s) => s.fecha === '2026-03-08');
  assert.ok(domingo.length >= 1, 'el domingo tambien estudia');
  assert.ok(domingo.every((s) => aMin(s.hora) >= planificador.TARDE_INICIO), 'pero no por la manana');
});

test('planificarSemanas asigna una asignatura a cada sesion, rotando', () => {
  const eventos = ['2026-03-02', '2026-03-03'].map((d) => clase(d, '09:00', 120));
  const tareas = [
    { tipo: 'examen', asignaturaId: 'eda1', fecha: '2026-03-10' },
    { tipo: 'examen', asignaturaId: 'so', fecha: '2026-03-12' },
  ];
  const r = planificador.planificarSemanas({ ahora, metaHorasSemana: 50, hasta: '2026-03-15', eventos, tareas });
  assert.ok(r.sesiones.length > 0);
  assert.ok(r.sesiones.every((s) => s.asignaturaId), 'ninguna sesion se queda sin asignatura');
  const asignadas = new Set(r.sesiones.map((s) => s.asignaturaId));
  assert.deepStrictEqual([...asignadas].sort(), ['eda1', 'so']);
});

test('planificarSemanas ignora las sesiones de un plan anterior', () => {
  const eventos = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06'].map((d) => clase(d, '09:00', 360));
  const base = planificador.planificarSemanas({ ahora, metaHorasSemana: 50, hasta: DOMINGO, eventos });
  const previas = base.sesiones.map((s) => ({ tipo: 'repaso', planSemanal: true, fecha: s.fecha, hora: s.hora, duracionMin: s.duracionMin }));
  const otra = planificador.planificarSemanas({ ahora, metaHorasSemana: 50, hasta: DOMINGO, eventos, tareas: previas });
  assert.deepStrictEqual(otra.sesiones, base.sesiones, 'recalcular no se come las sesiones anteriores');
});

test('planificarSemanas es determinista e irregular', () => {
  const opciones = { ahora, metaHorasSemana: 20, hasta: DOMINGO, eventos: [clase(LUNES, '09:00', 240)] };
  const a = planificador.planificarSemanas(opciones);
  const b = planificador.planificarSemanas(opciones);
  assert.deepStrictEqual(a.sesiones, b.sesiones);

  const porDia = minutosPorDia(a.sesiones);
  // Irregular: los dias no cargan todos lo mismo.
  assert.ok(new Set([...porDia.values()]).size > 1);
});

test('planificarSemanas respeta el tope de horas de estudio al dia', () => {
  const eventos = [clase(LUNES, '09:00', 360)];
  const r = planificador.planificarSemanas({
    ahora,
    metaHorasSemana: 100,
    hasta: DOMINGO,
    eventos,
    topeHorasDia: 2,
    minutosSesion: 60,
  });
  assert.strictEqual(r.semanas[0].sinClase, false);
  const porDia = minutosPorDia(r.sesiones);
  for (const [, min] of porDia) assert.ok(min <= 120, `un dia pasa del tope: ${min}`);
  // Con 7 dias x 2 h no se llega a 100 h: la semana queda sin alcanzar.
  assert.strictEqual(r.semanas[0].alcanzada, false);
});

test('planificarSemanas no pasa de la fecha final indicada', () => {
  const eventos = [clase(LUNES, '09:00', 360), clase('2026-03-03', '09:00', 360)];
  const r = planificador.planificarSemanas({ ahora, metaHorasSemana: 50, hasta: '2026-03-05', eventos });
  assert.strictEqual(r.semanas.length, 1);
  assert.ok(r.sesiones.every((s) => s.fecha <= '2026-03-05'));
});

test('planificarSemanas exige una meta de horas', () => {
  assert.throws(() => planificador.planificarSemanas({ ahora, hasta: DOMINGO }), /meta de horas/);
});

test('planificarSemanas exige un examen si no se le da fecha final', () => {
  assert.throws(() => planificador.planificarSemanas({ ahora, metaHorasSemana: 50 }), /examen/);
});

test('planificarSemanas usa el ultimo examen proximo como fecha final', () => {
  const r = planificador.planificarSemanas({
    ahora,
    metaHorasSemana: 50,
    fechasExamen: ['2026-03-05', '2026-03-19'],
  });
  assert.strictEqual(r.hasta, '2026-03-19');
  // Dos semanas (la del 2 y la del 16), la del examen final incluida.
  assert.strictEqual(r.semanas.length, 3);
});
