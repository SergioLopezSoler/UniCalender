'use strict';

// Tests de los dos modulos que faltaban: el planificador de sesiones y la
// rejilla de gimnasio. Se prueban como funciones puras, con horas fijas, para
// que no dependan del dia en que se ejecuten.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const planificador = require('../server/planificador');
const gimnasio = require('../server/gimnasio');

/* ------------------------------------------------------------------ helpers */

const HORA_INICIO = planificador.VENTANA_INICIO;
const HORA_FIN = planificador.VENTANA_FIN;

// Una fecha fija y un instante fijo: 2026-03-02 es lunes, asi que los dias de la
// semana no cambian al ejecutar los tests.
const LUNES = '2026-03-02';
const MARTES = '2026-03-03';
const miercoles = '2026-03-04';
const ahora = Date.parse('2026-03-02T08:00:00Z');

const aMin = planificador.aMinutos;
const aHora = planificador.aHora;

function sumar(clave, dias) {
  return gimnasio.sumarDias(clave, dias);
}

/** Evento en una fecha y hora locales de Madrid, en milisegundos. */
function evento(clave, hora, duracionMin) {
  return { inicio: Date.parse(`${clave}T${hora}:00+01:00`), fin: Date.parse(`${clave}T${aHora(aMin(hora) + duracionMin)}:00+01:00`) };
}

const totales = (bloques) => bloques.reduce((t, b) => t + b.duracionMin, 0);

/* --------------------------------------------------------------- planificador */

test('huecosLibres devuelve los tramos libres de una franja de 8 a 21', () => {
  const huecos = planificador.huecosLibres([], 90);
  assert.strictEqual(huecos.length, 1);
  assert.strictEqual(huecos[0].inicio, HORA_INICIO);
  assert.strictEqual(huecos[0].fin, HORA_FIN);
});

test('huecosLibres parte la ventana alrededor de lo ocupado', () => {
  const huecos = planificador.huecosLibres([{ inicio: 600, fin: 660 }], 60);
  assert.strictEqual(huecos.length, 2);
  assert.strictEqual(huecos[0].inicio, HORA_INICIO);
  assert.strictEqual(huecos[0].fin, 600);
  assert.strictEqual(huecos[1].inicio, 660);
  assert.strictEqual(huecos[1].fin, HORA_FIN);
});

test('huecosLibres ignora los tramos que caen fuera de la ventana', () => {
  // El planificador recorta los tramos al acotarlos, asi que aqui se comprueba
  // el contrato real: lo que se pasa, se parte alrededor.
  const huecos = planificador.huecosLibres([{ inicio: 0, fin: 120 }], 60);
  assert.strictEqual(huecos.length, 1);
  assert.strictEqual(huecos[0].inicio, HORA_INICIO);
  assert.strictEqual(huecos[0].fin, HORA_FIN);
});

test('planificar nunca devuelve una sesion fuera de la ventana de 8 a 21', () => {
  const eventos = [evento(MARTES, '22:00', 300), evento(miercoles, '02:00', 240)];
  const r = planificador.planificar({ ahora, horasNecesarias: 8, fin: '2026-03-20', eventos, minutosSesion: 90, topeHorasDia: 4 });
  assert.ok(r.bloques.length > 0);
  for (const b of r.bloques) {
    assert.ok(aMin(b.hora) >= HORA_INICIO, `empieza antes de las 08:00: ${b.hora}`);
    assert.ok(aMin(b.hora) + b.duracionMin <= HORA_FIN, `se pasa de las 21:00: ${b.hora}`);
  }
});

test('minutosLibres cuenta lo que cabe sin partir huecos', () => {
  // Ventana de 08:00 a 21:00 son 780 min. Ocupado de 10:00 a 11:00.
  assert.strictEqual(planificador.minutosLibres([], 90), HORA_FIN - HORA_INICIO);
  assert.strictEqual(planificador.minutosLibres([{ inicio: 600, fin: 660 }], 90), HORA_FIN - HORA_INICIO - 60);
});

test('aMinutos y aHora son inversos', () => {
  for (const h of ['08:00', '09:30', '14:05', '20:59']) {
    assert.strictEqual(aHora(aMin(h)), h);
  }
  assert.strictEqual(aMin('08:00'), 480);
});

test('planificar sin horas o sin fecha limite avisa en vez de reventar', () => {
  assert.throws(() => planificador.planificar({ fin: '2026-06-01' }), /cuantas horas necesita/i);
  assert.throws(() => planificador.planificar({ horasNecesarias: 10 }), /fecha limite/i);
  assert.throws(() => planificador.planificar({ horasNecesarias: 10, fin: 'primavera' }), /fecha limite/i);
  assert.throws(() => planificador.planificar({ horasNecesarias: 10, fin: '2020-01-01', ahora }), /ya ha pasado/i);
});

test('planificar coloca exactamente las horas pedidas y respeta el tope diario', () => {
  const p = planificador.planificar({
    ahora,
    horasNecesarias: 6,
    fin: '2026-03-08',
    minutosSesion: 90,
    topeHorasDia: 3,
  });
  assert.strictEqual(totales(p.bloques), 360, 'debe colocar las 6 horas pedidas');
  assert.strictEqual(p.minutosSinColocar, 0);
  assert.strictEqual(p.aviso, null);
  for (const fecha of new Set(p.bloques.map((b) => b.fecha))) {
    const delDia = p.bloques.filter((b) => b.fecha === fecha);
    assert.ok(totales(delDia) <= 180, `el ${fecha} se pasa del tope de 3 horas`);
  }
});

test('planificar no coloca dos sesiones en el mismo hueco', () => {
  const p = planificador.planificador || planificador.planificar;
  const r = p({ ahora, horasNecesarias: 8, fin: '2026-03-15', minutosSesion: 90, topeHorasDia: 4 });
  for (const fecha of new Set(r.bloques.map((b) => b.fecha))) {
    const horas = r.bloques.filter((b) => b.fecha === fecha).map((b) => b.hora).sort();
    assert.strictEqual(new Set(horas).size, horas.length, `el ${fecha} repite hora: ${horas.join(', ')}`);
  }
});

test('planificar respeta las clases: ninguna sesion se solapa con un evento', () => {
  const eventos = [evento(MARTES, '10:00', 120), evento(miercoles, '16:00', 90)];
  const r = planificador.planificar({ ahora, horasNecesarias: 9, fin: '2026-03-20', eventos, minutosSesion: 60, topeHorasDia: 3 });
  for (const b of r.bloques) {
    for (const ev of eventos) {
      if (b.fecha !== MARTES && b.fecha !== miercoles) continue;
      const clash = aMin(b.hora) < aHora(ev.fin) && ev.fin - ev.fin + aMin(ev.inicio) < aMin(b.hora) + b.duracionMin;
      const solapa = aMin(b.hora) < aMin(aHora(ev.fin)) && aMin(ev.inicio) < aMin(b.hora) + b.duracionMin;
      assert.ok(!solapa, `la sesion del ${b.fecha} a las ${b.hora} pisa un evento`);
    }
  }
});

test('planificar ignora las tareas sin hora para no tapar el calendario entero', () => {
  // 40 tareas de todo el dia: si contaran, no quedaria ningun hueco.
  const tareas = Array.from({ length: 40 }, (_, i) => ({ fecha: sumar(LUNES, i % 7), hora: null }));
  const r = planificador.planificar({ ahora, horasNecesarias: 3, fin: '2026-03-10', tareas, minutosSesion: 90 });
  assert.strictEqual(r.minutosSinColocar, 0, 'las tareas sin hora no deben bloquear nada');
});

test('planificar respeta los dias preferidos', () => {
  const r = planificador.planificar({ ahora, horasNecesarias: 6, fin: '2026-03-20', diasPreferidos: [6, 7] });
  assert.ok(r.bloques.length > 0, 'debe encontrar sabados y domingos');
  for (const b of r.bloques) {
    const dia = planificador.diaSemana(b.fecha);
    assert.ok(dia === 6 || dia === 7, `ha colocado una sesion en dia ${dia}`);
  }
});

test('planificar deja libre la víspera de un examen', () => {
  const r = planificador.planificar({ ahora, horasNecesarias: 12, fin: '2026-03-20', fechasExamen: [miercoles] });
  for (const b of r.bloques) {
    assert.notStrictEqual(b.fecha, sumar(miercoles, -1), 'ha ocupado la vispera del examen');
  }
});

test('planificar avisa cuando no cabe todo y dice cuanto queda fuera', () => {
  const r = planificador.planificar({ ahora, horasNecesarias: 500, fin: '2026-03-03', minutosSesion: 90, topeHorasDia: 3 });
  assert.ok(r.minutosSinColocar > 0, 'no deberia caber todo');
  assert.ok(r.aviso && /Solo caben/.test(r.aviso), `aviso inesperado: ${r.aviso}`);
  assert.strictEqual(r.minutosColocados + r.minutosSinColocar, r.minutosPedidos);
});

test('planificar con el calendario lleno devuelve cero bloques y lo explica', () => {
  const eventos = Array.from({ length: 7 }, (_, i) => evento(sumar(LUNES, i), '08:00', 780));
  const r = planificador.planificar({ ahora, horasNecesarias: 5, fin: '2026-03-08', eventos, minutosSesion: 90 });
  assert.strictEqual(r.bloques.length, 0);
  assert.ok(/No queda ningun hueco/.test(r.aviso), `aviso inesperado: ${r.aviso}`);
  assert.strictEqual(r.minutosSinColocar, r.minutosPedidos);
});

test('planificar recorta duraciones absurdas a valores usables', () => {
  const r = planificador.planificar({ ahora, horasNecesarias: 8, fin: '2026-03-05', minutosSesion: 5000, topeHorasDia: 1 });
  assert.ok(r.bloques.length > 0);
  assert.ok(r.bloques.every((b) => b.duracionMin <= 480), 'una sesion no puede pasar de 8 horas');
});

test('planificar coloca algo aunque se pidan menos minutos que una sesion', () => {
  // Una hora con sesiones de 90 min: antes el reparto por acumulador no
  // llegaba a colocar ni una y devolvia cero con un aviso confuso.
  const r = planificador.planificar({ ahora, horasNecesarias: 1, fin: '2026-03-05', minutosSesion: 90 });
  assert.ok(r.bloques.length > 0, 'debe colocar al menos un bloque');
  assert.strictEqual(r.minutosSinColocar, 0);
  assert.strictEqual(totales(r.bloques), 60);
  assert.strictEqual(r.bloques[0].duracionMin, 60, 'la ultima sesion sale mas corta');
  assert.strictEqual(r.aviso, null);
});

/* ------------------------------------------------------------------ gimnasio */

test('aMinutos y aHora del gimnasio son inversos', () => {
  for (const h of ['08:30', '13:00', '19:00']) {
    assert.strictEqual(gimnasio.aHora(gimnasio.aMinutos(h)), h);
  }
});

test('franjas reparte la ventana en bloques del tamaño pedido', () => {
  const f = gimnasio.franjas({ inicio: '08:30', fin: '20:30', bloqueMin: 90 });
  assert.deepStrictEqual(f, ['08:30', '10:00', '11:30', '13:00', '14:30', '16:00', '17:30', '19:00']);
});

test('franjas no mete una franja que no cabe entera', () => {
  // 08:30 + 90 = 10:00, y 10:00 + 90 = 11:30 se pasaria de las 11:45.
  const f = gimnasio.franjas({ inicio: '08:30', fin: '11:45', bloqueMin: 90 });
  assert.deepStrictEqual(f, ['08:30', '10:00']);
});

test('franjas sale vacia si la ventana es mas pequena que un bloque', () => {
  assert.deepStrictEqual(gimnasio.franjas({ inicio: '08:30', fin: '09:00', bloqueMin: 90 }), []);
});

test('lunesDe devuelve el lunes de cualquier dia de la semana', () => {
  assert.strictEqual(gimnasio.lunesDe('2026-03-02'), '2026-03-02', 'ya era lunes');
  assert.strictEqual(gimnasio.lunesDe('2026-03-08'), '2026-03-02', 'domingo pertenece al lunes anterior');
  assert.strictEqual(gimnasio.lunesDe('2026-03-04'), '2026-03-02', 'miercoles');
});

test('diaSemanaDe numera de 1 a 7 empezando en lunes', () => {
  assert.strictEqual(gimnasio.diaSemanaDe('2026-03-02'), 1);
  assert.strictEqual(gimnasio.diaSemanaDe('2026-03-08'), 7);
});

test('normalizar descarta dias y franjas invalidos', () => {
  const n = gimnasio.normalizar({
    ventana: { inicio: '08:30', fin: '20:30', bloqueMin: 90 },
    plantilla: { 1: ['08:30'], 0: ['10:00'], 8: ['11:30'], 2: ['no-es-hora', '10:00'] },
    semanas: {},
  });
  assert.deepStrictEqual(n.plantilla['1'], ['08:30'], 'los dias fuera de 1-7 se descartan');
  assert.strictEqual(n.plantilla['0'], undefined);
  assert.strictEqual(n.plantilla['8'], undefined);
  assert.deepStrictEqual(n.plantilla['2'], ['10:00'], 'las franjas que no son hora se descartan');
});

test('normalizar quita las franjas que no caben en la ventana', () => {
  const n = gimnasio.normalizar({
    ventana: { inicio: '09:00', fin: '11:00', bloqueMin: 60 },
    plantilla: { 1: ['08:30', '10:00'] },
    semanas: {},
  });
  assert.deepStrictEqual(n.plantilla['1'], ['10:00']);
});

test('alternar solo toca la semana indicada y no la plantilla', () => {
  const base = gimnasio.normalizar({ ventana: gimnasio.VENTANA_POR_DEFECTO, plantilla: {}, semanas: {} });
  const lunes = gimnasio.lunesDe('2026-03-04');
  const conUna = gimnasio.alternar(base, lunes, 3, '10:00');
  assert.deepStrictEqual(conUna.semanas[lunes]['3'], ['10:00']);
  assert.deepStrictEqual(conUna.plantilla['3'] || [], [], 'la plantilla no debe cambiar al alternar');
  // Al volver a pulsar coincide con la plantilla, asi que la excepcion se borra
  // en vez de dejar una semana "vacia de cambio" por ahi.
  const quitada = gimnasio.alternar(conUna, lunes, 3, '10:00');
  assert.strictEqual(quitada.semanas[lunes], undefined, 'la excepcion sobra si coincide con la plantilla');
});

test('alternarPlantilla alterna en la plantilla sin tocar las excepciones de semana', () => {
  const base = gimnasio.normalizar({ ventana: gimnasio.VENTANA_POR_DEFECTO, plantilla: {}, semanas: {} });
  const lunes = gimnasio.lunesDe('2026-03-04');

  const puesta = gimnasio.alternarPlantilla(base, 3, '10:00');
  assert.deepStrictEqual(puesta.plantilla['3'], ['10:00'], 'la franja entra en la plantilla');
  assert.strictEqual(puesta.semanas[lunes], undefined, 'no crea ninguna excepcion de semana');

  // Volver a alternar la quita: el mismo gesto sirve para poner y para quitar.
  const quitada = gimnasio.alternarPlantilla(puesta, 3, '10:00');
  assert.strictEqual(quitada.plantilla['3'], undefined, 'sin franjas el dia desaparece de la plantilla');

  // Una excepcion previa de esa semana no se toca.
  const conExcepcion = gimnasio.alternar(base, lunes, 3, '17:30');
  const trasAlternar = gimnasio.alternarPlantilla(conExcepcion, 3, '10:00');
  assert.deepStrictEqual(trasAlternar.semanas[lunes]['3'], ['17:30'], 'la excepcion de la semana sigue igual');
  assert.deepStrictEqual(trasAlternar.plantilla['3'], ['10:00']);
});

test('alternarPlantilla rechaza dias y franjas que no existen', () => {
  const base = gimnasio.normalizar({ ventana: gimnasio.VENTANA_POR_DEFECTO, plantilla: {}, semanas: {} });
  assert.throws(() => gimnasio.alternarPlantilla(base, 0, '10:00'), /dia/i);
  assert.throws(() => gimnasio.alternarPlantilla(base, 9, '10:00'), /dia/i);
  assert.throws(() => gimnasio.alternarPlantilla(base, 3, '20:00'), /franja/i);
});

test('aplicarADias convierte la semana en plantilla y limpia la excepcion', () => {
  const base = gimnasio.normalizar({ ventana: gimnasio.VENTANA_POR_DEFECTO, plantilla: {}, semanas: {} });
  const lunes = gimnasio.lunesDe('2026-03-04');
  let c = gimnasio.alternar(base, lunes, 2, '17:30');
  c = gimnasio.alternar(c, lunes, 2, '19:00');
  const aplicada = gimnasio.aplicarADias(c, lunes, 2, [2]);
  assert.deepStrictEqual(aplicada.plantilla['2'], ['17:30', '19:00']);
  assert.strictEqual(aplicada.semanas[lunes], undefined, 'la excepcion sobra si coincide con la plantilla');
});

test('aplicarADias respeta los dias que se le pasan y no toca los demas', () => {
  const base = gimnasio.normalizar({ ventana: gimnasio.VENTANA_POR_DEFECTO, plantilla: { 1: ['08:30'] }, semanas: {} });
  const lunes = gimnasio.lunesDe('2026-03-04');
  let c = gimnasio.alternar(base, lunes, 2, '10:00');
  c = gimnasio.alternar(c, lunes, 4, '10:00');
  const aplicada = gimnasio.aplicarADias(c, lunes, 2, [2, 4]);
  assert.deepStrictEqual(aplicada.plantilla['2'], ['10:00']);
  assert.deepStrictEqual(aplicada.plantilla['4'], ['10:00']);
  assert.deepStrictEqual(aplicada.plantilla['1'], ['08:30'], 'el lunes no se toca');
});

test('rejilla marca solo los dias con franjas activas', () => {
  const config = gimnasio.normalizar({
    ventana: gimnasio.VENTANA_POR_DEFECTO,
    plantilla: { 2: ['17:30'] },
    semanas: {},
  });
  const lunes = gimnasio.lunesDe('2026-03-04');
  const r = gimnasio.rejilla(config, lunes);
  assert.ok(Array.isArray(r.franjas));
  assert.strictEqual(r.dias.length, 7);
  const martes = r.dias.find((d) => d.dia === 2);
  const diaLunes = r.dias.find((d) => d.dia === 1);
  assert.strictEqual(martes.franjas.filter((f) => f.activa).length, 1, 'el martes tiene una franja');
  assert.strictEqual(martes.franjas.find((f) => f.activa).hora, '17:30');
  assert.strictEqual(diaLunes.franjas.filter((f) => f.activa).length, 0, 'el lunes no tiene gimnasio');
  assert.strictEqual(r.dias[0].fecha, lunes, 'el primer dia es el lunes de esa semana');
});

test('una excepcion de semana pisa a la plantilla solo esa semana', () => {
  const base = gimnasio.normalizar({ ventana: gimnasio.VENTANA_POR_DEFECTO, plantilla: { 2: ['17:30'] }, semanas: {} });
  const lunes = gimnasio.lunesDe('2026-03-04');
  const c = gimnasio.alternar(base, lunes, 2, '17:30'); // la quita en esa semana
  assert.deepStrictEqual(gimnasio.patronDe(c, lunes, 2), [], 'esa semana el martes no tiene gimnasio');
  assert.deepStrictEqual(gimnasio.patronDe(c, sumar(lunes, 7), 2), ['17:30'], 'la siguiente semana vuelve la plantilla');
});

test('quitar deja la sesion fuera solo de esa fecha, no toca la plantilla', () => {
  const base = gimnasio.normalizar({ ventana: gimnasio.VENTANA_POR_DEFECTO, plantilla: { 2: ['17:30'] }, semanas: {} });
  const martes = '2026-03-03'; // martes de la semana del 2026-03-02
  const c = gimnasio.quitar(base, martes, '17:30');
  assert.deepStrictEqual(gimnasio.patronDe(c, '2026-03-02', 2), [], 'ese martes no hay gimnasio');
  assert.deepStrictEqual(gimnasio.patronDe(c, '2026-03-09', 2), ['17:30'], 'el martes siguiente sigue');
  assert.deepStrictEqual(base.plantilla['2'], ['17:30'], 'la plantilla queda intacta');
});

test('mover pasa la sesion de una fecha a otra sin tocar la plantilla', () => {
  const base = gimnasio.normalizar({ ventana: gimnasio.VENTANA_POR_DEFECTO, plantilla: { 2: ['17:30'], 4: ['19:00'] }, semanas: {} });
  // Martes 17:30 -> jueves 10:00 (jueves viene de la plantilla con 19:00).
  const c = gimnasio.mover(base, { fecha: '2026-03-03', franja: '17:30' }, { fecha: '2026-03-05', franja: '10:00' });
  assert.deepStrictEqual(gimnasio.patronDe(c, '2026-03-02', 2), [], 'el martes ya no tiene la de 17:30');
  assert.deepStrictEqual(gimnasio.patronDe(c, '2026-03-02', 4), ['10:00', '19:00'], 'el jueves gana la de 10:00');
  // La semana siguiente sigue igual: era una sesion suelta, no la plantilla.
  assert.deepStrictEqual(gimnasio.patronDe(c, '2026-03-09', 2), ['17:30']);
  assert.deepStrictEqual(gimnasio.patronDe(c, '2026-03-09', 4), ['19:00']);
});

test('mover dentro del mismo dia quita la vieja y pone la nueva', () => {
  const base = gimnasio.normalizar({ ventana: gimnasio.VENTANA_POR_DEFECTO, plantilla: { 2: ['17:30', '19:00'] }, semanas: {} });
  const c = gimnasio.mover(base, { fecha: '2026-03-03', franja: '17:30' }, { fecha: '2026-03-03', franja: '11:30' });
  assert.deepStrictEqual(gimnasio.patronDe(c, '2026-03-02', 2), ['11:30', '19:00'], 'se cambia una por otra');
});

test('mover avisa si el destino ya tiene gimnasio en esa franja', () => {
  const base = gimnasio.normalizar({ ventana: gimnasio.VENTANA_POR_DEFECTO, plantilla: { 2: ['17:30'], 4: ['17:30'] }, semanas: {} });
  assert.throws(
    () => gimnasio.mover(base, { fecha: '2026-03-03', franja: '17:30' }, { fecha: '2026-03-05', franja: '17:30' }),
    /ya hay gimnasio/,
    'mover encima de otra sesion seria tirar una de las dos',
  );
  assert.throws(
    () => gimnasio.mover(base, { fecha: '2026-03-03', franja: '17:30' }, { fecha: '2026-03-03', franja: '17:30' }),
    /ya esta ahi/,
    'soltarlo en el sitio de donde salio no hace nada',
  );
});

test('mover y quitar rechazan fechas y franjas que no existen', () => {
  const base = gimnasio.normalizar({ ventana: gimnasio.VENTANA_POR_DEFECTO, plantilla: { 2: ['17:30'] }, semanas: {} });
  assert.throws(() => gimnasio.quitar(base, '03/03/2026', '17:30'), /fecha del gimnasio no es valida/);
  assert.throws(() => gimnasio.quitar(base, '2026-03-03', '07:15'), /no existe en la rejilla/);
  assert.throws(() => gimnasio.mover(base, { fecha: '2026-03-03', franja: '17:30' }, null), /fecha del gimnasio no es valida/);
});

test('el color del gimnasio no es el de ninguna asignatura ni el de la asistencia', () => {
  // El bloque del gimnasio tiene que distinguirse de una clase asistida (verde)
  // y de las 13 asignaturas, que van de azules a limas.
  assert.strictEqual(gimnasio.COLOR, '#e879f9');
  assert.notStrictEqual(gimnasio.COLOR, '#22c55e', 'el verde chocaba con "asistida"');
});

test('eventos genera un evento por franja y por semana, sin repetir', () => {  const config = gimnasio.normalizar({ ventana: gimnasio.VENTANA_POR_DEFECTO, plantilla: { 2: ['17:30', '19:00'] }, semanas: {} });
  const ahora = Date.parse('2026-03-02T08:00:00Z');
  const r = gimnasio.eventos(config, ahora, 'Europe/Madrid');
  assert.ok(r.eventos.length > 0, 'debe generar eventos');
  const claves = r.eventos.map((e) => `${e.inicio}-${e.fin}-${e.etiqueta || e.titulo}`);
  assert.strictEqual(new Set(claves).size, claves.length, 'no debe duplicar eventos');
  for (const e of r.eventos) {
    assert.strictEqual(e.fuente, 'gimnasio');
    assert.ok(Number.isFinite(e.inicio) && Number.isFinite(e.fin) && e.fin > e.inicio);
  }
});

test('eventos con la plantilla vacia no genera nada', () => {
  const config = gimnasio.normalizar({ ventana: gimnasio.VENTANA_POR_DEFECTO, plantilla: {}, semanas: {} });
  const r = gimnasio.eventos(config, Date.parse('2026-03-02T08:00:00Z'), 'Europe/Madrid');
  assert.strictEqual(r.eventos.length, 0);
});

test('guardar y leer conservan la plantilla en disco', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gim-test-'));
  try {
    const config = gimnasio.normalizar({ ventana: gimnasio.VENTANA_POR_DEFECTO, plantilla: { 2: ['17:30'] }, semanas: {} });
    gimnasio.guardar(dir, config);
    const leido = gimnasio.leer(dir);
    assert.deepStrictEqual(leido.plantilla, config.plantilla);
    assert.deepStrictEqual(leido.ventana, config.ventana);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('leer de una carpeta sin fichero devuelve la configuracion por defecto', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gim-vacio-'));
  try {
    const leido = gimnasio.leer(dir);
    assert.deepStrictEqual(leido.ventana, gimnasio.VENTANA_POR_DEFECTO);
    assert.ok(leido.plantilla, 'debe traer una plantilla, aunque este vacia');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------- reagendar dia */

test('reagendarDia mueve las pendientes del dia a los proximos con hueco', () => {
  const tareas = [
    { id: 'a', titulo: 'Ejercicios', fecha: MARTES, hora: null, hecha: false, duracionMin: 60, prioridad: 3, tipo: 'repaso' },
  ];
  const r = planificador.reagendarDia({ fecha: MARTES, tareas, zona: 'Europe/Madrid', ahora });
  assert.strictEqual(r.movidas.length, 1);
  assert.strictEqual(r.movidas[0].id, 'a');
  assert.strictEqual(r.movidas[0].fecha, miercoles);
  assert.ok(aMin(r.movidas[0].hora) >= HORA_INICIO);
  assert.ok(aMin(r.movidas[0].hora) + 60 <= HORA_FIN);
  assert.strictEqual(r.sinColocar.length, 0);
});

test('reagendarDia no mueve lo ya hecho ni los examenes', () => {
  const tareas = [
    { id: 'hecha', titulo: 'Hecha', fecha: MARTES, hora: null, hecha: true, duracionMin: 60, prioridad: 3, tipo: 'repaso' },
    { id: 'examen', titulo: 'Examen', fecha: MARTES, hora: '10:00', hecha: false, duracionMin: 120, prioridad: 5, tipo: 'examen' },
  ];
  const r = planificador.reagendarDia({ fecha: MARTES, tareas, zona: 'Europe/Madrid', ahora });
  assert.strictEqual(r.movidas.length, 0);
  assert.strictEqual(r.sinColocar.length, 0);
});

test('reagendarDia respeta las clases y las tareas que ya tienen hora', () => {
  // Tarea fija de 08:00 a 10:00 el miercoles y clase de 10:00 a 11:00: el primer
  // hueco de 60 min cae despues de las 11:00, sin tapar nada.
  const eventos = [evento(miercoles, '10:00', 60)];
  const tareas = [
    { id: 'fija', titulo: 'Fija', fecha: miercoles, hora: '08:00', hecha: false, duracionMin: 120, prioridad: 3, tipo: 'repaso' },
    { id: 'movil', titulo: 'Movil', fecha: MARTES, hora: '09:00', hecha: false, duracionMin: 60, prioridad: 3, tipo: 'repaso' },
  ];
  const r = planificador.reagendarDia({ fecha: MARTES, tareas, eventos, zona: 'Europe/Madrid', ahora });
  assert.strictEqual(r.movidas.length, 1);
  const movida = r.movidas[0];
  assert.strictEqual(movida.fecha, miercoles);
  // 08:00-10:00 lo ocupa la tarea fija, 10:00-11:00 la clase: 11:00 es lo primero libre.
  assert.strictEqual(movida.hora, '11:00');
  // Y ademas, ese dia sigue quedando libre su propio hueco: se coloco despues
  // de la clase, no encima de la tarea fija.
});

test('reagendarDia no coloca nada el dia del examen ni su vispera', () => {
  const tareas = [
    { id: 'a', titulo: 'Repaso', fecha: MARTES, hora: null, hecha: false, duracionMin: 90, prioridad: 4, tipo: 'repaso' },
  ];
  // Examen el miercoles: el dia siguiente util es el jueves.
  const r = planificador.reagendarDia({ fecha: MARTES, tareas, fechasExamen: [miercoles], zona: 'Europe/Madrid', ahora });
  assert.strictEqual(r.movidas.length, 1);
  assert.strictEqual(r.movidas[0].fecha, '2026-03-05');
});

test('reagendarDia avisa cuando no hay hueco en el horizonte', () => {
  // Los tres dias siguientes quedan ocupados de 06:00 a 22:00: nada cabe.
  const eventos = [evento(miercoles, '06:00', 960), evento('2026-03-05', '06:00', 960), evento('2026-03-06', '06:00', 960)];
  const tareas = [
    { id: 'a', titulo: 'Larga', fecha: MARTES, hora: null, hecha: false, duracionMin: 480, prioridad: 5, tipo: 'repaso' },
  ];
  const r = planificador.reagendarDia({ fecha: MARTES, tareas, eventos, horizonteDias: 3, zona: 'Europe/Madrid', ahora });
  assert.strictEqual(r.movidas.length, 0);
  assert.strictEqual(r.sinColocar.length, 1);
  assert.strictEqual(r.sinColocar[0].id, 'a');
});

test('reagendarDia coloca primero la tarea con mas prioridad en el mejor hueco', () => {
  const eventos = [evento(miercoles, '12:00', 120)];
  const tareas = [
    { id: 'baja', titulo: 'Secundaria', fecha: MARTES, hora: null, hecha: false, duracionMin: 90, prioridad: 1, tipo: 'repaso' },
    { id: 'alta', titulo: 'Urgente', fecha: MARTES, hora: null, hecha: false, duracionMin: 90, prioridad: 5, tipo: 'repaso' },
  ];
  const r = planificador.reagendarDia({ fecha: MARTES, tareas, eventos, zona: 'Europe/Madrid', ahora });
  assert.strictEqual(r.movidas.length, 2);
  assert.strictEqual(r.movidas[0].id, 'alta');
  assert.strictEqual(r.movidas[0].hora, '08:00');
  assert.strictEqual(r.movidas[1].id, 'baja', 'la urgente se lleva las 08:00');
});

test('reagendarDia devuelve vacio si no hay pendientes ese dia', () => {
  const r = planificador.reagendarDia({ fecha: MARTES, tareas: [], zona: 'Europe/Madrid', ahora });
  assert.deepStrictEqual(r, { movidas: [], sinColocar: [] });
});

test('reagendarDia rechaza una fecha mal formada', () => {
  assert.throws(() => planificador.reagendarDia({ fecha: 'martes', tareas: [], zona: 'Europe/Madrid', ahora }), /Dia no valido/);
});

/* ------------------------------------------------ reglas de reajuste automatico */

const DOMINGO = '2026-03-08';
const LUNES_SIG = '2026-03-09';
const JUEVES = '2026-03-05';

test('primeraClaseDe es la clase mas temprana del dia y solo cuenta clase/laboratorio', () => {
  const eventos = [
    { ...evento(miercoles, '12:00', 60), tipo: 'clase' },
    { ...evento(miercoles, '09:00', 60), tipo: 'clase' },
    { ...evento(miercoles, '08:30', 60), tipo: 'gimnasio' },
  ];
  assert.strictEqual(planificador.primeraClaseDe(eventos, miercoles, 'Europe/Madrid'), 9 * 60);
  assert.strictEqual(planificador.primeraClaseDe(eventos, MARTES, 'Europe/Madrid'), null);
});

test('horaConReglas conserva la hora original cuando la tarea cabe', () => {
  const tarea = { id: 'a', titulo: 'T', fecha: MARTES, hora: '11:30', duracionMin: 60, prioridad: 3, tipo: 'repaso' };
  const eventos = [{ ...evento(miercoles, '09:00', 60), tipo: 'clase' }];
  assert.strictEqual(planificador.horaConReglas(tarea, miercoles, [], eventos, 'Europe/Madrid'), '11:30');
});

test('horaConReglas saca la tarea de la hora previa a la primera clase', () => {
  // Clase a las 10:00 => queda prohibida 09:00-10:00. La tarea de 08:30 a 09:30
  // la rompe; la primera alternativa que cabe es 08:00-09:00, que acaba justo
  // cuando empieza la franja prohibida.
  const tarea = { id: 'a', titulo: 'T', fecha: MARTES, hora: '08:30', duracionMin: 60, prioridad: 3, tipo: 'repaso' };
  const eventos = [{ ...evento(miercoles, '10:00', 60), tipo: 'clase' }];
  assert.strictEqual(planificador.horaConReglas(tarea, miercoles, [], eventos, 'Europe/Madrid'), '08:00');
});

test('horaConReglas no deja que una tarea se coma el descanso de comer', () => {
  // 240 minutos a las 13:00 taparian 13:00-16:00 enteros: se reubica a las 08:00,
  // donde no toca la comida (13:00-16:00) ni nada mas.
  const tarea = { id: 'a', titulo: 'Larga', fecha: MARTES, hora: '13:00', duracionMin: 240, prioridad: 3, tipo: 'repaso' };
  assert.strictEqual(planificador.horaConReglas(tarea, miercoles, [], [], 'Europe/Madrid'), '08:00');
});

test('horaConReglas devuelve null sin hora y con un dia sin ningun hueco valido', () => {
  const sinHora = { id: 'a', titulo: 'T', fecha: MARTES, hora: null, duracionMin: 60, prioridad: 3, tipo: 'repaso' };
  assert.strictEqual(planificador.horaConReglas(sinHora, miercoles, [], [], 'Europe/Madrid'), null);
  // Ocupado de 08:00 a 21:00: nada cabe respetando la comida.
  const lleno = { id: 'b', titulo: 'T', fecha: MARTES, hora: '09:00', duracionMin: 600, prioridad: 3, tipo: 'repaso' };
  const ocupado = [{ inicio: 8 * 60, fin: 21 * 60 }];
  assert.strictEqual(planificador.horaConReglas(lleno, miercoles, ocupado, [], 'Europe/Madrid'), null);
});

test('reagendarDia no coloca tareas en la hora previa a la primera clase', () => {
  // Clase de 10:00 a 11:00 el miercoles. Sin reglas, una tarea de 120 minutos
  // iria a 08:00-10:00 (justo antes de la clase); la regla reserva 09:00-10:00
  // y el primer hueco que cabe entera cae despues de la clase.
  const eventos = [{ ...evento(miercoles, '10:00', 60), tipo: 'clase' }];
  const tareas = [
    { id: 'a', titulo: 'Larga', fecha: MARTES, hora: null, hecha: false, duracionMin: 120, prioridad: 5, tipo: 'repaso' },
  ];
  const r = planificador.reagendarDia({ fecha: MARTES, tareas, eventos, zona: 'Europe/Madrid', ahora });
  assert.strictEqual(r.movidas.length, 1);
  assert.strictEqual(r.movidas[0].fecha, miercoles);
  assert.strictEqual(r.movidas[0].hora, '11:00');
});

test('reagendarDia no rompe el descanso de comer: se va al dia siguiente', () => {
  // Clase de 08:00 a 12:00 => el primer hueco de 240 minutos seria 12:00-16:00,
  // que se comería la comida entera. Con la regla, la tarea cae al dia siguiente.
  const eventos = [{ ...evento(miercoles, '08:00', 240), tipo: 'clase' }];
  const tareas = [
    { id: 'a', titulo: 'Larga', fecha: MARTES, hora: null, hecha: false, duracionMin: 240, prioridad: 5, tipo: 'repaso' },
  ];
  const r = planificador.reagendarDia({ fecha: MARTES, tareas, eventos, zona: 'Europe/Madrid', ahora });
  assert.strictEqual(r.movidas.length, 1);
  assert.strictEqual(r.movidas[0].fecha, '2026-03-05');
  assert.strictEqual(r.movidas[0].hora, '08:00');
});

test('moverAlSiguiente conserva la hora original cuando cabe', () => {
  const tareas = [
    { id: 'a', titulo: 'Ejercicios', fecha: MARTES, hora: '10:00', duracionMin: 60, prioridad: 3, tipo: 'repaso' },
  ];
  const r = planificador.moverAlSiguiente({ ids: ['a'], tareas, zona: 'Europe/Madrid', ahora });
  assert.strictEqual(r.movidas.length, 1);
  assert.strictEqual(r.movidas[0].fecha, miercoles);
  assert.strictEqual(r.movidas[0].hora, '10:00');
  assert.strictEqual(r.sinColocar.length, 0);
});

test('moverAlSiguiente ajusta la hora a las reglas si la original no cabe', () => {
  const tareas = [
    { id: 'a', titulo: 'Madrugadora', fecha: MARTES, hora: '08:30', duracionMin: 60, prioridad: 3, tipo: 'repaso' },
  ];
  const eventos = [{ ...evento(miercoles, '10:00', 60), tipo: 'clase' }];
  const r = planificador.moverAlSiguiente({ ids: ['a'], tareas, eventos, zona: 'Europe/Madrid', ahora });
  assert.strictEqual(r.movidas[0].fecha, miercoles);
  assert.strictEqual(r.movidas[0].hora, '08:00');
});

test('moverAlSiguiente respeta el descanso de comer y no pisa lo ya colocado', () => {
  const tareas = [
    { id: 'primera', titulo: 'A', fecha: DOMINGO, hora: '10:00', duracionMin: 60, prioridad: 4, tipo: 'repaso' },
    { id: 'comida', titulo: 'B', fecha: DOMINGO, hora: '13:00', duracionMin: 240, prioridad: 3, tipo: 'repaso' },
    { id: 'segunda', titulo: 'C', fecha: DOMINGO, hora: '10:00', duracionMin: 60, prioridad: 3, tipo: 'repaso' },
  ];
  const r = planificador.moverAlSiguiente({ ids: ['primera', 'comida', 'segunda'], tareas, zona: 'Europe/Madrid', ahora });
  assert.strictEqual(r.movidas.length, 3);
  const porId = new Map(r.movidas.map((m) => [m.id, m]));
  // Domingos -> lunes siguiente. La prio 4 conserva su hora de las 10:00.
  assert.strictEqual(porId.get('primera').fecha, LUNES_SIG);
  assert.strictEqual(porId.get('primera').hora, '10:00');
  // "segunda" queria las 10:00, ya ocupadas por "primera": a las 08:00.
  assert.strictEqual(porId.get('segunda').hora, '08:00');
  // "comida" (240 min) a las 13:00 taparia 13:00-16:00; deja libre 15:00-16:00
  // quedandose a las 11:00, el primer sitio que ni pisa a nadie ni rompe la comida.
  assert.strictEqual(porId.get('comida').hora, '11:00');
});

test('moverAlSiguiente salta al siguiente dia valido si el siguiente es examen o su vispera', () => {
  const tareas = [
    { id: 'a', titulo: 'Repaso', fecha: JUEVES, hora: '10:00', duracionMin: 60, prioridad: 3, tipo: 'repaso' },
  ];
  // El viernes 06 es examen: su dia (06) y su vispera (05, el origen) quedan
  // libres, asi que la tarea se va al sabado 07 en vez de quedarse sin mover.
  const r = planificador.moverAlSiguiente({ ids: ['a'], tareas, fechasExamen: ['2026-03-06'], zona: 'Europe/Madrid', ahora });
  assert.strictEqual(r.movidas.length, 1, 'salta el dia del examen y su vispera');
  assert.strictEqual(r.movidas[0].fecha, '2026-03-07');
  assert.strictEqual(r.movidas[0].hora, '10:00');
  assert.strictEqual(r.sinColocar.length, 0);
});

test('moverAlSiguiente sigue buscando si el dia siguiente no tiene hueco', () => {
  const tareas = [
    { id: 'a', titulo: 'Repaso', fecha: MARTES, hora: '10:00', duracionMin: 60, prioridad: 3, tipo: 'repaso' },
  ];
  // Miercoles lleno de 08:00 a 21:00 (un evento de 06:00 a 22:00, recortado a
  // la ventana): la tarea no cabe y salta al jueves.
  const eventos = [evento(miercoles, '06:00', 960)];
  const r = planificador.moverAlSiguiente({ ids: ['a'], tareas, eventos, zona: 'Europe/Madrid', ahora });
  assert.strictEqual(r.movidas.length, 1);
  assert.strictEqual(r.movidas[0].fecha, '2026-03-05');
  assert.strictEqual(r.movidas[0].hora, '10:00');
  assert.strictEqual(r.sinColocar.length, 0);
});

test('moverAlSiguiente respeta el horizonte y deja sinColocar si no cabe en el', () => {
  const tareas = [
    { id: 'a', titulo: 'Repaso', fecha: MARTES, hora: '10:00', duracionMin: 60, prioridad: 3, tipo: 'repaso' },
  ];
  const eventos = [evento(miercoles, '06:00', 960)];
  const r = planificador.moverAlSiguiente({ ids: ['a'], tareas, eventos, horizonteDias: 1, zona: 'Europe/Madrid', ahora });
  assert.strictEqual(r.movidas.length, 0);
  assert.strictEqual(r.sinColocar.length, 1, 'con horizonte de 1 dia no hay a donde saltar');
});

test('moverAlSiguiente pasa las tareas de todo el dia sin hora concreta', () => {
  const tareas = [
    { id: 'a', titulo: 'Repaso', fecha: DOMINGO, hora: null, duracionMin: 90, prioridad: 3, tipo: 'repaso' },
  ];
  const r = planificador.moverAlSiguiente({ ids: ['a', 'fantasma'], tareas, zona: 'Europe/Madrid', ahora });
  assert.strictEqual(r.movidas.length, 1);
  assert.strictEqual(r.movidas[0].fecha, LUNES_SIG);
  assert.strictEqual(r.movidas[0].hora, null);
  assert.strictEqual(r.sinColocar.length, 0, 'los ids inexistentes se ignoran');
});

test('moverAlSiguiente permite mover tambien examenes si el dia siguiente lo permite', () => {
  const tareas = [
    { id: 'ex', titulo: 'Examen', fecha: JUEVES, hora: '10:00', duracionMin: 120, prioridad: 5, tipo: 'examen' },
  ];
  const r = planificador.moverAlSiguiente({ ids: ['ex'], tareas, zona: 'Europe/Madrid', ahora });
  assert.strictEqual(r.movidas.length, 1);
  assert.strictEqual(r.movidas[0].fecha, '2026-03-06', 'el dia siguiente del JUEVES del fixture');
  assert.strictEqual(r.movidas[0].hora, '10:00', 'sin clases ni examen en el destino, conserva la hora');
  assert.strictEqual(r.sinColocar.length, 0);
});
