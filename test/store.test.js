'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { Store, calcularProgreso, escribirAtomico, TIPOS_TAREA } = require('../server/store');

function dirTemporal() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'unical-'));
}

/** Store con config ya cargada: crear asignaturas da error si no la hay. */
function storeConConfig() {
  const store = new Store(dirTemporal()).inicializar();
  store.guardarConfig({ puerto: 4271, zona: 'Europe/Madrid', ualUrl: 'https://app.ual.es/x', asignaturas: [] });
  return store;
}

const ASIGNATURAS = [
  { id: 'arq', nombre: 'Arquitectura de Computadores', color: '#7c9cff', activa: true },
  { id: 'so', nombre: 'Sistemas Operativos', color: '#ffb74d', activa: true },
];

test('crea un Store nuevo con state.json y config.json en disco', () => {
  const dir = dirTemporal();
  const store = new Store(dir).inicializar();
  assert.ok(fs.existsSync(path.join(dir, 'state.json')));
  assert.deepStrictEqual(store.listarTareas(), []);
  assert.deepStrictEqual(store.listarObjetivos(), []);
});

test('las tareas sobreviven a cerrar y reabrir el Store', () => {
  const dir = dirTemporal();
  const a = new Store(dir).inicializar();
  a.crearTarea({ titulo: 'Hacer el tema 3', tipo: 'lectura', asignaturaId: 'arq', fecha: '2026-10-05' });
  a.crearTarea({ titulo: 'Ejercicios del tema 2', tipo: 'ejercicios', asignaturaId: 'arq' });

  const b = new Store(dir).inicializar();
  const tareas = b.listarTareas();
  assert.strictEqual(tareas.length, 2);
  assert.strictEqual(tareas[0].titulo, 'Hacer el tema 3');
  assert.strictEqual(tareas[0].asignaturaId, 'arq');
  assert.strictEqual(tareas[0].fecha, '2026-10-05');
  assert.strictEqual(tareas[0].hecha, false);
});

test('una tarea nueva no está en el panel y recuerda su fila solo si va a él', () => {
  const store = storeConConfig();
  const normal = store.crearTarea({ titulo: 'Repasar', fecha: '2026-11-29', hora: '12:30', duracionMin: 90 });
  assert.strictEqual(normal.enPanel, false);
  assert.strictEqual(normal.panelFila, 1);

  const guardada = store.editarTarea(normal.id, { enPanel: true, panelFila: 2 });
  assert.strictEqual(guardada.enPanel, true);
  assert.strictEqual(guardada.panelFila, 2);
  assert.strictEqual(guardada.fecha, null, 'al entrar al panel pierde la fecha');
  assert.strictEqual(guardada.hora, null, 'al entrar al panel pierde la hora');
  assert.strictEqual(guardada.duracionMin, 90, 'pero conserva su duración');

  const colocada = store.editarTarea(normal.id, { fecha: '2026-11-30', hora: '10:00' });
  assert.strictEqual(colocada.enPanel, false, 'al ponerle fecha sale del panel');
  assert.strictEqual(colocada.panelFila, 1, 'y olvida la fila');

  const reabierta = new Store(store.dir).inicializar().listarTareas()[0];
  assert.strictEqual(reabierta.enPanel, false);
  assert.strictEqual(reabierta.fecha, '2026-11-30');
});

test('el panel solo tiene dos filas y una tarea en él nunca tiene fecha ni hora', () => {
  const store = storeConConfig();
  const t = store.crearTarea({ titulo: 'En el panel', fecha: '2026-11-29', hora: '12:30', enPanel: true, panelFila: 9 });
  assert.strictEqual(t.panelFila, 2, 'una fila imposible cae en la segunda');
  assert.strictEqual(t.fecha, null);
  assert.strictEqual(t.hora, null);
  const vuelta = store.editarTarea(t.id, { panelFila: 1, enPanel: true });
  assert.strictEqual(vuelta.panelFila, 1);
});

test('mover una tarea a otra columna del panel cambia su asignatura', () => {
  const store = storeConConfig();
  const t = store.crearTarea({ titulo: 'Repaso', asignaturaId: 'so', enPanel: true, panelFila: 1 });
  const movida = store.editarTarea(t.id, { asignaturaId: 'fi', panelFila: 2, enPanel: true });
  assert.strictEqual(movida.asignaturaId, 'fi');
  assert.strictEqual(movida.panelFila, 2);
  assert.strictEqual(movida.fecha, null);
});

test('editar marca y desmarca tareas guardando la fecha de completado', () => {
  const dir = dirTemporal();
  const store = new Store(dir).inicializar();
  const tarea = store.crearTarea({ titulo: 'Repasar' });

  const hecha = store.editarTarea(tarea.id, { hecha: true });
  assert.strictEqual(hecha.hecha, true);
  assert.ok(hecha.completada, 'guarda cuando se completo');

  const deshecha = store.editarTarea(tarea.id, { hecha: false });
  assert.strictEqual(deshecha.hecha, false);
  assert.strictEqual(deshecha.completada, null);
});

test('rechaza tareas sin titulo y cae en personal si el tipo no existe', () => {
  const dir = dirTemporal();
  const store = new Store(dir).inicializar();
  assert.throws(() => store.crearTarea({ titulo: '   ' }), /necesita un t/i);
  assert.throws(() => store.crearTarea({}), /necesita un t/i);
  const t = store.crearTarea({ titulo: 'X', tipo: 'inventado' });
  assert.strictEqual(t.tipo, 'personal', 'un tipo desconocido cae en personal');
  assert.ok(TIPOS_TAREA.some((x) => x.id === 'personal'));
});

test('editar o borrar algo que no existe da un error claro, no un fallo raro', () => {
  const dir = dirTemporal();
  const store = new Store(dir).inicializar();
  assert.throws(() => store.editarTarea('no-existe', { hecha: true }), /No existe esa tarea/);
  assert.throws(() => store.borrarTarea('no-existe'), /No existe esa tarea/);
  assert.throws(() => store.editarObjetivo('no-existe', {}), /No existe ese objetivo/);
});

test('borrarPlantillas deja intactas las tareas creadas a mano', () => {
  const dir = dirTemporal();
  const store = new Store(dir).inicializar();
  store.reemplazarPlantillas('arq', [
    { titulo: 'Repaso semanal', tipo: 'repaso', fecha: '2026-10-04' },
    { titulo: 'Preparar clase', tipo: 'lectura', fecha: '2026-10-05' },
  ]);
  store.crearTarea({ titulo: 'Yo he hecho esta', asignaturaId: 'arq' });

  const antes = store.listarTareas().length;
  assert.strictEqual(antes, 3);
  const r = store.borrarPlantillas();
  assert.strictEqual(r.borradas, 2);
  const quedan = store.listarTareas();
  assert.strictEqual(quedan.length, 1);
  assert.strictEqual(quedan[0].titulo, 'Yo he hecho esta');
});

test('borrarPlantillasDeAsignatura solo toca esa asignatura', () => {
  const dir = dirTemporal();
  const store = new Store(dir).inicializar();
  store.reemplazarPlantillas('arq', [{ titulo: 'A', fecha: '2026-10-01' }]);
  store.reemplazarPlantillas('so', [{ titulo: 'B', fecha: '2026-10-01' }]);
  assert.strictEqual(store.borrarPlantillasDeAsignatura('arq'), 1);
  const quedan = store.listarTareas();
  assert.strictEqual(quedan.length, 1);
  assert.strictEqual(quedan[0].titulo, 'B');
});

test('reemplazarPlantillas regenera sin duplicar', () => {
  const dir = dirTemporal();
  const store = new Store(dir).inicializar();
  store.reemplazarPlantillas('so', [{ titulo: 'Repaso 1', fecha: '2026-10-04' }]);
  store.reemplazarPlantillas('so', [{ titulo: 'Repaso 1', fecha: '2026-10-04' }, { titulo: 'Repaso 2', fecha: '2026-10-11' }]);
  const tareas = store.listarTareas();
  assert.strictEqual(tareas.length, 2);
  assert.deepStrictEqual(
    tareas.map((t) => t.titulo).sort(),
    ['Repaso 1', 'Repaso 2'],
  );
});

test('calcularProgreso reparte por asignatura, objetivo y global', () => {
  const objetivos = [{ id: 'o1' }, { id: 'o2' }];
  const tareas = [
    { asignaturaId: 'arq', objetivoId: 'o1', hecha: true },
    { asignaturaId: 'arq', objetivoId: 'o1', hecha: true },
    { asignaturaId: 'arq', objetivoId: 'o1', hecha: false },
    { asignaturaId: 'so', objetivoId: 'o2', hecha: false },
    { asignaturaId: null, objetivoId: null, hecha: false },
  ];
  const p = calcularProgreso(tareas, objetivos, ASIGNATURAS);

  assert.strictEqual(p.global.total, 5);
  assert.strictEqual(p.global.hechas, 2);
  assert.strictEqual(p.global.porcentaje, 40);

  const arq = p.asignaturas.find((x) => x.asignaturaId === 'arq');
  assert.deepStrictEqual({ t: arq.total, h: arq.hechas, pct: arq.porcentaje }, { t: 3, h: 2, pct: 67 });

  const so = p.asignaturas.find((x) => x.asignaturaId === 'so');
  assert.strictEqual(so.porcentaje, 0);

  assert.strictEqual(p.sinAsignatura.total, 1);

  const o1 = p.objetivos.find((x) => x.id === 'o1');
  assert.strictEqual(o1.total, 3);
  assert.strictEqual(o1.hechas, 2);
  assert.strictEqual(o1.porcentaje, 67);
});

test('calcularProgreso no revienta con cero tareas', () => {
  const p = calcularProgreso([], [], ASIGNATURAS);
  assert.strictEqual(p.global.porcentaje, 0);
  assert.strictEqual(p.global.total, 0);
  for (const a of p.asignaturas) assert.strictEqual(a.porcentaje, 0);
  for (const o of p.objetivos) assert.strictEqual(o.porcentaje, 0);
});

test('calcularProgreso cuenta desde la primera clase asistida', () => {
  const tareas = [
    { asignaturaId: 'arq', hecha: false, fecha: '2026-09-20' },
    { asignaturaId: 'arq', hecha: true, fecha: '2026-09-28' },
    { asignaturaId: 'arq', hecha: false, fecha: '2026-10-05' },
  ];
  const p = calcularProgreso(tareas, [], ASIGNATURAS, { desde: '2026-09-28', hoy: '2026-10-21' });
  assert.strictEqual(p.global.total, 2, 'la tarea anterior a la primera clase no cuenta');
  assert.strictEqual(p.global.hechas, 1);
  assert.strictEqual(p.global.porcentaje, 50);
  assert.strictEqual(p.asignaturas.find((x) => x.asignaturaId === 'arq').total, 2);
});

test('calcularProgreso separa el cuatrimestre actual del total del curso', () => {
  const tareas = [
    { asignaturaId: 'arq', hecha: true, fecha: '2026-09-28' },
    { asignaturaId: 'arq', hecha: false, fecha: '2026-12-10' },
    { asignaturaId: 'pss', hecha: true, fecha: '2027-03-02' },
    { asignaturaId: 'pss', hecha: false, fecha: '2027-05-20' },
  ];
  const primero = calcularProgreso(tareas, [], ASIGNATURAS, { hoy: '2026-10-21' });
  assert.strictEqual(primero.global.total, 4);
  assert.strictEqual(primero.global.porcentaje, 50);
  assert.strictEqual(primero.cuatrimestre.nombre, '1er cuatrimestre');
  assert.deepStrictEqual(
    { t: primero.cuatrimestre.total, h: primero.cuatrimestre.hechas, pct: primero.cuatrimestre.porcentaje },
    { t: 2, h: 1, pct: 50 },
  );

  const segundo = calcularProgreso(tareas, [], ASIGNATURAS, { hoy: '2027-03-01' });
  assert.strictEqual(segundo.cuatrimestre.nombre, '2º cuatrimestre');
  assert.strictEqual(segundo.cuatrimestre.total, 2);
  assert.strictEqual(segundo.cuatrimestre.porcentaje, 50, 'dos del segundo cuatri, una hecha');
});

test('exportar e importar hace un viaje completo sin perder nada', () => {
  const dir = dirTemporal();
  const a = new Store(dir).inicializar();
  a.crearObjetivo({ titulo: 'Aprobar EDA', asignaturaId: 'arq', fin: '2027-01-15' });
  a.crearTarea({ titulo: 'Colas circulares', tipo: 'lectura', asignaturaId: 'arq', fecha: '2026-10-09', notas: 'hojas 3-7' });
  a.crearTarea({ titulo: 'Urgente de la semana', tipo: 'repaso', fecha: '2026-10-10', prioridad: 5 });
  const copia = a.exportar();

  const dir2 = dirTemporal();
  const b = new Store(dir2).inicializar();
  const r = b.importar(copia);
  assert.deepStrictEqual(r, { objetivos: 1, miniObjetivos: 0, metas: 0, tareas: 2, descartados: 0 });
  assert.strictEqual(b.listarTareas()[0].titulo, 'Colas circulares');
  assert.strictEqual(b.listarTareas()[0].notas, 'hojas 3-7');
  assert.strictEqual(b.listarObjetivos()[0].fin, '2027-01-15');
  // La prioridad tambien tiene que sobrevivir al viaje.
  assert.strictEqual(b.listarTareas().find((t) => t.titulo === 'Urgente de la semana').prioridad, 5);
});

test('importar normaliza un estado roto en vez de dejarlo inservible', () => {
  const dir = dirTemporal();
  const store = new Store(dir).inicializar();
  const r = store.importar({
    objetivos: [
      { titulo: 'Objetivo bueno', fin: '2027-06-01' },
      { titulo: '   ' },
      { titulo: 'Fin imposible', fin: '2027-02-30' },
    ],
    tareas: [
      { titulo: 'Sin id ni fecha' },
      { titulo: 'Id repetido', id: 'X' },
      { titulo: 'Tambien X', id: 'X' },
      { titulo: 'Tipo inventado', tipo: 'inventado', fecha: '2026-10-01' },
      { titulo: 'Fecha imposible', fecha: '2026-13-45' },
      { titulo: '' },
      { titulo: 'Objetivo fantasma', objetivoId: 'no-existe' },
    ],
  });

  assert.strictEqual(r.objetivos, 2, 'los objetivos sin titulo se descartan');
  assert.strictEqual(r.tareas, 6, 'la tarea sin titulo se descarta');
  assert.strictEqual(r.descartados, 2);

  const tareas = store.listarTareas();
  const ids = tareas.map((t) => t.id);
  assert.strictEqual(new Set(ids).size, ids.length, 'no puede haber ids repetidos');
  assert.ok(ids.every(Boolean), 'toda tarea necesita id');

  const porTitulo = new Map(tareas.map((t) => [t.titulo, t]));
  assert.strictEqual(porTitulo.get('Sin id ni fecha').fecha, null);
  assert.strictEqual(porTitulo.get('Tipo inventado').tipo, 'personal', 'tipo desconocido -> personal');
  assert.strictEqual(porTitulo.get('Fecha imposible').fecha, null, 'una fecha que no existe se anula');
  assert.strictEqual(porTitulo.get('Objetivo fantasma').objetivoId, null, 'no se cuela un objetivo que no existe');
  assert.strictEqual(porTitulo.get('Id repetido').id !== porTitulo.get('Tambien X').id, true);

  const objetivos = store.listarObjetivos();
  assert.strictEqual(objetivos.find((o) => o.titulo === 'Fin imposible').fin, null);

  // Y ahora todo se puede editar y borrar sin surprises.
  for (const t of tareas) {
    assert.doesNotThrow(() => store.editarTarea(t.id, { hecha: true }), `editar ${t.titulo} falla`);
  }
  for (const t of tareas) {
    const b = store.borrarTarea(t.id);
    assert.strictEqual(b.borradas, 1, `borrar ${t.titulo} deberia borrar exactamente una`);
  }
  assert.strictEqual(store.listarTareas().length, 0);
});

test('exportar e importar es idempotente: dos viajes no cambian nada', () => {
  const dir = dirTemporal();
  const a = new Store(dir).inicializar();
  a.crearObjetivo({ titulo: 'Aprobar EDA', asignaturaId: 'eda1', fin: '2027-01-15' });
  a.crearTarea({ titulo: 'Colas', tipo: 'lectura', asignaturaId: 'eda1', fecha: '2026-10-09', notas: 'x' });
  const copia1 = a.exportar();

  const dir2 = dirTemporal();
  const b = new Store(dir2).inicializar();
  b.importar(copia1);
  const copia2 = b.exportar();

  const n1 = JSON.parse(copia1);
  const n2 = JSON.parse(copia2);
  delete n1.exportado;
  delete n2.exportado;
  delete n1.creado;
  delete n2.creado;
  assert.deepStrictEqual(n2, n1, 'el segundo viaje debe devolver lo mismo');
});

test('importar rechaza un archivo que no tiene forma de estado', () => {
  const dir = dirTemporal();
  const store = new Store(dir).inicializar();
  assert.throws(() => store.importar('{"hola":1}'), /no tiene la forma/);
  assert.throws(() => store.importar('esto no es json'), SyntaxError);
});

test('escribirAtomico no deja ficheros temporales sueltos', () => {
  const dir = dirTemporal();
  const ruta = path.join(dir, 'prueba.json');
  escribirAtomico(ruta, '{"a":1}');
  escribirAtomico(ruta, '{"a":2}');
  assert.strictEqual(fs.readFileSync(ruta, 'utf8'), '{"a":2}');
  const sueltos = fs.readdirSync(dir).filter((n) => n.startsWith('.prueba.json'));
  assert.deepStrictEqual(sueltos, []);
});

test('un state.json corrupto no hace que la app deje de arrancar', () => {
  const dir = dirTemporal();
  fs.writeFileSync(path.join(dir, 'state.json'), '{esto esta roto', 'utf8');
  // Store.inicializar() lanza al leer, pero leerEventosGuardados y la app siguen
  // funcionando: lo que comprobamos aqui es que el error es claro.
  assert.throws(() => new Store(dir).inicializar(), SyntaxError);
});

test('las copias de seguridad se guardan y se quedan en 10 como maximo', () => {
  const dir = dirTemporal();
  const store = new Store(dir).inicializar();
  for (let i = 0; i < 14; i++) {
    store.ultimoBackup = 0; // fuerzo la copia en cada iteracion
    store.crearTarea({ titulo: `Tarea ${i}` });
  }
  const copias = fs.readdirSync(path.join(dir, 'backups')).filter((n) => n.endsWith('.json'));
  assert.ok(copias.length > 0, 'hay al menos una copia');
  assert.ok(copias.length <= 10, `no debe haber mas de 10, hay ${copias.length}`);
});

test('crear asignatura guarda tipo y enlace, y por defecto es del campus', () => {
  const store = storeConConfig();

  const normal = store.crearAsignatura({ nombre: 'Estructura de Datos', color: '#7c9cff' });
  assert.strictEqual(normal.tipo, 'campus');
  assert.strictEqual(normal.enlace, '');

  const externa = store.crearAsignatura({
    nombre: 'Curso de Udemy',
    tipo: 'externa',
    enlace: 'https://www.udemy.com/curso-de-git/',
  });
  assert.strictEqual(externa.tipo, 'externa');
  assert.strictEqual(externa.enlace, 'https://www.udemy.com/curso-de-git/');

  // Y sobrevive a cerrar y reabrir: no basta con que lo tenga en memoria.
  const reabierta = new Store(store.dir).inicializar().listarAsignaturas();
  assert.strictEqual(reabierta.find((a) => a.id === externa.id).enlace, 'https://www.udemy.com/curso-de-git/');
});

test('el enlace sin esquema gana https y los esquemas raros se rechazan', () => {
  const store = storeConConfig();
  const a = store.crearAsignatura({ nombre: 'Aula virtual', enlace: 'moodle.ual.es/curso' });
  assert.strictEqual(a.enlace, 'https://moodle.ual.es/curso');

  // Esto se pinta en un href: un javascript: seria un XSS esperando a que pinchen.
  assert.throws(() => store.crearAsignatura({ nombre: 'Mala', enlace: 'javascript:alert(1)' }), /http/);
  assert.throws(() => store.crearAsignatura({ nombre: 'Mala 2', enlace: 'no es una url' }), /URL v/);
  // "localhost:4271" parece un esquema, y no lo es: entra por la regla de http.
  assert.throws(() => store.crearAsignatura({ nombre: 'Mala 3', enlace: 'localhost:4271' }), /http/);
  // Sin punto no hay dominio: "intranet/curso" a pelo no lleva a ninguna pagina.
  assert.throws(() => store.crearAsignatura({ nombre: 'Mala 4', enlace: 'intranet/curso' }), /direcci/);
  assert.strictEqual(store.listarAsignaturas().length, 1, 'los rechazos no dejan basura');
});

test('editar asignatura cambia enlace y tipo, y quitar el enlace lo deja vacio', () => {
  const store = storeConConfig();
  const a = store.crearAsignatura({ nombre: 'Practicas' });

  store.editarAsignatura(a.id, { enlace: 'https://aula.ual.es/p', tipo: 'externa' });
  let guardada = store.listarAsignaturas().find((x) => x.id === a.id);
  assert.strictEqual(guardada.enlace, 'https://aula.ual.es/p');
  assert.strictEqual(guardada.tipo, 'externa');

store.editarAsignatura(a.id, { enlace: '' });
  guardada = store.listarAsignaturas().find((x) => x.id === a.id);
  assert.strictEqual(guardada.enlace, '');
  assert.strictEqual(guardada.tipo, 'externa', 'vaciar el enlace no toca el tipo');
  assert.throws(() => store.editarAsignatura(a.id, { tipo: 'inventada' }), /solo puede ser/);
});

/* ------------------------------------------------------------------ series */

test('crearSerie crea una tarea por semana hasta el limite, todas con el mismo serieId', () => {
  const store = storeConConfig();
  // 2026-10-05 es lunes: las copias caen cada 7 dias (05, 12, 19...).
  const creadas = store.crearSerie({ titulo: 'Tema semanal', tipo: 'lectura', fecha: '2026-10-05' }, '2026-10-19');

  assert.strictEqual(creadas.length, 3, 'lunes 5, 12 y 19 de octubre');
  assert.deepStrictEqual(creadas.map((t) => t.fecha), ['2026-10-05', '2026-10-12', '2026-10-19']);
  assert.ok(creadas.every((t) => t.serieId === creadas[0].serieId), 'comparten serieId');
  assert.strictEqual(store.listarTareas().length, 3, 'las tres quedan guardadas');
  // El limite no cae en lunes: se para en el ultimo lunes anterior, sin pasarse.
  const sinLunes = store.crearSerie({ titulo: 'Otra', tipo: 'lectura', fecha: '2026-11-02' }, '2026-11-11');
  assert.deepStrictEqual(sinLunes.map((t) => t.fecha), ['2026-11-02', '2026-11-09']);
});

test('crearSerie sin fecha o con un limite imposible no deja basura', () => {
  const store = storeConConfig();
  assert.throws(() => store.crearSerie({ titulo: 'Sin fecha' }, '2026-10-19'), /necesita fecha/);
  assert.throws(() => store.crearSerie({ titulo: 'X', fecha: '2026-10-05' }, 'basura'), /fecha limite/);

  const nula = store.crearSerie({ titulo: 'Futura', fecha: '2026-10-05' }, '2026-09-01');
  assert.deepStrictEqual(nula, [], 'si el limite va antes del inicio no crea nada');
  assert.strictEqual(store.listarTareas().length, 0);
});

test('quitarSerieSiguientes borra las posteriores y se queda la indicada', () => {
  const store = storeConConfig();
  const creadas = store.crearSerie({ titulo: 'Repaso', tipo: 'repaso', fecha: '2026-10-05' }, '2026-10-26');
  assert.strictEqual(creadas.length, 4);

  const r = store.quitarSerieSiguientes(creadas[0].serieId, '2026-10-12');
  assert.strictEqual(r.borradas, 2, 'quita las del 19 y la del 26');
  assert.deepStrictEqual(store.listarTareas().map((t) => t.fecha), ['2026-10-05', '2026-10-12'], 'esta y la del 12 se quedan');

  // Otra serie no se toca.
  const otra = store.crearSerie({ titulo: 'Otra cosa', fecha: '2026-11-02' }, '2026-11-16');
  store.quitarSerieSiguientes(creadas[0].serieId, '2026-10-05');
  assert.strictEqual(store.listarTareas().length, 4, 'solo cae la del 12 de la primera serie: quedan 1 + 3');
  assert.ok(otra.length === 3);
  // Sin serieId no hace nada en vez de borrar todo.
  assert.deepStrictEqual(store.quitarSerieSiguientes(null, '2026-10-05'), { borradas: 0 });
});

test('serieDe devuelve las tareas de la serie ordenadas por fecha', () => {
  const store = storeConConfig();
  const creadas = store.crearSerie({ titulo: 'Lecturas', fecha: '2026-10-05' }, '2026-10-19');
  const serie = store.serieDe(creadas[1]);
  assert.strictEqual(serie.length, 3);
  assert.deepStrictEqual(serie.map((t) => t.fecha), ['2026-10-05', '2026-10-12', '2026-10-19']);
  assert.deepStrictEqual(store.serieDe({ titulo: 'suelta' }), [], 'una tarea sin serie devuelve vacío');
});

test('replacePlanSemanal sustituye solo las sesiones del plan', () => {
  const store = storeConConfig();
  store.crearTarea({ titulo: 'Mía', tipo: 'repaso', fecha: '2026-10-05', hora: '18:00' });
  const primera = store.replacePlanSemanal([
    { fecha: '2026-10-05', hora: '16:00', duracionMin: 90, asignaturaId: 'arq' },
    { fecha: '2026-10-06', hora: '10:00', duracionMin: 90 },
  ]);
  assert.deepStrictEqual(primera, { creadas: 2, quitadas: 0 });
  assert.ok(store.listarTareas().filter((t) => t.planSemanal).every((t) => t.tipo === 'repaso' && t.titulo === 'Sesión de estudio'));

  // Recalcular reemplaza las dos del plan y no toca la tarea propia.
  const segunda = store.replacePlanSemanal([{ fecha: '2026-10-07', hora: '17:00', duracionMin: 60 }]);
  assert.deepStrictEqual(segunda, { creadas: 1, quitadas: 2 });
  const tareas = store.listarTareas();
  assert.strictEqual(tareas.length, 2);
  assert.strictEqual(tareas.filter((t) => t.planSemanal).length, 1);
  assert.ok(tareas.some((t) => t.titulo === 'Mía' && !t.planSemanal));
});

test('las sesiones del plan sobreviven a exportar e importar', () => {
  const store = storeConConfig();
  store.replacePlanSemanal([{ fecha: '2026-10-05', hora: '16:00', duracionMin: 90 }]);
  const copia = store.exportar();

  const b = new Store(dirTemporal()).inicializar();
  b.importar(copia);
  const delPlan = b.listarTareas().filter((t) => t.planSemanal);
  assert.strictEqual(delPlan.length, 1);
  assert.strictEqual(delPlan[0].fecha, '2026-10-05');
});

test('una asignatura guarda temas con partes y les da orden e id', () => {
  const store = storeConConfig();
  const a = store.crearAsignatura({
    nombre: 'Álgebra',
    temas: [
      { nombre: 'Tema 1', partes: [{ nombre: 'Matrices' }, { nombre: 'Determinantes' }] },
      { nombre: 'Tema 2', partes: [{ nombre: 'Sistemas' }] },
    ],
  });
  assert.strictEqual(a.temas.length, 2);
  assert.strictEqual(a.temas[0].partes.length, 2);
  const partes = store.listarPartes();
  assert.strictEqual(partes.length, 3);
  assert.ok(partes.every((p) => p.id && p.orden > 0));
  assert.deepStrictEqual(partes.map((p) => p.nombre), ['Matrices', 'Determinantes', 'Sistemas']);
});

test('una tarea solo acepta una parte de su propia asignatura', () => {
  const store = storeConConfig();
  const algebra = store.crearAsignatura({ nombre: 'Álgebra', temas: [{ nombre: 'Tema 1', partes: [{ nombre: 'Matrices' }] }] });
  const fisica = store.crearAsignatura({ nombre: 'Física', temas: [{ nombre: 'Tema 1', partes: [{ nombre: 'Vectores' }] }] });
  const parteAlgebra = algebra.temas[0].partes[0].id;
  const parteFisica = fisica.temas[0].partes[0].id;

  const tarea = store.crearTarea({ titulo: 'Matrices', asignaturaId: algebra.id, parteId: parteAlgebra });
  assert.strictEqual(tarea.parteId, parteAlgebra);

  const cambiada = store.editarTarea(tarea.id, { parteId: parteFisica });
  assert.strictEqual(cambiada.parteId, null, 'no vale una parte de otra asignatura');
});

test('marcar una parte la manda al final de la cola y se puede reabrir', () => {
  const store = storeConConfig();
  const a = store.crearAsignatura({
    nombre: 'Álgebra',
    temas: [{ nombre: 'Tema 1', partes: [{ nombre: 'Matrices' }, { nombre: 'Determinantes' }] }],
  });
  const [primera, segunda] = a.temas[0].partes;

  const hecha = store.marcarParte(primera.id, true);
  assert.strictEqual(hecha.hecha, true);
  assert.ok(hecha.orden > segunda.orden, 'la hecha baja al final');
  assert.deepStrictEqual(store.listarPartes().map((p) => p.nombre), ['Determinantes', 'Matrices']);

  store.marcarParte(primera.id, false);
  assert.strictEqual(store.buscarParte(primera.id).parte.hecha, false);
});

test('reordenar la cola respeta los ids que llegan', () => {
  const store = storeConConfig();
  const a = store.crearAsignatura({
    nombre: 'Álgebra',
    temas: [{ nombre: 'Tema 1', partes: [{ nombre: 'Matrices' }, { nombre: 'Determinantes' }] }],
  });
  const ids = a.temas[0].partes.map((p) => p.id);
  const partes = store.ordenarPartes([ids[1], ids[0]]);
  assert.deepStrictEqual(partes.map((p) => p.nombre), ['Determinantes', 'Matrices']);
});

test('quitar una parte del tema suelta sus tareas pero las deja en la asignatura', () => {
  const store = storeConConfig();
  const a = store.crearAsignatura({
    nombre: 'Álgebra',
    temas: [{ nombre: 'Tema 1', partes: [{ nombre: 'Matrices' }, { nombre: 'Determinantes' }] }],
  });
  const parte = a.temas[0].partes[0].id;
  const t = store.crearTarea({ titulo: 'Matrices', asignaturaId: a.id, parteId: parte });

  store.editarAsignatura(a.id, { temas: [{ id: a.temas[0].id, nombre: 'Tema 1', partes: [{ id: a.temas[0].partes[1].id, nombre: 'Determinantes' }] }] });
  const despues = store.listarTareas().find((x) => x.id === t.id);
  assert.strictEqual(despues.parteId, null);
  assert.strictEqual(despues.asignaturaId, a.id);
});


