'use strict';

// Prioridad de tareas (1-5) y CRUD de asignaturas. Las dos cosas van juntas
// porque al borrar una asignatura hay que decidir que pasa con las tareas que
// tenian asignadas, y esa decision se nota en el progreso.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { Store, prioridadValida, colorValida, completarEstado, PRIORIDAD_POR_DEFECTO } = require('../server/store');
const { crearServidor } = require('../server/app');
const feeds = require('../server/feeds');

function dirTemporal() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'unical-ap-'));
}

/** Store con la config puesta, igual que hace server/app.js al arrancar. */
function storeConConfig(dir) {
  const store = new Store(dir).inicializar();
  store.guardarConfig(feeds.configPorDefecto());
  return store;
}

/* ------------------------------------------------------------------ prioridad */

test('una tarea nueva nace con prioridad normal, ni urgente ni olvidable', () => {
  const store = new Store(dirTemporal()).inicializar();
  const tarea = store.crearTarea({ titulo: 'Repasar tema 2' });
  assert.strictEqual(tarea.prioridad, PRIORIDAD_POR_DEFECTO);
  assert.strictEqual(tarea.prioridad, 3);
});

test('la prioridad se guarda entre 1 y 5 y se recorta por los extremos', () => {
  assert.strictEqual(prioridadValida(5), 5);
  assert.strictEqual(prioridadValida(1), 1);
  assert.strictEqual(prioridadValida(0), 1, 'por debajo de 1 se sube a 1');
  assert.strictEqual(prioridadValida(9), 5, 'por encima de 5 se baja a 5');
  assert.strictEqual(prioridadValida(4.6), 5, 'se redondea');
  assert.strictEqual(prioridadValida(-3), 1);
});

test('prioridades imposibles caen en la de por defecto en vez de romper nada', () => {
  assert.strictEqual(prioridadValida('urgente'), PRIORIDAD_POR_DEFECTO);
  assert.strictEqual(prioridadValida(null), PRIORIDAD_POR_DEFECTO, 'un null es "no dicho", no prioridad 1');
  assert.strictEqual(prioridadValida(''), PRIORIDAD_POR_DEFECTO, 'un campo vacio tampoco es prioridad 1');
  assert.strictEqual(prioridadValida(undefined), PRIORIDAD_POR_DEFECTO);
  assert.strictEqual(prioridadValida({}), PRIORIDAD_POR_DEFECTO);
});

test('editar con prioridad nula deja la que ya tenia, no la baja a 1', () => {
  const store = new Store(dirTemporal()).inicializar();
  const tarea = store.crearTarea({ titulo: 'Ensayo', prioridad: 4 });
  store.editarTarea(tarea.id, { prioridad: null });
  assert.strictEqual(store.listarTareas()[0].prioridad, 4, 'un null no puede degradar la prioridad');
});

test('se puede cambiar la prioridad de una tarea y se queda guardada', () => {
  const dir = dirTemporal();
  const store = new Store(dir).inicializar();
  const tarea = store.crearTarea({ titulo: 'Entregar la práctica', prioridad: 5 });
  assert.strictEqual(tarea.prioridad, 5);

  store.editarTarea(tarea.id, { prioridad: 2 });
  assert.strictEqual(store.listarTareas()[0].prioridad, 2);

  const reabierto = new Store(dir).inicializar();
  assert.strictEqual(reabierto.listarTareas()[0].prioridad, 2, 'sobrevive al reinicio');
});

test('editar la prioridad con basura no rompe la que ya tenia', () => {
  const store = new Store(dirTemporal()).inicializar();
  const tarea = store.crearTarea({ titulo: 'Leer apuntes', prioridad: 4 });
  store.editarTarea(tarea.id, { prioridad: 'nada' });
  assert.strictEqual(store.listarTareas()[0].prioridad, 4, 'mantiene la anterior');
});

test('las tareas viejas sin prioridad se rellenan al cargar, no se rompen', () => {
  const dir = dirTemporal();
  const estadoViejo = {
    version: 1,
    objetivos: [{ id: 'o1', titulo: 'Aprobar', fin: null }],
    tareas: [{ id: 't1', titulo: 'Tarea antigua', tipo: 'lectura', hecha: false }],
  };
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(estadoViejo));

  const store = new Store(dir).inicializar();
  assert.strictEqual(store.listarTareas()[0].prioridad, 3);

  // Y sin pasar por el Store, por si se usa completarEstado suelto.
  const suelta = completarEstado({ version: 1, objetivos: [], tareas: [{ id: 'x', titulo: 'y' }] });
  assert.strictEqual(suelta.tareas[0].prioridad, 3);
});

/* ---------------------------------------------------------------- asignaturas */

test('crear una asignatura exige nombre y no deja repetidos', () => {
  const store = storeConConfig(dirTemporal());
  const nueva = store.crearAsignatura({ nombre: 'Lógica Matemática', semester: '1' });
  assert.ok(nueva.id, 'debe tener id');
  assert.strictEqual(nueva.nombre, 'Lógica Matemática');
  assert.strictEqual(nueva.activa, true);

  assert.throws(() => store.crearAsignatura({ nombre: '   ' }), /necesita un nombre/);
  assert.throws(() => store.crearAsignatura({ nombre: 'lógica matemática' }), /Ya existe/);
});

test('si no se da nombre corto ni color, se rellenan con algo usable', () => {
  const store = storeConConfig(dirTemporal());
  const a = store.crearAsignatura({ nombre: 'Geometría' });
  assert.strictEqual(a.corto, 'Geometría', 'el corto cae al nombre completo');
  assert.match(a.color, /^#[0-9a-f]{6}$/, 'el color sale de la paleta');
});

test('colorValida acepta hex y descarta lo que no lo es', () => {
  assert.strictEqual(colorValida('#AABBCC'), '#aabbcc', 'lo pasa a minusculas');
  assert.strictEqual(colorValida('rojo', 0), '#7c9cff', 'el primero de la paleta');
  assert.strictEqual(colorValida('rojo', 3), '#f87171', 'el que toque segun el sitio');
});

test('editar una asignatura le cambia nombre, corto, color, semestre y activa', () => {
  const store = storeConConfig(dirTemporal());
  const a = store.crearAsignatura({ nombre: 'Física', semester: '2' });
  store.editarAsignatura(a.id, { nombre: 'Física Cuántica', corto: 'Cuántica', color: '#34d399', semestre: '1', activa: false });

  const guardada = store.listarAsignaturas().find((x) => x.id === a.id);
  assert.strictEqual(guardada.nombre, 'Física Cuántica');
  assert.strictEqual(guardada.corto, 'Cuántica');
  assert.strictEqual(guardada.color, '#34d399');
  assert.strictEqual(guardada.semestre, '1');
  assert.strictEqual(guardada.activa, false);
});

test('no se puede renombrar una asignatura al nombre de otra', () => {
  const store = storeConConfig(dirTemporal());
  const a = store.crearAsignatura({ nombre: 'Álgebra' });
  const b = store.crearAsignatura({ nombre: 'Cálculo' });
  assert.throws(() => store.editarAsignatura(b.id, { nombre: 'álgebra' }), /Ya existe/);
  // La original sigue intacta tras el intento fallido.
  assert.strictEqual(store.listarAsignaturas().find((x) => x.id === a.id).nombre, 'Álgebra');
});

test('editar o borrar una asignatura que no existe avisa en vez de romperse', () => {
  const store = storeConConfig(dirTemporal());
  assert.throws(() => store.editarAsignatura('fantasma', { nombre: 'X' }), /No existe/);
  assert.throws(() => store.borrarAsignatura('fantasma'), /No existe/);
});

test('borrar una asignatura se lleva sus plantillas y suelta el resto de tareas', () => {
  const store = storeConConfig(dirTemporal());
  const a = store.crearAsignatura({ nombre: 'Historia Antigua' });

  // Una plantilla (se borra), dos tareas propias (se conservan sin asignatura).
  store.reemplazarPlantillas(a.id, [
    { titulo: 'Leer tema 1', tipo: 'lectura' },
    { titulo: 'Leer tema 2', tipo: 'lectura' },
  ]);
  const propia = store.crearTarea({ titulo: 'Seminario', asignaturaId: a.id });
  const deOtra = store.crearTarea({ titulo: 'Otra cosa', asignaturaId: null });
  const objetivo = store.crearObjetivo({ titulo: 'Aprobar Historia', asignaturaId: a.id });

  const r = store.borrarAsignatura(a.id);

  assert.strictEqual(r.plantillasBorradas, 2, 'las dos plantillas fuera');
  assert.strictEqual(r.tareasSueltas, 1, 'solo la tarea propia queda suelta');
  assert.strictEqual(r.objetivosSueltos, 1);
  assert.ok(!store.listarAsignaturas().some((x) => x.id === a.id), 'ya no esta en la config');

  const tareas = store.listarTareas();
  assert.strictEqual(tareas.length, 2, 'plantillas fuera, propia y otra siguen');
  assert.strictEqual(tareas.find((t) => t.id === propia.id).asignaturaId, null, 'la propia queda sin asignatura');
  assert.strictEqual(tareas.find((t) => t.id === deOtra.id).asignaturaId, null);
  assert.strictEqual(store.listarObjetivos().find((o) => o.id === objetivo.id).asignaturaId, null);
});

test('tras borrar una asignatura no queda ninguna tarea ni plantilla colgando de su id', () => {
  const store = storeConConfig(dirTemporal());
  const a = store.crearAsignatura({ nombre: 'Inglés Técnico' });
  store.reemplazarPlantillas(a.id, [{ titulo: 'Writing 1', tipo: 'lectura' }]);
  store.crearTarea({ titulo: 'Practice speaking', asignaturaId: a.id });

  store.borrarAsignatura(a.id);

  const huerfanas = store.listarTareas().filter((t) => t.asignaturaId === a.id);
  assert.deepStrictEqual(huerfanas, [], 'ninguna tarea apunta a un id que ya no existe');
  assert.ok(!store.listarTareas().some((t) => t.plantilla), 'no quedan plantillas de la asignatura');
});

test('sin configuracion cargada se niega en vez de escribir una config a medias', () => {
  const dir = dirTemporal();
  // A proposito sin guardar config: es lo que pasa si alguien usa el Store suelto.
  const store = new Store(dir).inicializar();
  assert.throws(() => store.crearAsignatura({ nombre: 'X' }), /No hay configuración cargada/);
  // Y sobre todo: no se ha escrito un config.json que se comería el resto de ajustes.
  assert.ok(!fs.existsSync(path.join(dir, 'config.json')));
});

test('borrar una asignatura sobrevive a cerrar y reabrir el Store', () => {
  const dir = dirTemporal();
  const store = storeConConfig(dir);
  const a = store.crearAsignatura({ nombre: 'Biología' });
  store.crearTarea({ titulo: 'Memorizar Cycling', asignaturaId: a.id });
  store.borrarAsignatura(a.id);

  const reabierto = new Store(dir).inicializar();
  assert.ok(!reabierto.listarAsignaturas().some((x) => x.id === a.id));
  assert.strictEqual(reabierto.listarTareas()[0].asignaturaId, null);
});

/* -------------------------------------------------------------------- rutas */

async function montarApp() {
  const dirRaiz = fs.mkdtempSync(path.join(os.tmpdir(), 'unical-ap-http-'));
  const dirCache = path.join(dirRaiz, 'data', 'cache');
  fs.mkdirSync(dirCache, { recursive: true });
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

test('POST /api/asignaturas da de alta una asignatura y la devuelve', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  const r = await pedir('/api/asignaturas', { metodo: 'POST', cuerpo: { nombre: 'Historia del Arte', corto: 'Arte' } });
  assert.strictEqual(r.estado, 201);
  assert.strictEqual(r.datos.nombre, 'Historia del Arte');
  assert.ok(r.datos.id);

  const estado = await pedir('/api/estado');
  assert.ok(estado.datos.config.asignaturas.some((a) => a.id === r.datos.id), 'aparece en /api/estado');
});

test('POST /api/asignaturas sin nombre responde 400 con el motivo', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);
  const r = await pedir('/api/asignaturas', { metodo: 'POST', cuerpo: {} });
  assert.strictEqual(r.estado, 400);
  assert.match(r.datos.error, /necesita un nombre/);
});

test('PATCH /api/asignaturas cambia los datos y se ven reflejados', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  const creada = await pedir('/api/asignaturas', { metodo: 'POST', cuerpo: { nombre: 'Química' } });
  const r = await pedir(`/api/asignaturas/${encodeURIComponent(creada.datos.id)}`, {
    metodo: 'PATCH',
    cuerpo: { nombre: 'Química Física', corto: 'Química', color: '#34d399' },
  });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.nombre, 'Química Física');
  assert.strictEqual(r.datos.color, '#34d399');
});

test('DELETE /api/asignaturas la quita y suelta lo que colgaba de ella', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  const creada = await pedir('/api/asignaturas', { metodo: 'POST', cuerpo: { nombre: 'Dibujo Técnico' } });
  const id = creada.datos.id;
  await pedir('/api/tareas', { metodo: 'POST', cuerpo: { titulo: 'Lámina 1', asignaturaId: id } });

  const r = await pedir(`/api/asignaturas/${encodeURIComponent(id)}`, { metodo: 'DELETE' });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.tareasSueltas, 1);

  const estado = await pedir('/api/estado');
  assert.ok(!estado.datos.config.asignaturas.some((a) => a.id === id));
  assert.strictEqual(estado.datos.tareas[0].asignaturaId, null);
});

test('borrar una asignatura que no existe responde 400 y no parte el servidor', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);
  const r = await pedir('/api/asignaturas/no-existe', { metodo: 'DELETE' });
  assert.strictEqual(r.estado, 400);
  assert.match(r.datos.error, /No existe/);

  const salud = await pedir('/api/salud');
  assert.strictEqual(salud.estado, 200, 'el servidor sigue en pie');
});

test('la prioridad viaja por la API: se crea, se lee y se cambia', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);

  const creada = await pedir('/api/tareas', { metodo: 'POST', cuerpo: { titulo: 'Examen de Stat', tipo: 'examen', prioridad: 5 } });
  assert.strictEqual(creada.datos.prioridad, 5);

  const estado = await pedir('/api/estado');
  assert.strictEqual(estado.datos.tareas[0].prioridad, 5, 'llega al cliente con la prioridad');

  const cambiada = await pedir(`/api/tareas/${encodeURIComponent(creada.datos.id)}`, { metodo: 'PATCH', cuerpo: { prioridad: 1 } });
  assert.strictEqual(cambiada.datos.prioridad, 1);
});

test('crear una tarea por la API sin prioridad devuelve la normal', async (t) => {
  const { pedir, cerrar } = await montarApp();
  t.after(cerrar);
  const r = await pedir('/api/tareas', { metodo: 'POST', cuerpo: { titulo: 'Tarea suelta' } });
  assert.strictEqual(r.datos.prioridad, 3);
});
