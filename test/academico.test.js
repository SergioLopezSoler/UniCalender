'use strict';

// Asistencia, eventos ignorados y notas ponderadas. Lo que se decide aqui es lo
// que despues se ve en el calendario y en Progreso, asi que va con tests
// propio en vez de colarse en los de prioridad.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const academico = require('../server/academico');
const { Store } = require('../server/store');
const { construirSemilla, construirEstudioExamen } = require('../server/semilla');
const { crearServidor } = require('../server/app');

function dirTemporal() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'unical-ac-'));
}

const HOY = Date.UTC(2026, 8, 28); // lunes 28 de septiembre de 2026

/** Evento de feed con la forma que devuelve server/feeds.js */
function evento(uid, inicio, extra = {}) {
  return {
    uid,
    titulo: 'Arquitectura de Computadores',
    lugar: 'AULA 08',
    descripcion: '',
    inicio,
    fin: inicio + 3600000,
    todoElDia: false,
    recurrente: false,
    fuente: 'ual',
    asignaturaId: 'arq',
    color: '#7c9cff',
    etiqueta: 'Arquitectura',
    tipo: 'clase',
    ...extra,
  };
}

const LUNES_28 = Date.UTC(2026, 8, 28, 9, 0);
const MARTES_29 = Date.UTC(2026, 8, 29, 9, 0);

/** Hoy a las 11:00 en la zona del calendario, como marca de tiempo. */
function hoyAOnce() {
  return Date.parse(`${claveHoy()}T10:00:00Z`);
}

/** Fecha de hoy (AAAA-MM-DD) en la zona del calendario. */
function claveHoy() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/* --------------------------------------------------------------- asistencia */

test('la asistencia arranca sin marcar y con prioridad normal', () => {
  const datos = { version: 1, clases: {} };
  const estado = academico.estadoDe(datos, 'lo-que-sea');
  assert.strictEqual(estado.estado, null);
  assert.strictEqual(estado.prioridad, 3);
  assert.strictEqual(estado.nota, '');
});

test('marcar "he ido" y volver a marcar quita la marca en vez de dejar el mismo estado', () => {
  const datos = { version: 1, clases: {} };
  const uno = academico.marcarAsistencia(datos, 'clase-1', 'si');
  assert.strictEqual(uno.estado, 'si');
  assert.strictEqual(academico.estadoDe(datos, 'clase-1').estado, 'si');

  const dos = academico.marcarAsistencia(datos, 'clase-1', 'si');
  assert.strictEqual(dos.estado, null, 'el segundo toque la deja como estaba');
  assert.strictEqual(academico.estadoDe(datos, 'clase-1').estado, null);
});

test('cambiar de "no he ido" a "he ido" reemplaza el estado en vez de acumular', () => {
  const datos = { version: 1, clases: {} };
  academico.marcarAsistencia(datos, 'clase-1', 'no');
  academico.marcarAsistencia(datos, 'clase-1', 'si');
  assert.strictEqual(academico.estadoDe(datos, 'clase-1').estado, 'si');
});

test('la asistencia sobrevive a cerrar y reabrir el fichero', () => {
  const dir = dirTemporal();
  const datos = academico.leerAsistencia(dir);
  academico.marcarAsistencia(datos, 'clase-9', 'no');
  academico.guardarAsistencia(dir, datos);

  const reabierta = academico.leerAsistencia(dir);
  assert.strictEqual(academico.estadoDe(reabierta, 'clase-9').estado, 'no');
});

test('la asistencia se guarda junto al state, no dentro', () => {
  const dir = dirTemporal();
  const datos = academico.leerAsistencia(dir);
  academico.marcarAsistencia(datos, 'clase-1', 'no');
  academico.guardarAsistencia(dir, datos);
  assert.ok(fs.existsSync(path.join(dir, 'asistencia.json')), 'tiene su propio fichero');
  assert.ok(!fs.existsSync(path.join(dir, 'state.json')), 'no toca el estado de tareas');
});

test('un fichero de asistencia corrupto no rompe la app', () => {
  const dir = dirTemporal();
  fs.writeFileSync(path.join(dir, 'asistencia.json'), '{ esto no es json');
  const datos = academico.leerAsistencia(dir);
  assert.deepStrictEqual(datos.clases, {}, 'arranca vacio en vez de reventar');
});

test('la nota y la prioridad de una clase no se pisan entre si', () => {
  const datos = { version: 1, clases: {} };
  academico.marcarAsistencia(datos, 'clase-1', 'no');
  academico.ponerPrioridad(datos, 'clase-1', 5);
  assert.strictEqual(academico.estadoDe(datos, 'clase-1').estado, 'no', 'cambiar estrellas no borra la asistencia');

  academico.ponerNota(datos, 'clase-1', 'lleve el libro');
  const estado = academico.estadoDe(datos, 'clase-1');
  assert.strictEqual(estado.nota, 'lleve el libro');
  assert.strictEqual(estado.prioridad, 5, 'poner nota no toca la prioridad');
});

test('el resumen de asistencia cuenta los tres colores y no cuenta el gimnasio', () => {
  const datos = { version: 1, clases: {} };
  academico.marcarAsistencia(datos, 'a', 'si');
  academico.marcarAsistencia(datos, 'b', 'no');
  academico.marcarAsistencia(datos, 'c', 'recuperada');
  const eventos = [
    evento('a', LUNES_28),
    evento('b', LUNES_28),
    evento('c', MARTES_29),
    evento('d', MARTES_29), // sin marcar
    evento('g', LUNES_28, { uid: 'g', fuente: 'gimnasio' }),
  ];
  const resumen = academico.resumenAsistencia(datos, eventos);
  assert.strictEqual(resumen.asistidas, 1);
  assert.strictEqual(resumen.perdidas, 1);
  assert.strictEqual(resumen.recuperadas, 1);
  assert.strictEqual(resumen.sinMarcar, 1, 'la del gimnasio no se cuenta como clase sin marcar');
  assert.strictEqual(resumen.total, 3, 'el gimnasio no suma al total de clases');
  assert.strictEqual(resumen.porcentaje, 33, 'solo cuenta la verde: la recuperada no suma a medias');
});

/* ---------------------------------------------------------------- ignorados */

test('ignorar para siempre saca el evento de la lista y no vuelve', () => {
  const datos = academico.leerIgnorados(dirTemporal());
  academico.ignorar(datos, 'evento-1', '2026-09-28', 'siempre');
  assert.ok(academico.estaIgnorado(datos, 'evento-1', '2026-09-28'));
  assert.ok(academico.estaIgnorado(datos, 'evento-1', '2026-10-05'), 'tampoco en otra semana');

  const eventos = academico.quitarIgnorados(datos, [evento('evento-1', LUNES_28), evento('evento-2', LUNES_28)]);
  assert.deepStrictEqual(eventos.map((e) => e.uid), ['evento-2']);
});

test('ignorar solo una semana lo esconde esa semana y lo devuelve la siguiente', () => {
  const datos = academico.leerIgnorados(dirTemporal());
  academico.ignorar(datos, 'evento-1', '2026-09-28', 'semana');

  assert.ok(academico.estaIgnorado(datos, 'evento-1', '2026-09-28'), 'esta semana no sale');
  assert.ok(!academico.estaIgnorado(datos, 'evento-1', '2026-10-05'), 'la siguiente vuelve a salir');
});

test('el filtro usa la semana del propio evento, no la que se este viendo', () => {
  const datos = academico.leerIgnorados(dirTemporal());
  // El lunes se esconde "para esta semana"; el martes del mismo tramo no.
  academico.ignorar(datos, 'lunes', '2026-09-28', 'semana');
  const eventos = academico.quitarIgnorados(datos, [evento('lunes', LUNES_28), evento('martes', MARTES_29)]);
  assert.deepStrictEqual(eventos.map((e) => e.uid), ['martes'], 'solo desaparece el lunes');
});

test('la semana de un evento se calcula a partir de su fecha, no del lunes fijo', () => {
  // Un domingo pertenece a la semana que empieza en lunes anterior.
  const domingo = Date.UTC(2026, 9, 4, 10, 0);
  assert.strictEqual(academico.semanaDe(evento('dom', domingo)), '2026-09-28');
  assert.strictEqual(academico.semanaDe(evento('lun', LUNES_28)), '2026-09-28');
  assert.strictEqual(academico.semanaDe(evento('mar', MARTES_29)), '2026-09-28');
  // Y el lunes siguiente ya es otra semana.
  assert.strictEqual(academico.semanaDe(evento('lun2', Date.UTC(2026, 9, 5, 10, 0))), '2026-10-05');
});

test('volver a ignorar para siempre lo quita de la lista de la semana', () => {
  const datos = academico.leerIgnorados(dirTemporal());
  academico.ignorar(datos, 'e1', '2026-09-28', 'semana');
  academico.ignorar(datos, 'e1', '2026-09-28', 'siempre');
  assert.ok(!datos.semanas['2026-09-28'], 'la semana se queda sin la entrada, no vacia');
  assert.deepStrictEqual(datos.permanentes, ['e1']);
});

test('ignorar dos veces el mismo evento no lo mete dos veces en la lista', () => {
  const datos = academico.leerIgnorados(dirTemporal());
  academico.ignorar(datos, 'e1', '2026-09-28', 'siempre');
  academico.ignorar(datos, 'e1', '2026-10-05', 'siempre');
  assert.deepStrictEqual(datos.permanentes, ['e1']);
});

test('restaurar un evento lo devuelve a la vista', () => {
  const datos = academico.leerIgnorados(dirTemporal());
  academico.ignorar(datos, 'e1', '2026-09-28', 'siempre');
  academico.restaurar(datos, 'e1', '2026-09-28');
  assert.ok(!academico.estaIgnorado(datos, 'e1', '2026-09-28'));
  assert.deepStrictEqual(datos.permanentes, []);
});

test('los ignorados sobreviven a reiniciar', () => {
  const dir = dirTemporal();
  const datos = academico.leerIgnorados(dir);
  academico.ignorar(datos, 'e1', '2026-09-28', 'semana');
  academico.guardarIgnorados(dir, datos);

  const reabiertos = academico.leerIgnorados(dir);
  assert.ok(academico.estaIgnorado(reabiertos, 'e1', '2026-09-28'));
});

/* -------------------------------------------------------------------- notas */

test('sin notas no se dice ni aprobado ni suspenso', () => {
  const r = academico.evaluar({ criterios: [] });
  assert.strictEqual(r.media, null);
  assert.strictEqual(r.aprobado, null, 'no hay nota, no hay veredicto');
  assert.match(r.motivo, /no hay notas/i);
});

test('la media ponderada reparte cada parte por su peso', () => {
  // Teoria 70% con un 7, Practicas 30% con un 4: (7*70 + 4*30) / 100 = 6.1
  const r = academico.evaluar({
    exigirTodas: false,
    criterios: [
      { nombre: 'Teoria', peso: 70, notas: [{ nombre: 'Parcial', valor: 7 }] },
      { nombre: 'Practicas', peso: 30, notas: [{ nombre: 'Practica 1', valor: 4 }] },
    ],
  });
  assert.strictEqual(r.media, 6.1);
  assert.strictEqual(r.aprobado, true, 'con exigirTodas apagado solo cuenta la media');
});

test('la media sale con dos decimales, no con la ruido de los coma', () => {
  const r = academico.evaluar({
    exigirTodas: false,
    criterios: [{ nombre: 'General', peso: 100, notas: [{ nombre: 'A', valor: 6.666 }] }],
  });
  assert.strictEqual(r.media, 6.67);
});

test('varias notas de un mismo criterio se promedian entre si', () => {
  const r = academico.evaluar({
    exigirTodas: false,
    criterios: [{ nombre: 'Teoria', peso: 100, notas: [{ valor: 9 }, { valor: 6 }] }],
  });
  assert.strictEqual(r.media, 7.5, '(9 + 6) / 2');
  assert.strictEqual(r.criterios[0].cuenta, 2);
});

test('un criterio sin nota no pesa: no baja la media', () => {
  const r = academico.evaluar({
    exigirTodas: false,
    criterios: [
      { nombre: 'Teoria', peso: 50, notas: [{ valor: 8 }] },
      { nombre: 'Practicas', peso: 50, notas: [] },
    ],
  });
  assert.strictEqual(r.media, 8, 'la parte sin nota no cuenta, la otra va al 100');
  assert.strictEqual(r.criterios[1].media, null);
});

test('con exigirTodas, un 4 escondido hace que NO se declare aprobado', () => {
  // Media ponderada 6.1 (aprueba), pero Practicas es un 4: no esta aprobado.
  const r = academico.evaluar({
    exigirTodas: true,
    criterios: [
      { nombre: 'Teoria', peso: 70, notas: [{ valor: 7 }] },
      { nombre: 'Practicas', peso: 30, notas: [{ valor: 4 }] },
    ],
  });
  assert.strictEqual(r.media, 6.1);
  assert.strictEqual(r.aprobado, false, 'la media no basta: hay una parte suspensa');
  assert.match(r.motivo, /Practicas/, 'el motivo dice que parte se quedo');
});

test('exigirTodas sale por defecto, sin pedirlo', () => {
  const r = academico.evaluar({
    criterios: [
      { nombre: 'Teoria', peso: 50, notas: [{ valor: 10 }] },
      { nombre: 'Practicas', peso: 50, notas: [{ valor: 3 }] },
    ],
  });
  assert.strictEqual(r.aprobado, false, 'sin decir nada, el 3 suspensiona');
});

test('aprobado solo cuando la media llega al 5 y no hay partes suspendidas', () => {
  const r = academico.evaluar({
    exigirTodas: true,
    criterios: [
      { nombre: 'Teoria', peso: 60, notas: [{ valor: 5 }] },
      { nombre: 'Practicas', peso: 40, notas: [{ valor: 5 }] },
    ],
  });
  assert.strictEqual(r.media, 5);
  assert.strictEqual(r.aprobado, true, 'un 5 justo aprueba');
});

test('el motivo dice cuanto falta para llegar al 5', () => {
  const r = academico.evaluar({
    exigirTodas: false,
    criterios: [{ nombre: 'General', peso: 100, notas: [{ valor: 3.5 }] }],
  });
  assert.strictEqual(r.aprobado, false);
  assert.match(r.motivo, /1,50/, 'la diferencia se dice con dos decimales');
});

test('una nota suelta se recorta a 0-10 en vez de acceptarse tal cual', () => {
  assert.strictEqual(academico.notaValida(11), 10);
  assert.strictEqual(academico.notaValida(-3), 0);
  assert.strictEqual(academico.notaValida('7,5'), 7.5);
  assert.strictEqual(academico.notaValida('esto'), null, 'lo que no es numero se descarta');
});

test('un peso se recorta a 0-100', () => {
  assert.strictEqual(academico.pesoValido(120), 100);
  assert.strictEqual(academico.pesoValido(-5), 0);
  assert.strictEqual(academico.pesoValido('no'), 0);
});

test('las notas se guardan y vuelven evaluadas al releer el fichero', () => {
  const dir = dirTemporal();
  const datos = academico.leerNotas(dir);
  const ficha = academico.guardarAsignatura(datos, 'arq', {
    exigirTodas: true,
    criterios: [
      { nombre: 'Teoria', peso: 50, notas: [{ nombre: 'Parcial 1', valor: 7.5 }] },
      { nombre: 'Practicas', peso: 50, notas: [{ nombre: 'Entrega 1', valor: 8.2 }] },
    ],
  });
  assert.strictEqual(ficha.media, 7.85);
  assert.strictEqual(ficha.aprobado, true);
  academico.guardarNotas(dir, datos);

  const reabiertas = academico.leerNotas(dir);
  const otra = academico.evaluar(reabiertas.asignaturas.arq);
  assert.strictEqual(otra.media, 7.85);
  assert.strictEqual(otra.criterios.length, 2);
});

test('borrar las notas de una asignatura deja a las demas intactas', () => {
  const dir = dirTemporal();
  const datos = academico.leerNotas(dir);
  academico.guardarAsignatura(datos, 'arq', { criterios: [{ nombre: 'T', peso: 100, notas: [{ valor: 9 }] }] });
  academico.guardarAsignatura(datos, 'eda1', { criterios: [{ nombre: 'T', peso: 100, notas: [{ valor: 4 }] }] });
  academico.borrarAsignatura(datos, 'arq');
  assert.ok(!datos.asignaturas.arq);
  assert.ok(datos.asignaturas.eda1, 'la otra sigue ahi');
  assert.throws(() => academico.borrarAsignatura(datos, 'no-existe'), /no tiene notas/);
});

test('evaluarTodas devuelve una fila por asignatura, las que tengan o no notas', () => {
  const datos = academico.leerNotas(dirTemporal());
  academico.guardarAsignatura(datos, 'arq', { criterios: [{ nombre: 'T', peso: 100, notas: [{ valor: 9 }] }] });
  const filas = academico.evaluarTodas(datos, [
    { id: 'arq', nombre: 'Arquitectura', corto: 'Arquitectura', color: '#7c9cff' },
    { id: 'so', nombre: 'Sistemas Operativos', corto: 'SO', color: '#ffb74d' },
  ]);
  assert.strictEqual(filas.length, 2);
  assert.strictEqual(filas[0].media, 9);
  assert.strictEqual(filas[1].media, null);
});

/* ------------------------------------------------------------------ semilla */

test('la semilla ya no crea tarjetas de "Asistir a clase"', () => {
  const eventos = [evento('c1', LUNES_28), evento('c2', Date.UTC(2026, 8, 28, 11, 0))];
  const config = { zona: 'Europe/Madrid', asignaturas: [{ id: 'arq', nombre: 'Arquitectura de Computadores', corto: 'Arquitectura', activa: true }] };
  const { tareas } = construirSemilla(eventos, config, HOY);
  const titulos = tareas.map((t) => t.titulo);
  assert.ok(!titulos.some((t) => t.startsWith('Asistir a clase')), 'no debe salir ninguna: ' + titulos.join(', '));
  assert.ok(!titulos.some((t) => t.startsWith('Ir al laboratorio')));
});

test('la semilla crea un "Repaso de X" el dia siguiente de la primera clase de la semana', () => {
  const eventos = [evento('c1', LUNES_28)];
  const config = { zona: 'Europe/Madrid', asignaturas: [{ id: 'arq', nombre: 'Arquitectura de Computadores', corto: 'Arquitectura', activa: true }] };
  const { tareas } = construirSemilla(eventos, config, HOY);
  const repaso = tareas.find((t) => t.titulo === 'Repaso de Arquitectura');
  assert.ok(repaso, 'debe existir el repaso del dia siguiente');
  assert.strictEqual(repaso.fecha, '2026-09-29', 'al dia siguiente de la clase');
  assert.strictEqual(repaso.duracionMin, 60, 'una hora, para arrastrarlo al calendario');
  assert.strictEqual(repaso.hora, undefined, 'sin hora: se coloca al arrastrarlo');
});

test('el repaso del dia siguiente no se siembra en el pasado', () => {
  // La clase es de la semana pasada: el repaso seria del 21 y ya paso.
  const eventos = [evento('viejo', Date.UTC(2026, 8, 21, 9, 0))];
  const config = { zona: 'Europe/Madrid', asignaturas: [{ id: 'arq', nombre: 'Arquitectura de Computadores', corto: 'Arquitectura', activa: true }] };
  const { tareas } = construirSemilla(eventos, config, HOY);
  assert.ok(!tareas.some((t) => t.titulo.startsWith('Repaso de Arquitectura')), 'no repaso atrasado');
});

test('el repaso del dia siguiente solo cubre unas semanas vista', () => {
  // 20 semanas de clase a partir de hoy: solo deben salir unas pocas repasos.
  const eventos = [];
  for (let i = 0; i < 20 * 7; i += 7) {
    eventos.push(evento(`c${i}`, LUNES_28 + i * 86400000));
  }
  const config = { zona: 'Europe/Madrid', asignaturas: [{ id: 'arq', nombre: 'Arquitectura de Computadores', corto: 'Arquitectura', activa: true }] };
  const { tareas } = construirSemilla(eventos, config, HOY);
  const repasos = tareas.filter((t) => t.titulo === 'Repaso de Arquitectura');
  assert.ok(repasos.length > 0);
  assert.ok(repasos.length <= 6, `no debe llenar el calendario: salieron ${repasos.length}`);
});

test('el repaso semanal cae el domingo de cada semana con clase', () => {
  // Clases el lunes de tres semanas seguidas: el repaso va el domingo de cada
  // una de esas semanas, no en semanas inventadas sin clase.
  const eventos = [
    evento('c1', LUNES_28),
    evento('c2', Date.UTC(2026, 9, 5, 9, 0)),
    evento('c3', Date.UTC(2026, 9, 12, 9, 0)),
  ];
  const config = { zona: 'Europe/Madrid', asignaturas: [{ id: 'arq', nombre: 'Arquitectura de Computadores', corto: 'Arquitectura', activa: true }] };
  const { tareas } = construirSemilla(eventos, config, HOY);
  const semanales = tareas.filter((t) => t.titulo === 'Repaso semanal de Arquitectura');
  assert.deepStrictEqual(
    semanales.map((t) => t.fecha),
    ['2026-10-04', '2026-10-11', '2026-10-18'],
    'un domingo por cada semana con clase, ninguno en semanas sin clase',
  );
});

test('una semana sin clase no recibe repaso semanal', () => {
  // Clase el 28/9 y la siguiente el 12/10: la semana del 5/10 no tiene clase.
  const eventos = [evento('c1', LUNES_28), evento('c2', Date.UTC(2026, 9, 12, 9, 0))];
  const config = { zona: 'Europe/Madrid', asignaturas: [{ id: 'arq', nombre: 'Arquitectura de Computadores', corto: 'Arquitectura', activa: true }] };
  const { tareas } = construirSemilla(eventos, config, HOY);
  const semanales = tareas.filter((t) => t.titulo === 'Repaso semanal de Arquitectura');
  assert.deepStrictEqual(
    semanales.map((t) => t.fecha),
    ['2026-10-04', '2026-10-18'],
    'la semana 5/10-11/10 queda sin repaso porque no hay clase',
  );
});

test('los repasos semanales se limitan a las semanas con clase del horizonte', () => {
  // 20 semanas seguidas de clase desde hoy: no pueden salir 20 domingos.
  const eventos = [];
  for (let i = 0; i < 20 * 7; i += 7) {
    eventos.push(evento(`c${i}`, LUNES_28 + i * 86400000));
  }
  const config = { zona: 'Europe/Madrid', asignaturas: [{ id: 'arq', nombre: 'Arquitectura de Computadores', corto: 'Arquitectura', activa: true }] };
  const { tareas } = construirSemilla(eventos, config, HOY);
  const semanales = tareas.filter((t) => t.titulo === 'Repaso semanal de Arquitectura');
  assert.ok(semanales.length <= 10, `no puede sembrar 20: salieron ${semanales.length}`);
  for (const t of semanales) {
    const [a, mth, d] = t.fecha.split('-').map(Number);
    assert.strictEqual(new Date(Date.UTC(a, mth - 1, d)).getUTCDay(), 0, `"${t.fecha}" no es domingo`);
  }
});

test('una asignatura que aun no ha empezado su cuatrimestre no recibe repasos', () => {
  // La clase empieza en febrero, fuera del horizonte de la semilla: sembrarle
  // repasos ahora seria "poner en el primer cuatri lo del segundo".
  const eventos = [evento('c1', Date.UTC(2027, 1, 15, 9, 0))];
  const config = {
    zona: 'Europe/Madrid',
    asignaturas: [{ id: 'pgp', nombre: 'Planificación y Gestión de Proyectos Informáticos', corto: 'PGPI', activa: true }],
  };
  const { tareas } = construirSemilla(eventos, config, HOY);
  const semanales = tareas.filter((t) => t.titulo === 'Repaso semanal de PGPI');
  assert.deepStrictEqual(semanales, [], 'ningun repaso semanal antes de la primera clase');
});

test('la tarjeta de estudio de un examen cae el dia anterior y dura una hora', () => {
  const tarjeta = construirEstudioExamen({ fecha: '2026-10-15', tipo: 'examen' }, { id: 'arq', corto: 'Arquitectura' });
  assert.strictEqual(tarjeta.titulo, 'Estudiar examen de Arquitectura');
  assert.strictEqual(tarjeta.fecha, '2026-10-14');
  assert.strictEqual(tarjeta.duracionMin, 60);
  assert.strictEqual(tarjeta.asignaturaId, 'arq');
  assert.strictEqual(tarjeta.hora, undefined, 'sin hora, para arrastrarla');
});

test('un examen sin fecha no genera tarjeta de estudio', () => {
  assert.strictEqual(construirEstudioExamen({ tipo: 'examen' }, { id: 'arq', corto: 'A' }), null);
});

/* -------------------------------------------------------------- store extra */

test('borrarTareasConTitulo se lleva solo las plantillas si se le pide', () => {
  const store = new Store(dirTemporal()).inicializar();
  store.crearTarea({ titulo: 'Asistir a clase de EDA I', plantilla: true });
  store.crearTarea({ titulo: 'Asistir a clase de SO', plantilla: true });
  store.crearTarea({ titulo: 'Asistir a clase de SO', plantilla: false });

  const borradas = store.borrarTareasConTitulo(/^Asistir a clase de /, true);
  assert.strictEqual(borradas, 2, 'las dos automaticas');
  assert.strictEqual(store.listarTareas().length, 1, 'la que escribiste a mano se queda');
});

test('una tarea de recuperacion sabe a que clase pertenece', () => {
  const store = new Store(dirTemporal()).inicializar();
  const tarea = store.crearTarea({ titulo: 'Recuperar clase', recuperacionUid: 'clase-7' });
  assert.strictEqual(tarea.recuperacionUid, 'clase-7');
  assert.strictEqual(store.tareaDeRecuperacion('clase-7').id, tarea.id);

  const borradas = store.borrarRecuperacion('clase-7');
  assert.strictEqual(borradas.borradas, 1);
  assert.strictEqual(store.tareaDeRecuperacion('clase-7'), null);
});

test('las tareas viejas sin recuperacionUid se rellenan al cargar', () => {
  const dir = dirTemporal();
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ version: 1, objetivos: [], tareas: [{ id: 't', titulo: 'Vieja' }] }));
  const store = new Store(dir).inicializar();
  assert.strictEqual(store.listarTareas()[0].recuperacionUid, null);
});

/* ------------------------------------------------------------------- rutas */

const ASIGNATURAS_FIXTURE = [
  { id: 'arq', nombre: 'Arquitectura de Computadores', corto: 'Arquitectura', semestre: 1, color: '#7c9cff', activa: true },
  { id: 'so', nombre: 'Sistemas Operativos', corto: 'Sistemas Oper.', semestre: 1, color: '#ffb74d', activa: true },
];

async function montarApp({ inicioClase } = {}) {
  const dirRaiz = fs.mkdtempSync(path.join(os.tmpdir(), 'unical-ac-http-'));
  const dirCache = path.join(dirRaiz, 'data', 'cache');
  fs.mkdirSync(dirCache, { recursive: true });
  // Config con las asignaturas que usa el fixture de eventos.
  const config = require('../server/feeds').configPorDefecto();
  config.asignaturas = ASIGNATURAS_FIXTURE.map((a) => ({ ...a }));
  fs.mkdirSync(path.join(dirRaiz, 'data'), { recursive: true });
  fs.writeFileSync(path.join(dirRaiz, 'data', 'config.json'), JSON.stringify(config, null, 2));
  // Un feed minimo: sin el, el servidor se niega a sembrar.
  // Por defecto, una clase de hoy a las 11:00 (en la zona del calendario): asi
  // el repaso del dia siguiente cae manana y la semilla lo crea. Con una fecha
  // fija en el pasado, el repaso se queda sin sembrar y el test falla solo
  // porque envejecio.
  const inicio = inicioClase ?? hoyAOnce();
  fs.writeFileSync(
    path.join(dirCache, 'eventos.json'),
    JSON.stringify({
      generado: new Date(HOY).toISOString(),
      fuentes: {},
      eventos: [
        { uid: 'clase-a', titulo: 'Arquitectura de Computadores', lugar: 'AULA 08', inicio, fin: inicio + 3600000, fuente: 'ual', asignaturaId: 'arq', color: '#7c9cff', etiqueta: 'Arquitectura', tipo: 'clase' },
        { uid: 'clase-b', titulo: 'Sistemas Operativos', lugar: 'AULA 02', inicio: inicio + 7200000, fin: inicio + 10800000, fuente: 'ual', asignaturaId: 'so', color: '#ffb74d', etiqueta: 'Sist. Oper.', tipo: 'clase' },
      ],
    }),
  );
  const app = crearServidor({ dirRaiz, dirCache, log: () => {} });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.address().port}`;

  const pedir = async (ruta, { metodo = 'GET', cuerpo } = {}) => {
    const respuesta = await fetch(base + ruta, {
      method: metodo,
      headers: cuerpo ? { 'Content-Type': 'application/json' } : undefined,
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    const texto = await respuesta.text();
    let datos = texto;
    try {
      datos = JSON.parse(texto);
    } catch {
      /* si no es JSON se queda el texto */
    }
    return { estado: respuesta.status, datos };
  };

  return { dirRaiz, app, pedir, cerrar: () => new Promise((r) => app.close(r)) };
}

test('POST /api/asistencia noheido crea la tarea de recuperacion', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  const r = await pedir('/api/asistencia/clase-a', { metodo: 'POST', cuerpo: { estado: 'no' } });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.estado, 'no');
  assert.ok(r.datos.recuperacion, 'debe crear el trabajo para recuperar');
  assert.match(r.datos.recuperacion.titulo, /Recuperar clase/);
  assert.strictEqual(r.datos.recuperacion.recuperacionUid, 'clase-a');

  const estado = await pedir('/api/estado');
  const pendiente = estado.datos.tareas.find((t) => t.recuperacionUid === 'clase-a');
  assert.ok(pendiente, 'la tarea existe en el estado');
  assert.strictEqual(estado.datos.asistencia.perdidas, 1);
});

test('completar la recuperacion pone la clase en recuperada, no en verde', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  const creada = await pedir('/api/asistencia/clase-a', { metodo: 'POST', cuerpo: { estado: 'no' } });
  const tareaId = creada.datos.recuperacion.id;

  const hecha = await pedir(`/api/tareas/${tareaId}`, { metodo: 'PATCH', cuerpo: { hecha: true } });
  assert.strictEqual(hecha.datos.hecha, true);

  const estado = await pedir('/api/estado');
  const clase = estado.datos.eventos.find((e) => e.uid === 'clase-a');
  assert.strictEqual(clase.asistencia.estado, 'recuperada', 'recuperada, no asistida: no se fue a la clase');
  assert.strictEqual(estado.datos.asistencia.recuperadas, 1);
  assert.strictEqual(estado.datos.asistencia.asistidas, 0, 'no se cuenta como asistencia');
});

test('desmarcar la recuperacion devuelve la clase a perdida', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  const creada = await pedir('/api/asistencia/clase-a', { metodo: 'POST', cuerpo: { estado: 'no' } });
  await pedir(`/api/tareas/${creada.datos.recuperacion.id}`, { metodo: 'PATCH', cuerpo: { hecha: true } });
  await pedir(`/api/tareas/${creada.datos.recuperacion.id}`, { metodo: 'PATCH', cuerpo: { hecha: false } });

  const estado = await pedir('/api/estado');
  assert.strictEqual(estado.datos.eventos.find((e) => e.uid === 'clase-a').asistencia.estado, 'no');
});

test('borrar la tarea de recuperacion deja la clase como perdida', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  const creada = await pedir('/api/asistencia/clase-a', { metodo: 'POST', cuerpo: { estado: 'no' } });
  await pedir(`/api/tareas/${creada.datos.recuperacion.id}`, { metodo: 'DELETE' });

  const estado = await pedir('/api/estado');
  assert.strictEqual(estado.datos.eventos.find((e) => e.uid === 'clase-a').asistencia.estado, 'no');
  assert.ok(!estado.datos.tareas.some((t) => t.recuperacionUid === 'clase-a'), 'la tarea ya no esta');
});

test('pasar de no a si borra la tarea de recuperacion', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  await pedir('/api/asistencia/clase-a', { metodo: 'POST', cuerpo: { estado: 'no' } });
  const r = await pedir('/api/asistencia/clase-a', { metodo: 'POST', cuerpo: { estado: 'si' } });
  assert.strictEqual(r.datos.recuperacionBorrada, 1);

  const estado = await pedir('/api/estado');
  assert.ok(!estado.datos.tareas.some((t) => t.recuperacionUid === 'clase-a'), 'ya no hace falta recuperar');
  assert.strictEqual(estado.datos.eventos.find((e) => e.uid === 'clase-a').asistencia.estado, 'si');
});

test('volver a marcar lo mismo quita la asistencia y su recuperacion', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  await pedir('/api/asistencia/clase-a', { metodo: 'POST', cuerpo: { estado: 'no' } });
  const r = await pedir('/api/asistencia/clase-a', { metodo: 'POST', cuerpo: { estado: 'no' } });
  assert.strictEqual(r.datos.quitada, true);
  assert.strictEqual(r.datos.recuperacionBorrada, 1);

  const estado = await pedir('/api/estado');
  assert.strictEqual(estado.datos.eventos.find((e) => e.uid === 'clase-a').asistencia.estado, null);
});

test('no se puede marcar asistencia a un evento que no existe', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);
  const r = await pedir('/api/asistencia/inventado', { metodo: 'POST', cuerpo: { estado: 'si' } });
  assert.strictEqual(r.estado, 400);
  assert.match(r.datos.error, /No existe/);
});

test('PATCH /api/asistencia guarda las estrellas de la clase sin tocar la asistencia', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  await pedir('/api/asistencia/clase-a', { metodo: 'POST', cuerpo: { estado: 'si' } });
  await pedir('/api/asistencia/clase-a', { metodo: 'PATCH', cuerpo: { prioridad: 5 } });

  const estado = await pedir('/api/estado');
  const clase = estado.datos.eventos.find((e) => e.uid === 'clase-a');
  assert.strictEqual(clase.asistencia.prioridad, 5);
  assert.strictEqual(clase.asistencia.estado, 'si', 'cambiar estrellas no borra la asistencia');
});

test('ignorar un evento lo saca de /api/estado y restaurarlo lo devuelve', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  const antes = await pedir('/api/estado');
  assert.ok(antes.datos.eventos.some((e) => e.uid === 'clase-b'));

  await pedir('/api/eventos/clase-b/ignorar', { metodo: 'POST', cuerpo: { alcance: 'siempre' } });
  const oculto = await pedir('/api/estado');
  assert.ok(!oculto.datos.eventos.some((e) => e.uid === 'clase-b'), 'ya no se envia al cliente');
  assert.strictEqual(oculto.datos.ignorados.total, 1);

  await pedir('/api/eventos/clase-b/ignorar', { metodo: 'DELETE' });
  const deVuelta = await pedir('/api/estado');
  assert.ok(deVuelta.datos.eventos.some((e) => e.uid === 'clase-b'), 'restaurado');
});

test('ignorar solo una semana lo esconde y queda anotado en que semana', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  const r = await pedir('/api/eventos/clase-b/ignorar', { metodo: 'POST', cuerpo: { alcance: 'semana' } });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.alcance, 'semana');
  assert.match(r.datos.semana, /^\d{4}-\d{2}-\d{2}$/);

  const estado = await pedir('/api/estado');
  assert.ok(!estado.datos.eventos.some((e) => e.uid === 'clase-b'));
  assert.strictEqual(estado.datos.ignorados.permanentes.length, 0, 'no es para siempre');
  assert.ok(estado.datos.ignorados.semanas[r.datos.semana].includes('clase-b'));
});

test('ignorar un evento sin semana no se cuela bajo la clave undefined', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);
  await pedir('/api/eventos/este-no-existe/ignorar', { metodo: 'POST', cuerpo: { alcance: 'semana' } });
  const estado = await pedir('/api/estado');
  assert.ok(!Object.keys(estado.datos.ignorados.semanas).some((k) => k === 'undefined' || k === 'null'));
});

test('las notas se guardan por la API y salen evaluadas en /api/estado', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  const r = await pedir('/api/notas/arq', {
    metodo: 'PUT',
    cuerpo: {
      exigirTodas: true,
      criterios: [
        { nombre: 'Teoria', peso: 60, notas: [{ nombre: 'Parcial', valor: 8 }] },
        { nombre: 'Practicas', peso: 40, notas: [{ nombre: 'Entrega', valor: 4.2 }] },
      ],
    },
  });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.media, 6.48);
  assert.strictEqual(r.datos.aprobado, false, 'Practicas esta suspenso aunque la media pase');

  const estado = await pedir('/api/estado');
  const fila = estado.datos.notas.find((n) => n.asignaturaId === 'arq');
  assert.strictEqual(fila.media, 6.48);
  assert.strictEqual(fila.aprobado, false);
  assert.strictEqual(fila.criterios.length, 2);
});

test('borrar las notas de una asignatura por la API', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  await pedir('/api/notas/arq', { metodo: 'PUT', cuerpo: { criterios: [{ nombre: 'T', peso: 100, notas: [{ valor: 9 }] }] } });
  const r = await pedir('/api/notas/arq', { metodo: 'DELETE' });
  assert.strictEqual(r.estado, 200);

  const estado = await pedir('/api/estado');
  assert.strictEqual(estado.datos.notas.find((n) => n.asignaturaId === 'arq').media, null);
});

test('crear un examen cuelga su tarjeta de estudio, y se puede apagar', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  const conEstudio = await pedir('/api/tareas', {
    metodo: 'POST',
    cuerpo: { titulo: 'Examen de EDA I', tipo: 'examen', asignaturaId: 'eda1', fecha: '2026-10-20' },
  });
  assert.ok(conEstudio.datos.estudio, 'la tarjeta de estudio sale junto al examen');
  assert.strictEqual(conEstudio.datos.estudio.fecha, '2026-10-19');
  assert.match(conEstudio.datos.estudio.titulo, /Estudiar examen/);

  const sinEstudio = await pedir('/api/tareas', {
    metodo: 'POST',
    cuerpo: { titulo: 'Examen suelto', tipo: 'examen', fecha: '2026-10-22', estudio: false },
  });
  assert.strictEqual(sinEstudio.datos.estudio, null, 'con estudio:false no se cuelga nada');
});

test('POST /api/semilla quita las tarjetas de asistencia antiguas', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  // Se planta una asistencia vieja, como si viniera de una version anterior.
  await pedir('/api/tareas', { metodo: 'POST', cuerpo: { titulo: 'Asistir a clase de Arquitectura', tipo: 'clase', fecha: claveHoy(), plantilla: true } });
  const antes = await pedir('/api/estado');
  assert.ok(antes.datos.tareas.some((x) => x.titulo.startsWith('Asistir a clase')));

  const r = await pedir('/api/semilla', { metodo: 'POST', cuerpo: { reemplazar: true } });
  assert.strictEqual(r.estado, 200);
  assert.ok(r.datos.asistenciaRetirada >= 1, `deberia retirar al menos una: ${JSON.stringify(r.datos)}`);

  const despues = await pedir('/api/estado');
  assert.ok(!despues.datos.tareas.some((x) => x.titulo.startsWith('Asistir a clase')), 'ya no queda ninguna');
  assert.ok(despues.datos.tareas.some((x) => x.titulo === 'Repaso de Arquitectura'), 'pero si el repaso del dia siguiente');
});

test('POST /api/asistencia/prioridad-por-titulo reparte por nombre de clase', async (t) => {
  const { dirRaiz, pedir, cerrar } = await montarApp();
  t.after(cerrar);

  // Se clona la clase A en otra semana: mismo nombre, uid distinto.
  const rutaCache = path.join(dirRaiz, 'data', 'cache', 'eventos.json');
  const cache = JSON.parse(fs.readFileSync(rutaCache, 'utf8'));
  const original = cache.eventos.find((e) => e.uid === 'clase-a');
  cache.eventos.push({
    ...original,
    uid: 'clase-a-2',
    inicio: original.inicio + 7 * 86400000,
    fin: original.fin + 7 * 86400000,
  });
  fs.writeFileSync(rutaCache, JSON.stringify(cache));

  const r = await pedir('/api/asistencia/prioridad-por-titulo', {
    metodo: 'POST',
    cuerpo: { titulo: 'Arquitectura', prioridad: 5, excluirUid: 'clase-a' },
  });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.cambiadas, 1, 'solo la clon, que es la que no se excluye');

  const despues = await pedir('/api/estado');
  assert.strictEqual(despues.datos.eventos.find((e) => e.uid === 'clase-a-2').asistencia.prioridad, 5);
  assert.strictEqual(despues.datos.eventos.find((e) => e.uid === 'clase-b').asistencia.prioridad, 3, 'la otra asignatura no se toca');
});

test('POST /api/asistencia/prioridad-por-titulo con un titulo que no existe no cambia nada', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  const r = await pedir('/api/asistencia/prioridad-por-titulo', {
    metodo: 'POST',
    cuerpo: { titulo: 'Clase que no existe', prioridad: 5 },
  });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.cambiadas, 0);
});

test('POST /api/tareas/prioridad-por-titulo reparte por nombre de tarea', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  for (const fecha of ['2026-10-01', '2026-10-08', '2026-10-15']) {
    await pedir('/api/tareas', { metodo: 'POST', cuerpo: { titulo: 'Repaso de mates', tipo: 'repaso', fecha, prioridad: 2 } });
  }
  await pedir('/api/tareas', { metodo: 'POST', cuerpo: { titulo: 'Otra cosa', tipo: 'repaso', fecha: '2026-10-02', prioridad: 2 } });

  const r = await pedir('/api/tareas/prioridad-por-titulo', {
    metodo: 'POST',
    cuerpo: { titulo: 'Repaso de mates', prioridad: 5 },
  });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.cambiadas, 3);

  const estado = await pedir('/api/estado');
  const mates = estado.datos.tareas.filter((x) => x.titulo === 'Repaso de mates');
  assert.strictEqual(mates.length, 3);
  assert.ok(mates.every((x) => x.prioridad === 5), 'las tres se suben');
  assert.strictEqual(estado.datos.tareas.find((x) => x.titulo === 'Otra cosa').prioridad, 2, 'las de otro nombre no se tocan');
});

test('prioridad-por-titulo en tareas respeta excluirId', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  const a = await pedir('/api/tareas', { metodo: 'POST', cuerpo: { titulo: 'Semaforo', tipo: 'repaso', fecha: '2026-10-05', prioridad: 1 } });
  await pedir('/api/tareas', { metodo: 'POST', cuerpo: { titulo: 'Semaforo', tipo: 'repaso', fecha: '2026-10-06', prioridad: 1 } });

  const r = await pedir('/api/tareas/prioridad-por-titulo', {
    metodo: 'POST',
    cuerpo: { titulo: 'Semaforo', prioridad: 4, excluirId: a.datos.id },
  });
  assert.strictEqual(r.datos.cambiadas, 1, 'solo la que no se excluye');

  const estado = await pedir('/api/estado');
  assert.strictEqual(estado.datos.tareas.find((x) => x.id === a.datos.id).prioridad, 1, 'la excluida se queda como estaba');
});

test('prioridad-por-titulo con un titulo vacio da error, no borra nada', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  const r = await pedir('/api/tareas/prioridad-por-titulo', { metodo: 'POST', cuerpo: { titulo: '   ', prioridad: 5 } });
  assert.ok(r.estado >= 400, `deberia fallar: ${r.estado}`);
});
