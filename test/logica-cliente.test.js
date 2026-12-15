'use strict';

// Carga public/app.js de verdad en un vm con un DOM minimo, para poder ejecutar
// su logica (filtros, escapado, pintado) sin abrir un navegador. Brave headless no
// arranca en este equipo, asi que esta es la forma fiable de comprobarlo.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RAIZ = path.join(__dirname, '..');
const FUENTE = fs.readFileSync(path.join(RAIZ, 'public', 'app.js'), 'utf8');

function elemento(sel) {
  return {
    _sel: sel,
    innerHTML: '',
    outerHTML: '',
    textContent: '',
    value: '',
    hidden: false,
    disabled: false,
    checked: false,
    dataset: {},
    style: {},
    children: [],
    classList: {
      _clases: new Set(),
      add(c) { this._clases.add(c); },
      remove(c) { this._clases.delete(c); },
      toggle(c, fuerza) { const on = fuerza === undefined ? !this._clases.has(c) : fuerza; if (on) this._clases.add(c); else this._clases.delete(c); return on; },
      contains(c) { return this._clases.has(c); },
    },
    appendChild(x) { this.children.push(x); return x; },
    removeChild() {},
    remove() {},
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    getAttribute() { return null; },
    removeAttribute() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    contains() { return false; },
    focus() {},
    blur() {},
    reset() {},
    submit() {},
    click() {},
    files: [],
  };
}

function estadoFalso() {
  return {
    ahora: Date.now(),
    tipos: [
      { id: 'clase', nombre: 'Asistir a clase', icono: '◉' },
      { id: 'lectura', nombre: 'Lectura', icono: '📖' },
      { id: 'repaso', nombre: 'Repaso', icono: '🔁' },
      { id: 'examen', nombre: 'Examen', icono: '🎯' },
      { id: 'personal', nombre: 'Personal', icono: '•' },
    ],
    config: {
      puerto: 4271,
      asignaturas: [
        { id: 'arq', nombre: 'Arquitectura de Computadores', corto: 'Arquitectura', color: '#7c9cff', activa: true },
        { id: 'so', nombre: 'Sistemas Operativos', corto: 'Sistemas Oper.', color: '#ffb74d', activa: true },
        { id: 'eda2', nombre: 'Estructura de Datos y Algoritmos II', corto: 'EDA II', color: '#60a5fa', activa: false },
      ],
    },
    objetivos: [{ id: 'o1', titulo: 'Aprobar todo', asignaturaId: null, fin: '2027-06-01', notas: '' }],
    tareas: [],
    eventos: [],
    eventosActualizados: new Date().toISOString(),
    fuentes: { ual: { ok: true, usados: 0, error: null }, google: { sinConfigurar: true } },
    progreso: {
      global: { total: 0, hechas: 0, porcentaje: 0 },
      asignaturas: [
        { asignaturaId: 'arq', total: 0, hechas: 0, porcentaje: 0 },
        { asignaturaId: 'so', total: 0, hechas: 0, porcentaje: 0 },
        { asignaturaId: 'eda2', total: 0, hechas: 0, porcentaje: 0 },
      ],
      objetivos: [{ id: 'o1', total: 0, hechas: 0, porcentaje: 0 }],
      sinAsignatura: { total: 0, hechas: 0, porcentaje: 0 },
    },
  };
}

function montarApp(datos, opciones = {}) {
  const cache = new Map();
  const document = {
    hidden: false,
    body: elemento('body'),
    querySelector(sel) {
      if (!cache.has(sel)) cache.set(sel, elemento(sel));
      return cache.get(sel);
    },
    querySelectorAll() { return []; },
    getElementById(id) { return this.querySelector(`#${id}`); },
    createElement() { return elemento('creado'); },
    addEventListener() {},
    removeEventListener() {},
  };
  if (opciones.datosIniciales) {
    document.querySelector('#datos-iniciales').textContent = JSON.stringify(opciones.datosIniciales);
  }

const ctx = vm.createContext({
    document,
    console,
    addEventListener() {},
    removeEventListener() {},
    fetch: async () => ({ ok: true, status: 200, text: async () => JSON.stringify(datos) }),
    setTimeout,
    clearTimeout,
    setInterval: () => 0, // en los tests no queremos temporizadores vivos
    clearInterval,
    confirm: () => true,
    FormData: class {},
    File: class {},
    Blob: class {},
    URL,
    Intl,
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  if (opciones.soloLectura) ctx.__MODO_SOLO_LECTURA__ = true;

  vm.runInContext(FUENTE, ctx, { filename: 'app.js' });
  // Exponer lo que queremos poder llamar desde aqui.
  vm.runInContext(
    'globalThis.__t = { estado, tareasFiltradas, pintarTareas, pintarHoy, pintarProgreso, pintarObjetivos,' +
      ' pintarCalendario, pintarAjustes, pintar, esc, claveFecha, hoyClave, sumarDias, lunesDe, filaTarea, aviso,' +
      ' repartirEnLanes, cajaBloque, abrirModalAsignatura, formateaNota, notasDe, notasEnCurso, asistenciaDe,' +
      ' descripcionAsistencia, abrirModalClase, abrirModalNotas, abrirModalEstrellasClase, pintarIgnorados,' +
      ' idAleatorioJs, filaEvento, firmaDe, cargarSiVale, aplicarDatos, resumenHoras, formatearHoras,' +
      ' idsHorasVisibles, filasHorasPorAsignatura, franjaGimnasioMasCercana, pintarCabecera, abrirModalTarea,' +
      ' pintarSemanal, pintarDetalleDia, pendientesBloc, htmlBloc, renderBloc, pintarBloc, toggleBloc,' +
      ' flotarBloc, anclarBloc, cerrarBloc, pintarPanelAsignaturas, columnasPanel, tareasDelPanel,' +
      ' pintarBotonPanel,' +
      ' metaHorasSemana, horasPorSemana, fraseHoras, miniObjetivosHoras, chipsHitosHoras,' +
      ' graficoHorasSvg, abrirModalHoras, semillaSemana, FRASES_HORAS,' +
      ' aportesDeEstudio, tareasSinDuracion, rachaSemanas, semanasParaGrafico, ritmoSemanal,' +
      ' deltaSemanal, hitosCruzados, leyendaHoras, colorHoras, SOLO_LECTURA, apagarEdicion, api, mutar,' +
      ' horasPorTipo, horasClasePorDia, clasesPorSemana, estudioCasaPorDia, estudioCasaPorSemana,' +
      ' serieClaseYCasa, graficoClasesSvg,' +
      ' gruposDeTareas, abrirTareasAsignatura, abrirTareasParte, partesDeAsignatura, todasLasPartes, porIdParte, opcionesParte,' +
      ' horasPorAsignaturaSemana, ritmoTareas, tendenciaTareas, constanciaEstudio, cargaSemanal,' +
      ' claveHechaTarea, lunesVentana, maxSemanasAtras, rangoSemanasTexto, navegacionSemanasHtml, moverSemanas,' +
      ' ordenHorasAsignatura, compararHorasAsignatura,' +
      ' sinImportacionMasiva, ritmoTareasHtml, calendarioConstanciaHtml, bloqueCargaSemanalHtml,' +
      ' totalesHorasPorAsignatura, partesConHoras, horasPorParteSemana, graficoHorasBarrasHtml,' +
      ' colorParteHoras, nombreParteHoras, compararHorasParte, elegirParteHoras, semanaCalendarioVisible,' +
      ' horasPorAsignaturaDeSemana, barritaHorasAsignaturaLateral, semanaParaBarrita, pintarBarritaAsignaturas,' +
      ' diasHasta, textoCuentaAtras, radarExamenes, formatearCronometro, normalizarTexto, comandosDisponibles };',
    ctx,
  );
  return { ctx, api: ctx.__t, document, cache };
}

function tarea(extra) {
  return {
    id: Math.random().toString(36).slice(2),
    titulo: 'Tarea',
    tipo: 'lectura',
    asignaturaId: null,
    objetivoId: null,
    fecha: null,
    hecha: false,
    notas: '',
    plantilla: false,
    creada: new Date().toISOString(),
    completada: null,
    ...extra,
  };
}

const tick = () => new Promise((r) => setImmediate(r));

/** Datos con partes reales en dos asignaturas, horas ya hechas y una clase aparte. */
function datosConPartes(api) {
  const datos = estadoFalso();
  datos.config.asignaturas[0].temas = [
    {
      id: 't-arq',
      nombre: 'Tema 1',
      partes: [
        { id: 'p1', nombre: 'Matrices', hecha: false, orden: 1 },
        { id: 'p2', nombre: 'Determinantes', hecha: false, orden: 2 },
      ],
    },
  ];
  datos.config.asignaturas[1].temas = [
    { id: 't-so', nombre: 'Tema SO', partes: [{ id: 'p3', nombre: 'Procesos', hecha: false, orden: 1 }] },
  ];
  const hoy = api.hoyClave();
  const lunes = api.lunesDe(hoy);
  const semanaPasada = api.sumarDias(lunes, -7);
  const ahora = Date.now();
  const completada = new Date(ahora).toISOString();
  const hecha = (id, extra) => tarea({ id, titulo: id, hecha: true, completada, fecha: hoy, ...extra });
  datos.tareas = [
    hecha('matrices', { asignaturaId: 'arq', parteId: 'p1', duracionMin: 120 }),
    hecha('determinantes', { asignaturaId: 'arq', parteId: 'p2', duracionMin: 60, fecha: semanaPasada }),
    hecha('suelta', { asignaturaId: 'arq', duracionMin: 30 }),
    hecha('parte-ajena', { asignaturaId: 'arq', parteId: 'p3', duracionMin: 60 }),
    hecha('so', { asignaturaId: 'so', parteId: 'p3', duracionMin: 90 }),
    hecha('sin-asignatura', { duracionMin: 60 }),
    hecha('pendiente', { asignaturaId: 'arq', parteId: 'p1', duracionMin: 600, hecha: false }),
    hecha('sin-duracion', { asignaturaId: 'arq', parteId: 'p1' }),
  ];
  datos.eventos = [
    {
      tipo: 'clase',
      asignaturaId: 'arq',
      inicio: ahora - 2 * 3600000,
      fin: ahora - 3600000,
      asistencia: { estado: 'si' },
    },
  ];
  return datos;
}

test('la vista de hoy se pinta cuando se elige, con el resumen del semestre', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  api.estado.datos = estadoFalso();
  api.estado.vista = 'hoy';
  api.pintar();
  const html = document.querySelector('#vista-hoy').innerHTML;
  assert.ok(html.length > 100, 'la vista de hoy deberia tener contenido');
  assert.match(html, /números/, 'debe pintarse el resumen del semestre');
});

test('la app abre en el calendario y en modo semana, no en hoy', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  api.estado.datos = estadoFalso();
  assert.strictEqual(api.estado.vista, 'calendario', 'el calendario es la pantalla principal');
  assert.strictEqual(api.estado.modoCalendario, 'semana', 'se abre en semana');
  api.pintar();
  const html = document.querySelector('#vista-calendario').innerHTML;
  assert.ok(html.length > 100, 'el calendario deberia tener contenido al arrancar');
  assert.match(html, /Semana/, 'debe verse el conmutador de vistas');
  assert.doesNotMatch(html, /undefined/, 'nada de "undefined" en pantalla');
});

test('horasPorAsignaturaDeSemana solo cuenta esa semana y lo que ya se ha hecho', () => {
  const { api } = montarApp(estadoFalso());
  const fin = Date.now() - 3 * 3600000;
  const inicio = fin - 3600000;
  const dia = api.claveFecha(inicio);
  const lunes = api.lunesDe(dia);
  const anterior = api.sumarDias(dia, -7);
  const datos = estadoFalso();
  datos.eventos = [
    { tipo: 'clase', asignaturaId: 'arq', inicio, fin, asistencia: { estado: 'si' } },
    { tipo: 'clase', asignaturaId: 'so', inicio, fin, asistencia: { estado: 'no' } },
    { tipo: 'gimnasio', fuente: 'gimnasio', asignaturaId: null, inicio, fin },
  ];
  datos.tareas = [
    { id: 't1', fecha: dia, asignaturaId: 'so', duracionMin: 30, hecha: true },
    { id: 't2', fecha: anterior, asignaturaId: 'arq', duracionMin: 120, hecha: true },
    { id: 't3', fecha: dia, asignaturaId: 'arq', duracionMin: 60, hecha: false },
  ];

  const { filas, total } = api.horasPorAsignaturaDeSemana(datos, lunes);
  const resumen = Array.from(filas, (f) => [f.id, f.horasClase, f.horasTarea, f.total]);
  assert.deepStrictEqual(resumen, [
    ['arq', 1, 0, 1],
    ['so', 0, 0.5, 0.5],
  ]);
  assert.strictEqual(total, 1.5, 'ni la semana anterior, ni la clase ausente, ni el gimnasio');

  const filtrado = api.horasPorAsignaturaDeSemana(datos, lunes, new Set(['so']));
  assert.deepStrictEqual(Array.from(filtrado.filas, (f) => f.id), ['so'], 'respeta las asignaturas visibles');
  assert.strictEqual(filtrado.total, 0.5);
});

test('la barrita de horas por asignatura vive en la lateral y sigue a la semana', () => {
  const { api, document } = montarApp(estadoFalso());
  const fin = Date.now() - 3 * 3600000;
  const inicio = fin - 3600000;
  const dia = api.claveFecha(inicio);
  const lunes = api.lunesDe(dia);
  const datos = estadoFalso();
  datos.eventos = [{ tipo: 'clase', asignaturaId: 'arq', inicio, fin, asistencia: { estado: 'si' } }];
  api.estado.datos = datos;
  api.estado.vista = 'calendario';
  api.estado.modoCalendario = 'semana';
  api.estado.semana = lunes;
  api.pintarCalendario();

  const barrita = document.querySelector('#barrita-asignaturas').innerHTML;
  assert.match(barrita, /lateral-barrita-cab/);
  assert.match(barrita, /Horas por asignatura ·/);
  assert.match(barrita, /grafico-horas-lista/, 'en la lateral van barras horizontales compactas');
  assert.match(barrita, /Arquitectura/);
  assert.match(barrita, /1 h</);
  assert.doesNotMatch(barrita, /undefined|NaN/);
  assert.doesNotMatch(document.querySelector('#vista-calendario').innerHTML, /Horas por asignatura ·/, 'ya no va encima del calendario');

  api.estado.semana = api.sumarDias(lunes, -7);
  api.pintarCalendario();
  const otra = document.querySelector('#barrita-asignaturas').innerHTML;
  assert.match(otra, /Sin horas esta semana todavía/, 'la barrita sigue a la semana elegida');
  assert.doesNotMatch(otra, /grafico-horas-fila/, 'sin horas no pinta barras');

  api.estado.modoCalendario = 'mes';
  api.estado.mes = { anio: Number(dia.slice(0, 4)), mes: Number(dia.slice(5, 7)) - 1 };
  api.estado.diaSel = dia;
  api.pintarCalendario();
  assert.match(document.querySelector('#barrita-asignaturas').innerHTML, /Arquitectura/, 'en mes se toma la semana del día elegido');

  api.estado.vista = 'progreso';
  api.pintar();
  assert.match(document.querySelector('#barrita-asignaturas').innerHTML, /Arquitectura/, 'sigue visible en otras vistas');
});

test('pintarProgreso pinta los bloques de analisis sin petar', () => {
  const { api, document } = montarApp(estadoFalso());
  const msHora = 3600000;
  const ahora = Date.now();
  const hoy = api.hoyClave();
  const datos = estadoFalso();
  datos.eventos = [
    { tipo: 'clase', asignaturaId: 'arq', inicio: ahora - 2 * msHora, fin: ahora - msHora, asistencia: { estado: 'si' } },
  ];
  datos.tareas = [
    { id: 'a', titulo: 'T', tipo: 'lectura', asignaturaId: 'arq', fecha: hoy, hecha: true, duracionMin: 60, creada: new Date(ahora - 3 * 86400000).toISOString(), completada: new Date(ahora).toISOString(), planSemanal: false },
    { id: 'b', titulo: 'U', tipo: 'repaso', asignaturaId: 'so', fecha: hoy, hecha: false, duracionMin: 30, creada: new Date(ahora).toISOString(), planSemanal: false },
  ];
  api.estado.datos = datos;
  api.pintarProgreso();
  const html = document.querySelector('#vista-progreso').innerHTML;
  assert.match(html, /Reparto por asignatura/);
  assert.match(html, /Ritmo de tareas/);
  assert.match(html, /Constancia/);
  assert.match(html, /Carga de esta semana/);
  assert.doesNotMatch(html, /undefined/, 'nada de undefined en pantalla');
  assert.doesNotMatch(html, /NaN/, 'nada de NaN en pantalla');
});

test('Progreso muestra los cinco bloques juntos, sin pestañas', () => {
  const { api, document } = montarApp(estadoFalso());
  api.estado.datos = estadoFalso();
  api.pintarProgreso();

  const html = document.querySelector('#vista-progreso').innerHTML;
  assert.doesNotMatch(html, /data-pestana-progreso=/, 'ya no hay pestañas');
  assert.doesNotMatch(html, /id="pestanas-progreso"/);
  assert.strictEqual((html.match(/class="panel-progreso" data-panel-progreso=/g) || []).length, 5, 'cinco bloques a la vez');
  for (const id of ['resumen', 'horas', 'carga', 'asistencia', 'notas']) {
    assert.match(html, new RegExp(`data-panel-progreso="${id}"`), `falta el bloque ${id}`);
  }
  for (const texto of ['Ritmo de tareas', 'Horas por asignatura', 'Carga de esta semana', 'Asistencia', 'Notas']) {
    assert.match(html, new RegExp(texto), `falta la sección ${texto}`);
  }
  assert.doesNotMatch(html, /panel-progreso activa/, 'ningún bloque depende de una pestaña');
});

test('Progreso separa el cuatrimestre del total y no cuenta la semana de la importación', () => {
  const { api, document } = montarApp(estadoFalso());
  const datos = estadoFalso();
  datos.progreso = {
    ...datos.progreso,
    global: { total: 30, hechas: 9, porcentaje: 30 },
    cuatrimestre: { nombre: '1er cuatrimestre', total: 10, hechas: 4, porcentaje: 40 },
  };
  const hace3semanas = new Date(Date.now() - 21 * 86400000).toISOString();
  datos.tareas = Array.from({ length: 60 }, (_, i) => ({
    id: `vieja-${i}`,
    titulo: 'De la importación',
    tipo: 'lectura',
    asignaturaId: 'arq',
    fecha: null,
    hecha: false,
    creada: hace3semanas,
    planSemanal: false,
  }));
  datos.tareas.push({
    id: 'nueva',
    titulo: 'De ahora',
    tipo: 'lectura',
    asignaturaId: 'arq',
    fecha: null,
    hecha: false,
    creada: new Date().toISOString(),
    planSemanal: false,
  });
  api.estado.datos = datos;
  api.pintarProgreso();
  const html = document.querySelector('#vista-progreso').innerHTML;
  assert.match(html, /1er cuatrimestre/);
  assert.match(html, /40%/);
  assert.match(html, /Total: 30%/);
  assert.match(html, /60 tareas de golpe/);
  assert.doesNotMatch(html, /undefined/);
});

test('claveFecha devuelve YYYY-MM-DD y sumarDias salta dias correctamente', () => {
  const { api } = montarApp(estadoFalso());
  const clave = api.claveFecha(Date.UTC(2026, 8, 28, 7, 0, 0));
  assert.match(clave, /^\d{4}-\d{2}-\d{2}$/, `formato inesperado: ${clave}`);
  assert.strictEqual(clave, '2026-09-28');
  assert.strictEqual(api.sumarDias('2026-09-28', 1), '2026-09-29');
  assert.strictEqual(api.sumarDias('2026-12-31', 1), '2027-01-01', 'cruza el año');
  assert.strictEqual(api.sumarDias('2027-01-01', -1), '2026-12-31');
  assert.strictEqual(api.sumarDias('2026-03-01', -1), '2026-02-28', 'cruza el año bisiesto a atrás');
  assert.strictEqual(api.sumarDias('2026-09-28', 7), '2026-10-05');
});

test('esc neutraliza el HTML: nada de XSS con el titulo de una tarea', () => {
  const { api } = montarApp(estadoFalso());
  assert.strictEqual(api.esc('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.strictEqual(api.esc('" onerror="x'), '&quot; onerror=&quot;x');
  assert.strictEqual(api.esc("' onclick='x"), '&#39; onclick=&#39;x');
  assert.strictEqual(api.esc('a & b'), 'a &amp; b');
  assert.strictEqual(api.esc(null), '');
  assert.strictEqual(api.esc(undefined), '');
});

test('el filtro de periodo NO deja pasar las tareas atrasadas', () => {
  const { api } = montarApp(estadoFalso());
  const hoy = api.hoyClave();
  api.estado.datos = estadoFalso();
  api.estado.datos.tareas = [
    tarea({ titulo: 'Atrasada', fecha: api.sumarDias(hoy, -3) }),
    tarea({ titulo: 'Hoy', fecha: hoy }),
    tarea({ titulo: 'En tres dias', fecha: api.sumarDias(hoy, 3) }),
    tarea({ titulo: 'En veinte dias', fecha: api.sumarDias(hoy, 20) }),
    tarea({ titulo: 'Sin fecha', fecha: null }),
  ];

  const titulos = (periodo) => {
    api.estado.filtros.periodo = periodo;
    return api.tareasFiltradas().map((t) => t.titulo).sort();
  };

  // Este es el bug que se corrigio: antes "solo se miraba el futuro", asi que las
  // atrasadas se colaban en Hoy y en Proximos 7 dias.
  assert.deepStrictEqual(titulos('hoy'), ['Hoy']);
  assert.deepStrictEqual(titulos('semana'), ['En tres dias', 'Hoy'].sort());
  assert.deepStrictEqual(titulos('mes'), ['En tres dias', 'En veinte dias', 'Hoy'].sort());
  assert.deepStrictEqual(titulos('atrasadas'), ['Atrasada']);
  assert.strictEqual(titulos('todo').length, 5, 'sin filtro entran todas, incluidas las sin fecha');
});

test('los filtros de estado, asignatura y texto se combinan', () => {
  const { api } = montarApp(estadoFalso());
  const hoy = api.hoyClave();
  api.estado.datos = estadoFalso();
  api.estado.datos.tareas = [
    tarea({ titulo: 'Arq pendiente', asignaturaId: 'arq', fecha: hoy }),
    tarea({ titulo: 'Arq hecha', asignaturaId: 'arq', fecha: hoy, hecha: true }),
    tarea({ titulo: 'SO pendiente', asignaturaId: 'so', fecha: hoy }),
    tarea({ titulo: 'Sin asignatura', asignaturaId: null, fecha: hoy }),
    tarea({ titulo: 'De asignatura apagada', asignaturaId: 'eda2', fecha: hoy }),
  ];

  const con = (f) => {
    api.estado.filtros = { texto: '', asignatura: '', tipo: '', estado: 'pendientes', periodo: 'todo', ...f };
    return api.tareasFiltradas().map((t) => t.titulo).sort();
  };

  assert.deepStrictEqual(con({}), ['Arq pendiente', 'De asignatura apagada', 'SO pendiente', 'Sin asignatura']);
  assert.deepStrictEqual(con({ estado: 'hechas' }), ['Arq hecha']);
  // Ojo: el estado por defecto es "pendientes", asi que filtrar por asignatura
  // sigue ocultando las hechas. Hay que pedir "todas" para verlas.
  assert.deepStrictEqual(con({ asignatura: 'arq' }), ['Arq pendiente']);
  assert.deepStrictEqual(con({ asignatura: 'arq', estado: 'todas' }), ['Arq hecha', 'Arq pendiente']);
  assert.deepStrictEqual(con({ asignatura: '__sin__' }), ['Sin asignatura']);
  assert.deepStrictEqual(con({ texto: 'SO' }), ['SO pendiente']);
  assert.deepStrictEqual(con({ texto: 'no existe' }), []);
});

test('las tareas se ordenan sin fecha al final y por fecha si la tienen', () => {
  const { api } = montarApp(estadoFalso());
  const hoy = api.hoyClave();
  api.estado.datos = estadoFalso();
  api.estado.datos.tareas = [
    tarea({ titulo: 'Sin fecha 1', fecha: null, creada: '2026-01-01T00:00:00Z' }),
    tarea({ titulo: 'Tarde', fecha: api.sumarDias(hoy, 5), creada: '2026-01-02T00:00:00Z' }),
    tarea({ titulo: 'Pronto', fecha: api.sumarDias(hoy, 1), creada: '2026-01-03T00:00:00Z' }),
  ];
  api.estado.filtros = { texto: '', asignatura: '', tipo: '', estado: 'todas', periodo: 'todo' };
  const orden = api.tareasFiltradas().map((t) => t.titulo);
  assert.deepStrictEqual(orden, ['Pronto', 'Tarde', 'Sin fecha 1']);
});

test('el HTML de una fila marca las tareas atrasadas, de hoy y hechas', () => {
  const { api } = montarApp(estadoFalso());
  const hoy = api.hoyClave();
  api.estado.datos = estadoFalso();
  api.estado.datos.objetivos = [{ id: 'o1', titulo: 'Aprobar EDA II', asignaturaId: 'eda2', fin: '2027-06-01', notas: '' }];

  const atrasada = api.filaTarea(tarea({ titulo: 'Atrasada', fecha: api.sumarDias(hoy, -1) }));
  assert.match(atrasada, /fecha-laguna/, 'una tarea vencida debe verse marcada como atrasada');

  const deHoy = api.filaTarea(tarea({ titulo: 'De hoy', fecha: hoy }));
  assert.match(deHoy, /fecha-hoy/);
  assert.match(deHoy, />hoy</, 'debe poner "hoy" en vez de la fecha');

  const hecha = api.filaTarea(tarea({ titulo: 'Hecha', fecha: hoy, hecha: true }));
  assert.match(hecha, /fecha-pasada/);
  assert.match(hecha, /casilla activa/);

  const conObjetivo = api.filaTarea(tarea({ titulo: 'Con objetivo', objetivoId: 'o1', fecha: hoy }));
  assert.match(conObjetivo, /Aprobar EDA II/);

  const sinFecha = api.filaTarea(tarea({ titulo: 'Sin fecha', fecha: null }));
  assert.match(sinFecha, /sin fecha/);
});

test('las seis vistas se pintan sin petar y con contenido', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  const hoy = api.hoyClave();
  datos.tareas = [
    tarea({ titulo: 'Repasar EDA II', asignaturaId: 'arq', fecha: hoy }),
    tarea({ titulo: 'Laboratorio', tipo: 'laboratorio', asignaturaId: 'so', fecha: api.sumarDias(hoy, 1) }),
  ];
  datos.objetivos = [{ id: 'o1', titulo: 'Aprobar EDA II', asignaturaId: 'arq', fin: '2027-06-01', notas: '' }];
  datos.eventos = [
    {
      uid: 'x', titulo: 'Arquitectura de Computadores', lugar: 'AULA 08', notas: '',
      inicio: Date.now(), fin: Date.now() + 3600000, todoElDia: false,
      fuente: 'ual', asignaturaId: 'arq', color: '#7c9cff', etiqueta: 'Arquitectura', tipo: 'clase',
    },
  ];
  datos.progreso.global = { total: 2, hechas: 1, porcentaje: 50 };
  datos.progreso.asignaturas[0] = { asignaturaId: 'arq', total: 1, hechas: 1, porcentaje: 100 };
  datos.progreso.objetivos[0] = { id: 'o1', total: 1, hechas: 1, porcentaje: 100 };
  api.estado.datos = datos;

  for (const vista of ['hoy', 'calendario', 'metas', 'tareas', 'progreso', 'ajustes']) {
    api.estado.vista = vista;
    assert.doesNotThrow(() => api.pintar(), `la vista ${vista} ha petado al pintarse`);
    const seccion = document.querySelector(`#vista-${vista}`);
    assert.ok(seccion.innerHTML.length > 50, `la vista ${vista} se ha quedado vacia`);
  }

  assert.match(document.querySelector('#vista-tareas').innerHTML, /data-abrir-tareas="arq"/);
  assert.doesNotMatch(document.querySelector('#vista-tareas').innerHTML, /Repasar EDA II/, 'las tareas viven dentro de la asignatura');
  assert.match(document.querySelector('#metas-estudio').innerHTML, /Aprobar EDA II/);
  assert.match(document.querySelector('#vista-hoy').innerHTML, /Arquitectura de Computadores/);
  assert.match(document.querySelector('#vista-progreso').innerHTML, /50|100/, 'debe verse el progreso');
  assert.match(document.querySelector('#vista-ajustes').innerHTML, /Google/, 'ajustes debe mencionar Google');
});

test('pintar funciona con cero datos: la app no puede romperse al arrancar vacia', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  api.estado.datos = estadoFalso();
  assert.doesNotThrow(() => api.pintar());
  assert.doesNotMatch(document.querySelector('#vista-calendario').innerHTML, /undefined/, 'nada de "undefined" en pantalla');
  api.estado.vista = 'hoy';
  assert.doesNotThrow(() => api.pintar());
  assert.match(document.querySelector('#vista-hoy').innerHTML, /0%/);
  assert.doesNotMatch(document.querySelector('#vista-tareas').innerHTML, /undefined/, 'nada de "undefined" en pantalla');
  assert.doesNotMatch(document.querySelector('#vista-metas').innerHTML, /undefined/);
  assert.doesNotMatch(document.querySelector('#vista-progreso').innerHTML, /undefined/);
});

test('una vista desconocida peta en vez de dejar la pantalla en blanco', () => {
  const { api } = montarApp(estadoFalso());
  api.estado.datos = estadoFalso();
  api.estado.vista = 'inventada';
  // Solo puede pasar si el HTML y el mapa de pintadores se desincronizan, y el
  // test del frontend ya lo comprueba. Si aun asi pasa, que se note al instante.
  // Ojo: el vm tiene su propio TypeError, asi que instanceof no vale.
  assert.throws(
    () => api.pintar(),
    (error) => error.name === 'TypeError' && /is not a function/.test(error.message),
    'una vista desconocida debe fallar de forma detectable, no en silencio',
  );
});

/* ------------------------------------------------- huecos pinchables del dia */

test('el bloque de gimnasio se puede arrastrar y quitar desde el calendario', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  const inicio = new Date(2026, 9, 6, 17, 30).getTime(); // martes 6 de octubre
  datos.eventos = [
    {
      uid: 'gym-2026-10-06-17:30',
      titulo: 'Gimnasio',
      etiqueta: 'Gimnasio',
      tipo: 'gimnasio',
      fuente: 'gimnasio',
      inicio,
      fin: inicio + 90 * 60000,
      color: '#e879f9',
    },
  ];
  datos.gimnasio = { ventana: { inicio: '08:30', fin: '20:30', bloqueMin: 90 }, franjas: ['08:30', '10:00', '17:30', '19:00'], color: '#e879f9' };
  api.estado.datos = datos;
  api.estado.semana = '2026-10-05';
  api.estado.vista = 'calendario';
  api.estado.modoCalendario = 'semana';
  api.pintar();

  const html = document.querySelector('#vista-calendario').innerHTML;
  const bloque = /<div class="bloque bloque-gim"[^>]*>/.exec(html);
  assert.ok(bloque, 'el gimnasio se pinta en la rejilla');
  // Arrastrable: es lo que permite moverlo a otra franja.
  assert.match(bloque[0], /draggable="true"/);
  assert.match(bloque[0], /data-gim-fecha="2026-10-06"/);
  assert.match(bloque[0], /data-gim-franja="17:30"/);
  // Y con una cruz para quitarlo, sin abrir ningun modal.
  assert.match(html, /data-quitar-gim="2026-10-06\|17:30"/);
});

test('al soltar el gimnasio se usa la franja mas cercana a la hora', () => {
  const { api } = montarApp(estadoFalso());
  api.estado.datos = estadoFalso();
  api.estado.datos.gimnasio = { franjas: ['08:30', '10:00', '17:30', '19:00'] };
  // La rejilla va por horas en punto y las franjas son de 90 minutos: caer en
  // la celda de las 18:00 tiene que acabar en la de 17:30, que es la anterior.
  assert.strictEqual(api.franjaGimnasioMasCercana('18:00'), '17:30');
  assert.strictEqual(api.franjaGimnasioMasCercana('09:00'), '08:30');
  assert.strictEqual(api.franjaGimnasioMasCercana('11:00'), '10:00');
  assert.strictEqual(api.franjaGimnasioMasCercana('20:00'), '19:00');
  // Sin ventana definida no hay a donde moverlo.
  api.estado.datos.gimnasio = { franjas: [] };
  assert.strictEqual(api.franjaGimnasioMasCercana('18:00'), null);
});

test('en la semana se puede pinchar cualquier hora, no solo la primera', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  api.estado.datos = estadoFalso();
  api.estado.vista = 'calendario';
  api.estado.modoCalendario = 'semana';
  api.pintar();

  const html = document.querySelector('#vista-calendario').innerHTML;
  const celdas = html.match(/class="celda-hora"[^>]*>/g) || [];
  // De 08:00 a 21:00 son 13 franjas por cada uno de los 7 dias.
  assert.strictEqual(celdas.length, 13 * 7, 'tiene que haber una celda por hora y por dia');
  // Sin `top` todas las celdas se apilarian en el mismo sitio y solo se podria
  // pinchar la primera hora: por eso cada una lleva su desplazamiento.
  const sinTop = celdas.filter((c) => !/top:\d+px/.test(c));
  assert.deepStrictEqual(sinTop, [], 'ninguna celda puede quedarse sin top');
  assert.ok(new Set(celdas.map((c) => /top:(\d+)px/.exec(c)[1])).size >= 13, 'las horas van en posiciones distintas');
});

/* --------------------------------------------------------------- prioridad */

test('la prioridad tinta la fila de la tarea sin pintar estrellas', () => {
  const { api } = montarApp(estadoFalso());
  const urgente = api.filaTarea(tarea({ titulo: 'Urgente', prioridad: 5 }));
  assert.doesNotMatch(urgente, /estrellas/, 'ya no se pintan estrellas de prioridad');
  assert.match(urgente, /Urgente/);
  assert.match(urgente, /prio-5/, 'la fila se tinta segun la urgencia');

  const normal = api.filaTarea(tarea({ titulo: 'Normal' }));
  assert.doesNotMatch(normal, /estrellas/);
  assert.match(normal, /prio-3/);
});

test('la semana enseña la prioridad y el examen con su asignatura', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  const hoy = api.hoyClave();
  datos.tareas = [
    tarea({ titulo: 'Repasar', fecha: hoy, hora: '10:00', duracionMin: 90, prioridad: 5, asignaturaId: 'eda2' }),
    tarea({ titulo: 'Parcial', tipo: 'examen', fecha: hoy, hora: '17:00', asignaturaId: 'eda2' }),
  ];
  api.estado.datos = datos;
  api.estado.vista = 'calendario';
  api.estado.modoCalendario = 'semana';
  api.pintar();

  const html = document.querySelector('#vista-calendario').innerHTML;
  assert.match(html, /Examen de EDA II/, 'el examen se rotula con la asignatura corta');
  assert.doesNotMatch(html, /estrellas/, 'las tareas ya no muestran estrellas');
});

/* ---------------------------------------------------------------- examenes */

test('el mes rotula los examenes como "Examen de ..." sin pinchar el dia', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  const hoy = api.hoyClave();
  datos.tareas = [tarea({ titulo: 'Parcial', tipo: 'examen', fecha: hoy, asignaturaId: 'eda2' })];
  api.estado.datos = datos;
  api.estado.vista = 'calendario';
  api.estado.modoCalendario = 'mes';
  api.estado.mes = { anio: Number(hoy.slice(0, 4)), mes: Number(hoy.slice(5, 7)) - 1 };
  api.pintar();

  const html = document.querySelector('#vista-calendario').innerHTML;
  assert.match(html, /Examen de EDA II/, 'sale el nombre de la asignatura en el propio dia');
  assert.match(html, /con-examen/, 'el dia se marca para verlo de un vistazo');
});

test('el mes tiñe los dias con tareas pendientes del color de su asignatura', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  const hoy = api.hoyClave();
  datos.tareas = [
    tarea({ titulo: 'Estudiar', fecha: hoy, asignaturaId: 'arq' }),
    tarea({ titulo: 'Repasar', fecha: hoy, asignaturaId: 'so' }),
    tarea({ titulo: 'Hecha', fecha: hoy, asignaturaId: 'arq', hecha: true }),
  ];
  api.estado.datos = datos;
  api.estado.vista = 'calendario';
  api.estado.modoCalendario = 'mes';
  api.estado.mes = { anio: Number(hoy.slice(0, 4)), mes: Number(hoy.slice(5, 7)) - 1 };
  api.pintar();

  const html = document.querySelector('#vista-calendario').innerHTML;
  assert.match(html, /cal-dia[^>]*con-tinte/, 'los dias con pendientes llevan tinte');
  assert.match(html, /--tinte-a:#7c9cff/, 'Arquitectura aporta su color');
  assert.match(html, /--tinte-b:#ffb74d/, 'Sistemas Oper. aporta el suyo');
});

test('el mes tiñe los dias con clase del color de la asignatura aunque no haya tareas', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  const hoy = api.hoyClave();
  const inicio = Date.now();
  datos.eventos = [
    { tipo: 'clase', asignaturaId: 'arq', color: '#7c9cff', inicio, fin: inicio + 3600000 },
    { tipo: 'laboratorio', asignaturaId: 'so', color: '#ffb74d', inicio: inicio + 3600000, fin: inicio + 7200000 },
    { tipo: 'evento', asignaturaId: null, color: '#8892b0', inicio: inicio + 7200000, fin: inicio + 10800000 },
  ];
  api.estado.datos = datos;
  api.estado.vista = 'calendario';
  api.estado.modoCalendario = 'mes';
  api.estado.mes = { anio: Number(hoy.slice(0, 4)), mes: Number(hoy.slice(5, 7)) - 1 };
  api.pintar();

  const html = document.querySelector('#vista-calendario').innerHTML;
  assert.match(html, /cal-dia[^>]*con-tinte/, 'las clases tiñen el dia');
  assert.match(html, /--tinte-a:#7c9cff/, 'la primera clase aporta su color');
  assert.match(html, /--tinte-b:#ffb74d/, 'el laboratorio aporta el suyo');
  assert.doesNotMatch(html, /--tinte-[abc]:#8892b0/, 'los eventos de Google no tiñen como asignaturas');
});

test('un examen sin asignatura se rotula como examen aparte', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  const hoy = api.hoyClave();
  datos.tareas = [tarea({ titulo: 'Examen de conduction', tipo: 'examen', fecha: hoy, asignaturaId: null })];
  api.estado.datos = datos;
  api.estado.vista = 'calendario';
  api.estado.modoCalendario = 'mes';
  api.estado.mes = { anio: Number(hoy.slice(0, 4)), mes: Number(hoy.slice(5, 7)) - 1 };
  api.pintar();

  const html = document.querySelector('#vista-calendario').innerHTML;
  assert.match(html, /✎ Examen</, 'sin asignatura se rotula solo, no "Examen de"');
  assert.doesNotMatch(html, /Examen de\s*</, 'no inventa una asignatura');
});

test('el mes ofrece una columna Sem para saltar a cada semana', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const hoy = api.hoyClave();
  api.estado.datos = estadoFalso();
  api.estado.vista = 'calendario';
  api.estado.modoCalendario = 'mes';
  api.estado.mes = { anio: Number(hoy.slice(0, 4)), mes: Number(hoy.slice(5, 7)) - 1 };
  api.pintar();

  const html = document.querySelector('#vista-calendario').innerHTML;
  assert.match(html, /cal-dow-sem">Sem</, 'la cabecera lleva la columna Sem');
  assert.match(html, /class="cal-semana" data-semana="\d{4}-\d{2}-\d{2}"/, 'cada fila lleva su lunes');
  assert.ok((html.match(/class="cal-semana"/g) || []).length >= 4, 'una por fila del mes');
});

test('el anual diferencia los dias de examen', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  const hoy = api.hoyClave();
  datos.tareas = [tarea({ titulo: 'Final', tipo: 'examen', fecha: hoy, asignaturaId: 'arq' })];
  api.estado.datos = datos;
  api.estado.vista = 'calendario';
  api.estado.modoCalendario = 'anio';
  api.estado.anio = Number(hoy.slice(0, 4));
  api.pintar();

  const html = document.querySelector('#vista-calendario').innerHTML;
  assert.match(html, /an-dia[^"]*examen/, 'el dia de examen tiene su propia clase');
  assert.match(html, /✎/, 'lleva un marcador propio');
  assert.match(html, /Días de examen este año: <strong>1<\/strong>/, 'los cuenta');
});

/* ------------------------------------------------------------- asignaturas */

test('en ajustes las asignaturas son pinchables y hay boton para anadir una', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  api.estado.datos = estadoFalso();
  api.estado.vista = 'ajustes';
  api.pintar();

  const html = document.querySelector('#vista-ajustes').innerHTML;
  const tarjetas = html.match(/data-asig-abrir="arq"/g) || [];
  assert.strictEqual(tarjetas.length, 1, 'cada asignatura lleva su enlace para editarla');
  assert.match(html, /id="nueva-asignatura"/, 'se puede crear una asignatura nueva');
});

test('en la leyenda del mes las asignaturas tambien son pinchables', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  const hoy = api.hoyClave();
  api.estado.datos = datos;
  api.estado.vista = 'calendario';
  api.estado.modoCalendario = 'mes';
  api.estado.mes = { anio: Number(hoy.slice(0, 4)), mes: Number(hoy.slice(5, 7)) - 1 };
  api.pintar();

  const html = document.querySelector('#vista-calendario').innerHTML;
  assert.match(html, /chip-asig[^>]*data-asig-abrir/, 'la leyenda abre el mismo editor');
});

/* -------------------------------------- el editor de asignatura de verdad */

test('abrirModalAsignatura monta el formulario y no lanza', async () => {
  const { api } = montarApp(estadoFalso());
  await tick();
  // Antes de tener la paleta definida en el cliente, esto reventaba con
  // "COLORES_ASIGNATURA is not defined" y el boton de editar no hacia nada.
  assert.doesNotThrow(() => api.abrirModalAsignatura({ id: 'arq', nombre: 'Arquitectura de Computadores', corto: 'Arquitectura', color: '#7c9cff', semestre: '1', activa: true }));
});

test('abrirModalAsignatura ofrece la paleta de colores', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  api.abrirModalAsignatura({ id: 'nueva', nombre: 'Nueva', corto: 'Nueva', color: '#34d399', semestre: '1', activa: true });
  const html = document.querySelector('#modal-form').innerHTML;
  const radios = html.match(/name="color"/g) || [];
  assert.ok(radios.length >= 10, `esperaba la paleta completa, hay ${radios.length} colores`);
  assert.match(html, /value="#7c9cff"/, 'el color de la asignatura viene marcado');
  assert.match(html, /#34d399"[^>]*checked/, 'el color actual es el que sale elegido');
});

test('abrirModalAsignatura para una asignatura nueva no marca ningun color previo', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  assert.doesNotThrow(() => api.abrirModalAsignatura(null));
  const html = document.querySelector('#modal-form').innerHTML;
  assert.match(html, /type="text" id="a-nombre"/, 'pide el nombre completo');
  assert.match(html, /value=""/, 'el campo de nombre viene vacio');
});

test('el formulario de asignatura ofrece tipo externa y campo de enlace', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  api.abrirModalAsignatura(null);
  const html = document.querySelector('#modal-form').innerHTML;
  // Sin esto no hay forma de decir que un curso no viene del feed de la UAL.
  assert.match(html, /value="externa"/, 'hay una opcion de asignatura externa');
  assert.match(html, /value="campus"[^>]*selected/, 'por defecto es del campus');
  assert.match(html, /id="a-enlace"/, 'pide el enlace');
  assert.match(html, /id="a-tipo"/, 'el tipo es un desplegable');
});

test('una asignatura externa muestra su tipo y deja el enlace a la vista', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  api.estado.datos.config.asignaturas.push({
    id: 'ext',
    nombre: 'Curso de Git',
    corto: 'Git',
    color: '#34d399',
    semestre: '1',
    activa: true,
    tipo: 'externa',
    enlace: 'https://aula.ual.es/git',
  });
  api.abrirModalAsignatura(api.estado.datos.config.asignaturas[3]);
  const html = document.querySelector('#modal-form').innerHTML;
  assert.match(html, /value="externa"[^>]*selected/, 'la externa viene marcada como externa');
  assert.match(html, /value="https:\/\/aula\.ual\.es\/git"/, 'el enlace guardado se ve en el campo');
});

test('el enlace se escapa al pintarse: nada de atributos rotos ni HTML dentro', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  api.estado.datos.config.asignaturas[0].enlace = 'https://x.es/a"onmouseover="alert(1)';
  api.pintarAjustes();
  const html = document.querySelector('#vista-ajustes').innerHTML;
  assert.ok(!html.includes('onmouseover="alert(1)"'), 'no puede salir un manejador de evento suelto');
  assert.match(html, /https:\/\/x\.es\/a&quot;onmouseover=&quot;alert\(1\)/, 'el enlace va escapado');
});

test('firmaDe cambia cuando cambia lo que importa y no cuando cambia lo demas', async () => {
  const { api } = montarApp(estadoFalso());
  await tick();
  const base = JSON.parse(JSON.stringify(api.estado.datos));

  const f1 = api.firmaDe(base);

  const igual = JSON.parse(JSON.stringify(base));
  igual.objetivos[0].notas = 'un cambio que no pinta nada';
  assert.strictEqual(api.firmaDe(igual), f1, 'las notas de un objetivo no tocan la firma');

  const conTarea = JSON.parse(JSON.stringify(base));
  conTarea.tareas.push({ id: 'n', titulo: 'Nueva', hecha: false });
  assert.notStrictEqual(api.firmaDe(conTarea), f1, 'una tarea pendiente mas si cambia la firma');

  const completada = JSON.parse(JSON.stringify(base));
  completada.tareas.push({ id: 'n', titulo: 'Nueva', hecha: true });
  assert.notStrictEqual(api.firmaDe(completada), f1, 'completar cambia el conteo de pendientes y la firma');
});

test('la paleta del cliente es la misma que la del servidor', () => {
  // Si divergent, el color que ve el usuario al elegir no es el que se guarda.
  const servidor = require(path.join(RAIZ, 'server', 'store.js'));
  assert.deepStrictEqual(api_paleta(), servidor.COLORES_ASIGNATURA, 'las dos paletas de asignaturas han divergido');
});

let _paletaCache = null;
function api_paleta() {
  if (_paletaCache) return _paletaCache;
  const { ctx } = montarApp(estadoFalso());
  vm.runInContext('globalThis.__p = COLORES_ASIGNATURA;', ctx);
  // Se copia porque el array vive en otro realm del vm y deepStrictEqual
  // compararia tambien el prototipo.
  _paletaCache = [...ctx.__p];
  return _paletaCache;
}

/* -------------------------------------------- bloques que se pisan en la semana */

test('repartirEnLanes: sin solapes deja cada bloque a ancho completo', async () => {
  const { api } = montarApp(estadoFalso());
  await tick();
  const piezas = api.repartirEnLanes([
    { inicio: 600, fin: 660 },
    { inicio: 700, fin: 780 },
  ]);
  assert.strictEqual(piezas[0].ancho, 1);
  assert.strictEqual(piezas[0].izquierda, 0);
  assert.strictEqual(piezas[1].ancho, 1);
  assert.strictEqual(piezas[1].izquierda, 0);
});

test('repartirEnLanes: dos bloques a la misma hora se separan en dos carriles', async () => {
  const { api } = montarApp(estadoFalso());
  await tick();
  const piezas = api.repartirEnLanes([
    { inicio: 720, fin: 840 },
    { inicio: 720, fin: 810 },
  ]);
  assert.strictEqual(piezas[0].ancho, 0.5, 'el primero ocupa la mitad izquierda');
  assert.strictEqual(piezas[0].izquierda, 0);
  assert.strictEqual(piezas[1].ancho, 0.5);
  assert.strictEqual(piezas[1].izquierda, 0.5);
  // La comprobacion que de verdad importa: no se pisan en pantalla.
  const solapan = piezas[0].izquierda < piezas[1].izquierda + piezas[1].ancho &&
    piezas[1].izquierda < piezas[0].izquierda + piezas[0].ancho;
  assert.strictEqual(solapan, false, 'los dos bloques se pisan');
});

test('repartirEnLanes: tres bloques solapados caben sin salirse de la columna', async () => {
  const { api } = montarApp(estadoFalso());
  await tick();
  const piezas = api.repartirEnLanes([
    { inicio: 720, fin: 840 },
    { inicio: 720, fin: 780 },
    { inicio: 730, fin: 760 },
  ]);
  assert.strictEqual(piezas.length, 3);
  for (const p of piezas) {
    assert.ok(p.ancho > 0, 'ancho debe ser positivo');
    assert.ok(p.izquierda >= 0, 'no puede empezar antes del margen');
    assert.ok(p.izquierda + p.ancho <= 1.0001, 'no puede rebasar el ancho de la columna');
  }
  assert.ok(piezas.some((p) => p.ancho < 1), 'nadie se ha repartido, siguen a ancho completo');
});

test('repartirEnLanes: un bloque suelto despues de un grupo conserva el ancho completo', async () => {
  const { api } = montarApp(estadoFalso());
  await tick();
  const piezas = api.repartirEnLanes([
    { inicio: 720, fin: 840 },
    { inicio: 720, fin: 810 },
    { inicio: 1100, fin: 1180 },
  ]);
  assert.strictEqual(piezas[2].ancho, 1, 'el que no solapa con nadie debe ocupar la columna entera');
  assert.strictEqual(piezas[2].izquierda, 0);
});

test('repartirEnLanes: duracion cero o negativa no rompe el reparto', async () => {
  const { api } = montarApp(estadoFalso());
  await tick();
  const piezas = api.repartirEnLanes([
    { inicio: 600, fin: 600 },
    { inicio: 600, fin: 700 },
  ]);
  assert.strictEqual(piezas.length, 2);
  for (const p of piezas) {
    assert.strictEqual(p.ancho, 1, 'un bloque invalido no debe partir la columna');
  }
});

test('cajaBloque: un bloque a ancho completo deja 2px a cada lado', async () => {
  const { api } = montarApp(estadoFalso());
  await tick();
  // 540 min son las 09:00 y la rejilla arranca a las 08:00, o sea 60px mas abajo.
  const caja = api.cajaBloque(540, 40);
  assert.match(caja, /top:54px/);
  assert.match(caja, /height:40px/);
  assert.match(caja, /left:calc\(0% \+ 2px\)/);
  assert.match(caja, /width:calc\(100% - 4px\)/);
});

test('cajaBloque: en el segundo carril se desplaza a la mitad', async () => {
  const { api } = montarApp(estadoFalso());
  await tick();
  const caja = api.cajaBloque(540, 40, { ancho: 0.5, izquierda: 0.5 });
  assert.match(caja, /left:calc\(50% \+ 2px\)/);
  assert.match(caja, /width:calc\(50% - 4px\)/);
});

/* -------------------------------------------- prioridad sin estrellas en la semana */
test('la vista semanal pinta las tareas sin estrellas, sea cual sea su prioridad', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  const hoy = api.hoyClave();
  for (const p of [1, 2, 3, 4, 5]) {
    datos.tareas.push(tarea({ titulo: `Tarea p${p}`, fecha: hoy, hora: '12:00', duracionMin: 60, prioridad: p }));
  }
  api.estado.datos = datos;
  api.estado.vista = 'calendario';
  api.estado.modoCalendario = 'semana';
  api.estado.semana = api.hoyClave();
  api.pintar();

  const html = document.querySelector('#vista-calendario').innerHTML;
  assert.match(html, /Tarea p5/, 'la tarea sigue viéndose');
  assert.doesNotMatch(html, /estrellas/, 'no quedan estrellas en el calendario');
});

test('en un bloque de tarea solapado con una clase los dos salen estrechos', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  const hoy = api.hoyClave();
  // Clase de 12:00 a 14:00 y tarea con hora de 12:00 a 13:30: se pisan.
  datos.eventos.push({
    id: 'ev1',
    titulo: 'Física',
    etiqueta: 'Física',
    inicio: new Date(`${hoy}T12:00:00`),
    fin: new Date(`${hoy}T14:00:00`),
    color: '#7c9cff',
    fuente: 'ual',
  });
  datos.tareas.push(tarea({ titulo: 'Repaso', fecha: hoy, hora: '12:00', duracionMin: 90, prioridad: 4 }));
  api.estado.datos = datos;
  api.estado.vista = 'calendario';
  api.estado.modoCalendario = 'semana';
  api.estado.semana = hoy;
  api.pintar();

  const html = document.querySelector('#vista-calendario').innerHTML;
  const estrechos = html.match(/width:calc\(50% - 4px\)/g) || [];
  assert.strictEqual(estrechos.length, 2, 'clase y tarea comparten la columna a mitades');
  assert.match(html, /left:calc\(50% \+ 2px\)/, 'el segundo bloque se desplaza a la derecha');
});

/* ------------------------------------------------- asistencia, notas y esconder */

test('formateaNota sale con coma y con guion si no hay nota', () => {
  const { api } = montarApp(estadoFalso());
  assert.strictEqual(api.formateaNota(6.48), '6,48');
  assert.strictEqual(api.formateaNota(10), '10,00');
  assert.strictEqual(api.formateaNota(0), '0,00');
  assert.strictEqual(api.formateaNota(null), '—');
  assert.strictEqual(api.formateaNota(undefined), '—');
});

test('notasEnCurso trae las que tienen nota y las activas que aun no tienen', () => {
  const { api } = montarApp(estadoFalso());
  const datos = estadoFalso();
  datos.notas = [
    { asignaturaId: 'arq', nombre: 'Arquitectura de Computadores', corto: 'Arquitectura', color: '#7c9cff', media: 6.48, aprobado: false, motivo: 'x', exigirTodas: true, criterios: [] },
  ];
  api.estado.datos = datos;

  const lista = api.notasEnCurso();
  const ids = lista.map((n) => n.asignaturaId);
  assert.ok(ids.includes('arq'), 'la que tiene nota sale');
  assert.ok(ids.includes('so'), 'la activa sin nota tambien, para poder meterla');
  assert.ok(!ids.includes('eda2'), 'la asignatura desactivada no se ofrece');
  const sinNota = lista.find((n) => n.asignaturaId === 'so');
  assert.strictEqual(sinNota.media, null);
  assert.match(sinNota.motivo, /no hay notas/i);
});

test('el color de la clase sale segun la asistencia, y sin marcar se queda neutra', () => {
  const { api } = montarApp(estadoFalso());
  const ev = (estado) => ({ titulo: 'Clase', etiqueta: 'Clase', lugar: 'A1', inicio: 0, fin: 0, color: '#7c9cff', asistencia: estado ? { estado, prioridad: 3 } : null });

  assert.strictEqual(api.asistenciaDe(ev('si')), 'si');
  assert.match(api.filaEvento(ev('si'), 0), /asist-asistida/);
  assert.match(api.filaEvento(ev('no'), 0), /asist-perdida/);
  assert.match(api.filaEvento(ev('recuperada'), 0), /asist-recuperada/);
  assert.doesNotMatch(api.filaEvento(ev(null), 0), /asist-(asistida|perdida|recuperada)/);
  assert.match(api.descripcionAsistencia(ev('si')), /Asistida/);
  assert.strictEqual(api.descripcionAsistencia(ev(null)), 'Sin marcar');
});

test('Progreso pinta la nota final y enlaza a Asignaturas sin editar ahí', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  datos.notas = [
    { asignaturaId: 'arq', nombre: 'Arquitectura de Computadores', corto: 'Arquitectura', color: '#7c9cff', media: 6.48, aprobado: false, motivo: 'Media 6,48, pero Practicas está por debajo de 5', exigirTodas: true, criterios: [] },
    { asignaturaId: 'so', nombre: 'Sistemas Operativos', corto: 'Sistemas Oper.', color: '#ffb74d', media: 7.1, aprobado: true, motivo: 'Media 7,10', exigirTodas: true, criterios: [] },
  ];
  api.estado.datos = datos;
  api.estado.vista = 'progreso';
  api.pintar();

  const html = document.querySelector('#vista-progreso').innerHTML;
  assert.match(html, /6,48/);
  assert.match(html, /7,10/);
  assert.match(html, /Suspensa/);
  assert.match(html, /Aprobada/);
  assert.match(html, /data-ir-asignaturas="arq"/, 'la nota lleva a la asignatura');
  assert.doesNotMatch(html, /data-notas="arq"/, 'las notas no se editan desde Progreso');
  assert.doesNotMatch(html, /undefined/, 'nada de "undefined" en pantalla');
});

test('Asignaturas enseña la nota final y tarjetas para las que solo tienen notas', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  datos.tareas = [tarea({ titulo: 'Practicas', asignaturaId: 'arq', fecha: api.hoyClave() })];
  datos.notas = [
    { asignaturaId: 'arq', nombre: 'Arquitectura de Computadores', corto: 'Arquitectura', color: '#7c9cff', media: 6.48, aprobado: false, motivo: '', exigirTodas: true, criterios: [{ id: 'p1', nombre: 'Practicas', peso: 100 }] },
    { asignaturaId: 'so', nombre: 'Sistemas Operativos', corto: 'Sistemas Oper.', color: '#ffb74d', media: 7.1, aprobado: true, motivo: '', exigirTodas: true, criterios: [{ id: 'e1', nombre: 'Examen', peso: 100 }] },
  ];
  api.estado.datos = datos;
  api.estado.vista = 'tareas';
  api.estado.filtros = { texto: '', asignatura: '', tipo: '', estado: 'pendientes', periodo: 'todo' };
  api.pintar();

  const html = document.querySelector('#vista-tareas').innerHTML;
  assert.match(html, /asignatura-card-nota[^>]*>6,48</, 'la tarjeta de Arquitectura lleva su nota');
  assert.match(html, /data-abrir-tareas="arq"/);
  assert.match(html, /data-abrir-tareas="so"/, 'una asignatura sin tareas pero con notas tambien tiene tarjeta');
});

test('Progreso enseña asistidas, no asistidas, recuperadas y porcentaje sin "sin marcar"', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  datos.asistencia = { total: 10, marcadas: 8, asistidas: 5, perdidas: 2, recuperadas: 1, sinMarcar: 2, porcentaje: 55 };
  api.estado.datos = datos;
  api.estado.vista = 'progreso';
  api.pintar();

  const html = document.querySelector('#vista-progreso').innerHTML;
  assert.match(html, /55%/);
  assert.match(html, /Asistidas/);
  assert.match(html, /No asistidas/);
  assert.match(html, /Recuperadas/);
  assert.doesNotMatch(html, /Sin marcar/);
});

/** Un evento de clase ya pasado con la asistencia en un estado. */
function clase(asignaturaId, h, estado, offset = 0) {
  const msHora = 3600000;
  const inicio = Date.now() - (10 + offset) * 24 * 3600000;
  return { tipo: 'clase', asignaturaId, inicio, fin: inicio + h * msHora, asistencia: { estado } };
}

test('resumenHoras cuenta solo las clases asistidas y las tareas completadas', () => {
  const { api } = montarApp(estadoFalso());
  const msHora = 3600000;
  const h = api.resumenHoras({
    eventos: [
      clase('arq', 2, 'si'),
      clase('arq', 1, 'si', 1),
      clase('so', 1.5, 'si', 2),
      clase('so', 1, 'no', 3), // a la que no fuiste: no cuenta
      clase('so', 1, 'recuperada', 4), // tampoco
      clase('fi', 1, null, 5), // sin marcar: no se sabe si fuiste, no cuenta
      clase('bd', 2, 'si', 6),
      { tipo: 'gimnasio', inicio: 0, fin: msHora / 2 }, // el gimnasio no es clase
    ],
    tareas: [
      { asignaturaId: 'arq', duracionMin: 60, hecha: true },
      { asignaturaId: 'arq', duracionMin: 120, hecha: false }, // pendiente: no cuenta
      { asignaturaId: 'so', duracionMin: 90, hecha: true },
      { asignaturaId: null, duracionMin: 30, hecha: true },
      { asignaturaId: 'fi', duracionMin: null, hecha: true }, // sin duración no suma
    ],
  });
  // Clases: 2 + 1 + 1,5 + 2 (bd) = 6,5 h en 4 clases.
  assert.strictEqual(h.horasClase, 6.5);
  assert.strictEqual(h.numClases, 4);
  // Tareas completadas: 60 + 90 + 30 = 3 h.
  assert.strictEqual(h.horasTarea, 3);
  assert.strictEqual(h.total, 9.5);

  const arq = h.porAsignatura.find((e) => e.asignaturaId === 'arq');
  assert.strictEqual(arq.numClases, 2);
  assert.strictEqual(arq.horasClase, 3);
  assert.strictEqual(arq.horasTarea, 1);
  assert.strictEqual(arq.total, 4);
  const so = h.porAsignatura.find((e) => e.asignaturaId === 'so');
  assert.strictEqual(so.horasClase, 1.5);
  assert.strictEqual(so.horasTarea, 1.5);
  assert.strictEqual(so.total, 3);
  // La clase a la que no se fue no aparece por ningun lado.
  assert.strictEqual(h.porAsignatura.find((e) => e.asignaturaId === 'fi'), undefined);
  // Lo que no es de ninguna asignatura va a su propio cajón.
  assert.strictEqual(h.sinAsignatura.horasTarea, 0.5);
  assert.strictEqual(h.sinAsignatura.total, 0.5);
});

test('resumenHoras ignora las clases asistidas que todavía no han ocurrido', () => {
  const { api } = montarApp(estadoFalso());
  const msHora = 3600000;
  const inicio = Date.now() + 24 * 3600000; // mañana
  const h = api.resumenHoras({
    eventos: [{ tipo: 'clase', asignaturaId: 'arq', inicio, fin: inicio + msHora * 2, asistencia: { estado: 'si' } }],
    tareas: [],
  });
  assert.strictEqual(h.horasClase, 0);
  assert.strictEqual(h.numClases, 0);
  assert.strictEqual(h.total, 0);
  assert.deepStrictEqual([...h.porAsignatura], []);
});

test('resumenHoras ordena las asignaturas de mas a menos horas', () => {
  const { api } = montarApp(estadoFalso());
  const h = api.resumenHoras({
    eventos: [clase('so', 1, 'si', 2), clase('arq', 3, 'si')],
    tareas: [],
  });
  // El array viene del contexto vm, asi que se copia aqui: si no, deepStrictEqual
  // lo rechaza por tener otro prototipo.
  assert.deepStrictEqual([...h.porAsignatura].map((e) => e.asignaturaId), ['arq', 'so']);
});

test('formatearHoras pasa las horas a "h" con coma decimal', () => {
  const { api } = montarApp(estadoFalso());
  assert.strictEqual(api.formatearHoras(2), '2 h');
  assert.strictEqual(api.formatearHoras(2.5), '2,5 h');
  assert.strictEqual(api.formatearHoras(0), '0 h');
});

test('resumenHoras reparte las horas por asignatura contando clase y tareas', () => {
  const { api } = montarApp(estadoFalso());
  const msHora = 3600000;
  const inicio = Date.now() - 10 * 24 * 3600000;
  const h = api.resumenHoras({
    eventos: [
      { tipo: 'clase', asignaturaId: 'arq', inicio, fin: inicio + msHora * 2, asistencia: { estado: 'si' } },
      { tipo: 'clase', asignaturaId: 'so', inicio, fin: inicio + msHora, asistencia: { estado: 'si' } },
    ],
    tareas: [
      { asignaturaId: 'arq', duracionMin: 60, hecha: true },
      { asignaturaId: 'so', duracionMin: 60, hecha: false },
    ],
  });
  const arq = h.porAsignatura.find((e) => e.asignaturaId === 'arq');
  assert.strictEqual(arq.horasClase, 2);
  assert.strictEqual(arq.horasTarea, 1);
  assert.strictEqual(arq.total, 3);
  const so = h.porAsignatura.find((e) => e.asignaturaId === 'so');
  assert.strictEqual(so.total, 1);
  assert.strictEqual(h.total, 4);
});

test('idsHorasVisibles: sin eleccion salen todas, con eleccion solo esas', () => {
  const { api } = montarApp(estadoFalso());
  const asigs = [
    { id: 'arq', activa: true },
    { id: 'so', activa: true },
    { id: 'eda2', activa: false },
  ];
  // null = nunca se ha tocado el selector: todas las activas.
  assert.deepStrictEqual([...api.idsHorasVisibles(asigs, null)].sort(), ['arq', 'so']);
  // Una lista es una eleccion: solo esas, y las inactivas nunca entran.
  assert.deepStrictEqual([...api.idsHorasVisibles(asigs, ['so'])], ['so']);
  assert.deepStrictEqual([...api.idsHorasVisibles(asigs, ['eda2'])], []);
  // Una lista vacia guardada significa "ninguna", no "todas".
  assert.deepStrictEqual([...api.idsHorasVisibles(asigs, [])], []);
});

test('filasHorasPorAsignatura quita las no elegidas y anade la fila sin asignatura', () => {
  const { api } = montarApp(estadoFalso());
  const resumen = {
    porAsignatura: [
      { asignaturaId: 'arq', numClases: 1, horasClase: 2, horasTarea: 1, total: 3 },
      { asignaturaId: 'so', numClases: 2, horasClase: 3, horasTarea: 0, total: 3 },
    ],
    sinAsignatura: { numClases: 0, horasClase: 0, horasTarea: 0.5, total: 0.5 },
  };
  const r = api.filasHorasPorAsignatura(resumen, new Set(['so']));
  assert.deepStrictEqual([...r.filas].map((f) => f.asignaturaId), ['so', null]);
  assert.strictEqual(r.maximo, 3);
});

test('Progreso enseña el bloque de horas con el total y el desglose', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  const msHora = 3600000;
  const inicio = Date.now() - 10 * 24 * 3600000;
  datos.eventos = [{ tipo: 'clase', inicio, fin: inicio + msHora, asistencia: { estado: 'si' } }];
  datos.tareas = [{ duracionMin: 60, hecha: true }];
  api.estado.datos = datos;
  api.estado.vista = 'progreso';
  api.pintar();

  const html = document.querySelector('#vista-progreso').innerHTML;
  assert.match(html, /Horas/);
  assert.match(html, /En total/);
  assert.match(html, /2 h/, 'el total: 1 h de clase asistida + 1 h de tarea completada');
  assert.doesNotMatch(html, /Clases asistidas/);
  assert.match(html, /En clase/);
});

test('Progreso reparte las horas por asignatura con selector para elegir cuales', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  const msHora = 3600000;
  const inicio = Date.now() - 10 * 24 * 3600000;
  datos.eventos = [
    { tipo: 'clase', asignaturaId: 'arq', inicio, fin: inicio + msHora * 2, asistencia: { estado: 'si' } },
    { tipo: 'clase', asignaturaId: 'so', inicio, fin: inicio + msHora, asistencia: { estado: 'si' } },
    { tipo: 'clase', asignaturaId: 'so', inicio: inicio - msHora, fin: inicio, asistencia: { estado: 'no' } },
  ];
  datos.tareas = [{ asignaturaId: 'arq', duracionMin: 60, hecha: true }];
  api.estado.datos = datos;
  api.estado.vista = 'progreso';
  api.pintar();

  const html = document.querySelector('#vista-progreso').innerHTML;
  // Selector con las asignaturas activas (la inactiva 'eda2' no sale).
  assert.match(html, /data-horas-asig="arq"/);
  assert.match(html, /data-horas-asig="so"/);
  assert.doesNotMatch(html, /data-horas-asig="eda2"/);
  // Tabla con el reparto: 2 h de clase + 1 h de tarea = 3 h en Arquitectura.
  assert.match(html, /Arquitectura de Computadores/);
  assert.match(html, /3 h/);
  // La clase a la que no se fue no suma, asi que SO solo tiene la suya, 1 h.
  assert.match(html, /Sistemas Operativos/);
  // Y el bloque avisa de que solo cuenta lo ya hecho.
  assert.match(html, /Solo cuenta lo que ya has hecho/);
});

test('horasPorSemana reparte clases y tareas por semanas, en orden', () => {
  const { api } = montarApp(estadoFalso());
  const msHora = 3600000;
  const hace10d = Date.now() - 10 * 24 * msHora;
  const hace3d = Date.now() - 3 * 24 * msHora;
  const datos = {
    eventos: [
      { tipo: 'clase', inicio: hace10d, fin: hace10d + msHora, asistencia: { estado: 'si' } },
      { tipo: 'clase', inicio: hace10d - msHora, fin: hace10d, asistencia: { estado: 'no' } },
      { tipo: 'clase', inicio: Date.now() + 24 * msHora, fin: Date.now() + 25 * msHora, asistencia: { estado: 'si' } },
    ],
    tareas: [
      { hecha: true, duracionMin: 120, completada: new Date(hace3d).toISOString() },
      { hecha: false, duracionMin: 120, fecha: api.hoyClave() },
    ],
  };
  const semanas = api.horasPorSemana(datos, { semanas: 12 });
  assert.strictEqual(semanas.length, 12);
  assert.strictEqual(semanas[11].lunes, api.lunesDe(api.hoyClave()), 'la última es la semana actual');
  const porLunes = new Map(semanas.map((s) => [s.lunes, s.horas]));
  assert.strictEqual(porLunes.get(api.lunesDe(api.claveFecha(hace10d))), 1, '1 h de la clase asistida');
  assert.strictEqual(porLunes.get(api.lunesDe(api.claveFecha(hace3d))), 2, '2 h de la tarea completada');
});

test('horasPorSemana usa la fecha de la tarea si no hay completada', () => {
  const { api } = montarApp(estadoFalso());
  const lunes = api.lunesDe(api.sumarDias(api.hoyClave(), -14));
  const datos = { eventos: [], tareas: [{ hecha: true, duracionMin: 90, fecha: api.sumarDias(lunes, 1) }] };
  const semanas = api.horasPorSemana(datos, { semanas: 12 });
  const porLunes = new Map(semanas.map((s) => [s.lunes, s.horas]));
  assert.strictEqual(porLunes.get(lunes), 1.5);
});

test('una tarea hecha cuenta en su fecha planificada aunque se complete otro dia', () => {
  const { api } = montarApp(estadoFalso());
  const lunes = api.lunesDe(api.sumarDias(api.hoyClave(), -14));
  const fecha = api.sumarDias(lunes, 6);
  const completada = `${api.sumarDias(lunes, 7)}T10:00:00`;
  const t = { hecha: true, duracionMin: 90, fecha, completada };
  const datos = { eventos: [], tareas: [t] };
  const semanas = api.horasPorSemana(datos, { semanas: 12 });
  const porLunes = new Map(semanas.map((s) => [s.lunes, s.horas]));

  assert.strictEqual(api.claveHechaTarea(t), fecha, 'manda la fecha planificada');
  assert.strictEqual(porLunes.get(lunes), 1.5, 'las horas caen en la semana del domingo');
  assert.strictEqual(porLunes.get(api.sumarDias(lunes, 7)) || 0, 0, 'no se cuelan en la semana en que se marcó');
});

test('la navegación de semanas mueve la ventana y se para en los límites', () => {
  const { api } = montarApp(estadoFalso());
  const hoy = api.hoyClave();
  const datos = estadoFalso();
  datos.tareas = [tarea({ fecha: api.sumarDias(hoy, -21), hecha: true, duracionMin: 60, asignaturaId: 'arq' })];
  api.estado.datos = datos;

  assert.strictEqual(api.maxSemanasAtras(datos), 3, 'hay historia tres semanas atrás');
  const atras = api.horasPorSemana(datos, { semanas: 4, atras: 3 });
  assert.strictEqual(atras.find((s) => s.horas > 0).horas, 1, 'la ventana se desplaza');

  api.moverSemanas(1);
  assert.strictEqual(api.estado.semanasAtras, 1);
  api.moverSemanas(99);
  assert.strictEqual(api.estado.semanasAtras, 3, 'no pasa de la primera semana con datos');
  api.moverSemanas(-99);
  assert.strictEqual(api.estado.semanasAtras, 0, 'no se va al futuro');
  api.moverSemanas('actual');
  assert.strictEqual(api.estado.semanasAtras, 0);

  api.estado.semanasAtras = 3;
  const nav = api.navegacionSemanasHtml(api.horasPorSemana(datos, { semanas: 4, atras: 3 }));
  assert.match(nav, /data-semanas-paso="1" disabled/);
  assert.match(nav, /data-semanas-paso="actual"/);
  assert.match(nav, /3 sem\. atrás/);
});

test('Progreso pinta la navegación de semanas y conserva el estado al repintar', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  const hoy = api.hoyClave();
  datos.tareas = [tarea({ fecha: api.sumarDias(hoy, -14), hecha: true, duracionMin: 60, asignaturaId: 'arq' })];
  api.estado.datos = datos;
  api.estado.vista = 'progreso';
  api.estado.semanasAtras = 1;
  api.pintar();

  const html = document.querySelector('#vista-progreso').innerHTML;
  assert.match(html, /data-semanas-paso="1"/);
  assert.match(html, /data-semanas-paso="-1"/);
  assert.match(html, /1 sem\. atrás/);
});

test('fraseHoras elige frase por tramo, es estable y va variando', () => {
  const { api } = montarApp(estadoFalso());
  assert.ok(api.FRASES_HORAS.inicio.includes(api.fraseHoras(0, 50, 0)));
  assert.ok(api.FRASES_HORAS.arranque.includes(api.fraseHoras(5, 50, 0)));
  assert.ok(api.FRASES_HORAS.medio.includes(api.fraseHoras(30, 50, 0)));
  assert.ok(api.FRASES_HORAS.recta.includes(api.fraseHoras(45, 50, 0)));
  assert.ok(api.FRASES_HORAS.meta.includes(api.fraseHoras(50, 50, 0)));
  assert.ok(api.FRASES_HORAS.superada.includes(api.fraseHoras(70, 50, 0)));
  assert.strictEqual(api.fraseHoras(30, 50, 3), api.fraseHoras(30, 50, 3), 'estable para la misma semana');
  const variadas = new Set([0, 1, 2, 3, 4, 5, 6, 7].map((s) => api.fraseHoras(30, 50, s)));
  assert.ok(variadas.size >= 2, 'a lo largo de las semanas va cambiando la frase');
});

test('miniObjetivosHoras marca los hitos ya alcanzados', () => {
  const { api } = montarApp(estadoFalso());
  const hitos = api.miniObjetivosHoras(30, 40);
  assert.deepStrictEqual([...hitos.map((h) => h.objetivo)], [10, 20, 30, 40]);
  assert.deepStrictEqual([...hitos.map((h) => h.alcanzado)], [true, true, true, false]);
  assert.match(api.chipsHitosHoras(30, 40), /✓ A mitad/);
  assert.match(api.chipsHitosHoras(30, 40), /○ Meta/);
});

test('graficoHorasSvg dibuja barras, la meta y resalta la que cumple', () => {
  const { api } = montarApp(estadoFalso());
  const actual = api.lunesDe(api.hoyClave());
  const svg = api.graficoHorasSvg(
    [
      { lunes: api.sumarDias(actual, -7), horas: 60 },
      { lunes: actual, horas: 10 },
    ],
    50,
  );
  assert.match(svg, /<svg class="grafico-horas"/);
  assert.match(svg, /grafico-barra cumple/, 'la semana de 60 h llega a la meta');
  assert.match(svg, /grafico-meta/);
  assert.match(svg, /meta 50 h/);
  assert.match(svg, /grafico-barra actual/, 'la semana actual va marcada');
});

test('metaHorasSemana: 50 por defecto y respeta la config', () => {
  const { api } = montarApp(estadoFalso());
  api.estado.datos = estadoFalso();
  assert.strictEqual(api.metaHorasSemana(), 50);
  api.estado.datos.config.metaHorasSemana = 30;
  assert.strictEqual(api.metaHorasSemana(), 30);
  api.estado.datos.config.metaHorasSemana = 0;
  assert.strictEqual(api.metaHorasSemana(), 50);
  api.estado.datos.config.metaHorasSemana = 'nada';
  assert.strictEqual(api.metaHorasSemana(), 50);
});

test('Progreso muestra la meta semanal y abre el gráfico al pinchar', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  api.estado.datos = datos;
  api.estado.vista = 'progreso';
  api.pintar();

  const html = document.querySelector('#vista-progreso').innerHTML;
  assert.match(html, /Esta semana/);
  assert.match(html, /de 50 h/);
  assert.match(html, /data-horas-abrir/);
  assert.match(html, /Ver gráfico/);

  api.abrirModalHoras();
  const modal = document.querySelector('#modal-form').innerHTML;
  assert.match(modal, /grafico-horas/);
  assert.match(modal, /name="metaHorasSemana"/);
  assert.match(modal, /Clase y estudio en casa:/);
  assert.match(modal, /data-clases-unidad="semana"/);
  assert.match(modal, /Estudio en casa<\/span>/);
});

test('aportesDeEstudio separa clases y tareas y descarta lo que no cuenta', () => {
  const { api } = montarApp(estadoFalso());
  const ahora = Date.now();
  const datos = {
    eventos: [
      { tipo: 'clase', asignaturaId: 'arq', inicio: ahora - 7200000, fin: ahora - 3600000, asistencia: { estado: 'si' } },
      { tipo: 'clase', asignaturaId: 'arq', inicio: ahora - 7200000, fin: ahora - 3600000, asistencia: { estado: 'no' } },
      { tipo: 'clase', inicio: ahora + 3600000, fin: ahora + 7200000, asistencia: { estado: 'si' } },
    ],
    tareas: [
      { hecha: true, duracionMin: 60, asignaturaId: 'so', fecha: '2026-10-05' },
      { hecha: true, duracionMin: 0, fecha: '2026-10-05' },
      { hecha: false, duracionMin: 60, fecha: '2026-10-05' },
    ],
  };
  const aportes = api.aportesDeEstudio(datos);
  assert.strictEqual(aportes.length, 2);
  assert.strictEqual(aportes.find((a) => a.tipo === 'clase').ms, 3600000);
  assert.strictEqual(aportes.find((a) => a.tipo === 'tarea').ms, 3600000);
  assert.strictEqual(api.tareasSinDuracion(datos).length, 1, 'solo la hecha sin duracion');
});

test('todos los tipos de tarea hecha con duracion suman horas de estudio', () => {
  const { api } = montarApp(estadoFalso());
  const hoy = api.hoyClave();
  const tipos = ['examen', 'repaso', 'lectura', 'ejercicios', 'clase', 'laboratorio', 'otro'];
  const datos = {
    tareas: tipos.map((tipo, i) => ({
      tipo,
      hecha: true,
      duracionMin: 30,
      asignaturaId: 'so',
      fecha: hoy,
      id: `t${i}`,
    })),
  };
  const aportes = api.aportesDeEstudio(datos).filter((a) => a.tipo === 'tarea');
  assert.strictEqual(aportes.length, tipos.length);
  assert.strictEqual(aportes.reduce((s, a) => s + a.ms, 0), tipos.length * 30 * 60000);
  const porDia = api.estudioCasaPorDia(datos, { dias: 1 });
  assert.strictEqual(porDia[0].clave, hoy);
  assert.strictEqual(porDia[0].horas, tipos.length * 0.5);
});

test('los laboratorios asistidos cuentan como clase en horas y en carga semanal', () => {
  const { api } = montarApp(estadoFalso());
  const msHora = 3600000;
  const fin = Date.now() - 60000;
  const inicio = fin - 2 * msHora;
  const dia = api.claveFecha(inicio);
  const lunes = api.lunesDe(dia);
  const datos = {
    eventos: [
      { tipo: 'laboratorio', asignaturaId: 'arq', inicio, fin, asistencia: { estado: 'si' } },
      { tipo: 'laboratorio', asignaturaId: 'arq', inicio, fin, asistencia: { estado: 'no' } },
      { tipo: 'laboratorio', asignaturaId: 'arq', inicio: Date.now() + msHora, fin: Date.now() + 2 * msHora, asistencia: { estado: 'si' } },
      { tipo: 'clase', asignaturaId: 'so', inicio: fin - msHora, fin, asistencia: { estado: 'si' } },
    ],
  };

  const aportes = api.aportesDeEstudio(datos);
  assert.strictEqual(aportes.filter((a) => a.tipo === 'clase').length, 2, 'la clase y el laboratorio asistido');
  assert.strictEqual(aportes.filter((a) => a.tipo === 'clase').reduce((s, a) => s + a.ms, 0), 3 * msHora);

  const { filas, total } = api.horasPorAsignaturaDeSemana(datos, lunes);
  const arq = filas.find((f) => f.id === 'arq');
  assert.ok(arq, 'el laboratorio aparece en la barrita de Arquitectura');
  assert.strictEqual(arq.horasClase, 2);
  assert.strictEqual(arq.total, 2);
  assert.strictEqual(total, 3);

  const porDia = api.horasClasePorDia(datos, { dias: 7 });
  assert.strictEqual(porDia.find((x) => x.clave === dia).horas, 3, 'laboratorio y clase del mismo dia');

  if (api.lunesDe(api.hoyClave()) === lunes) {
    // La carga mide el horario, no la asistencia: aqui solo va el laboratorio.
    const carga = api.cargaSemanal({ eventos: [datos.eventos[0]] });
    assert.strictEqual(carga.claseHoras, 2, 'el laboratorio tambien entra en la carga de la semana');
    assert.strictEqual(carga.ocupadas, 2);
  }
});

test('resumenHoras cuenta el gimnasio ya pasado y lo separa de las asignaturas', () => {
  const { api } = montarApp(estadoFalso());
  const ahora = Date.now();
  const msHora = 3600000;
  const datos = {
    eventos: [
      { tipo: 'gimnasio', fuente: 'gimnasio', inicio: ahora - 3 * msHora, fin: ahora - msHora },
      { tipo: 'gimnasio', fuente: 'gimnasio', inicio: ahora + msHora, fin: ahora + 3 * msHora },
      // Un evento con forma de gimnasio pero sin la fuente real no cuenta: los
      // tests y los datos viejos pueden traer eventos sueltos.
      { tipo: 'gimnasio', inicio: ahora - 5 * msHora, fin: ahora - 4 * msHora },
    ],
  };
  const resumen = api.resumenHoras(datos);
  assert.strictEqual(resumen.horasGimnasio, 2);
  assert.strictEqual(resumen.numGimnasios, 1);
  assert.strictEqual(resumen.total, 2);
  assert.strictEqual(resumen.porAsignatura.length, 0, 'el gimnasio no se reparte por asignatura');
});

test('horasPorSemana suma el gimnasio a la semana y lo pinta como categoria propia', () => {
  const { api } = montarApp(estadoFalso());
  const ahora = Date.now();
  const msHora = 3600000;
  const inicio = ahora - 2 * msHora;
  const enSemana = api.lunesDe(api.claveFecha(inicio));
  const datos = { eventos: [{ tipo: 'gimnasio', fuente: 'gimnasio', inicio, fin: ahora }] };
  const semana = api.horasPorSemana(datos, { semanas: 2 }).find((s) => s.lunes === enSemana);
  assert.strictEqual(semana.horas, 2);
  assert.strictEqual(semana.porAsignatura.__gimnasio__, 2);

  const svg = api.graficoHorasSvg([semana], 10, { modo: 'asignatura' });
  assert.match(svg, /#e879f9/);
  assert.match(svg, /Gimnasio: 2 h/);
  assert.match(api.leyendaHoras([semana]), /Gimnasio/);
});

test('cargaSemanal cuenta el gimnasio de la semana como tiempo ocupado', () => {
  const { api } = montarApp(estadoFalso());
  const msHora = 3600000;
  const mediodia = Date.parse(`${api.hoyClave()}T12:00:00`);
  const datos = { eventos: [{ tipo: 'gimnasio', fuente: 'gimnasio', inicio: mediodia, fin: mediodia + 2 * msHora }] };
  const carga = api.cargaSemanal(datos);
  assert.strictEqual(carga.gimnasioHoras, 2);
  assert.strictEqual(carga.ocupadas, 2);
});

test('horasPorSemana reparte las horas por asignatura en cada semana', () => {
  const { api } = montarApp(estadoFalso());
  const msHora = 3600000;
  const hace3d = Date.now() - 3 * msHora;
  const enSemana = api.lunesDe(api.claveFecha(hace3d));
  const datos = {
    eventos: [{ tipo: 'clase', asignaturaId: 'arq', inicio: hace3d, fin: hace3d + msHora, asistencia: { estado: 'si' } }],
    tareas: [{ hecha: true, duracionMin: 120, asignaturaId: 'so', completada: new Date(hace3d).toISOString() }],
  };
  const semana = api.horasPorSemana(datos, { semanas: 6 }).find((s) => s.lunes === enSemana);
  assert.deepStrictEqual({ ...semana.porAsignatura }, { arq: 1, so: 2 });
});

test('horasClasePorDia cuenta solo las clases a las que fuiste, por dia', () => {
  const { api } = montarApp(estadoFalso());
  const msHora = 3600000;
  const hoy = api.hoyClave();
  const ayer = api.sumarDias(hoy, -1);
  const mediodiaAyer = Date.parse(`${ayer}T12:00:00`);
  const datos = {
    eventos: [
      { tipo: 'clase', inicio: mediodiaAyer, fin: mediodiaAyer + msHora, asistencia: { estado: 'si' } },
      { tipo: 'clase', inicio: mediodiaAyer, fin: mediodiaAyer + msHora, asistencia: { estado: 'no' } },
      { tipo: 'clase', inicio: Date.now() + msHora, fin: Date.now() + 2 * msHora, asistencia: { estado: 'si' } },
    ],
    tareas: [{ hecha: true, duracionMin: 60 }],
  };
  const serie = api.horasClasePorDia(datos, { dias: 7 });
  assert.strictEqual(serie.length, 7, 'una entrada por dia');
  assert.strictEqual(serie[serie.length - 1].clave, hoy);
  assert.strictEqual(serie[serie.length - 1].horas, 0, 'la clase futura no cuenta');
  const diaAyer = serie.find((x) => x.clave === ayer);
  assert.strictEqual(diaAyer.horas, 1, 'solo cuenta la clase asistida ya terminada');
  assert.strictEqual(serie.reduce((s, x) => s + x.horas, 0), 1, 'ni la no asistida ni la futura ni la tarea');
});

test('clasesPorSemana agrupa las clases asistidas por semana', () => {
  const { api } = montarApp(estadoFalso());
  const msHora = 3600000;
  const hace3d = Date.now() - 3 * msHora;
  const lunes = api.lunesDe(api.claveFecha(hace3d));
  const datos = {
    eventos: [
      { tipo: 'clase', inicio: hace3d, fin: hace3d + 2 * msHora, asistencia: { estado: 'si' } },
      { tipo: 'clase', inicio: hace3d, fin: hace3d + 2 * msHora, asistencia: { estado: 'recuperada' } },
    ],
  };
  const serie = api.clasesPorSemana(datos, { semanas: 6 });
  const semana = serie.find((s) => s.clave === lunes);
  assert.strictEqual(semana.horas, 2);
  assert.strictEqual(serie.length, 6);
});

test('estudioCasaPorDia y estudioCasaPorSemana cuentan solo tareas hechas con duración', () => {
  const { api } = montarApp(estadoFalso());
  const lunes = api.lunesDe(api.hoyClave());
  const martes = api.sumarDias(api.hoyClave(), -1);
  const miercoles = api.hoyClave();
  const datos = {
    eventos: [{ tipo: 'clase', inicio: Date.parse(`${martes}T10:00:00`), fin: Date.parse(`${martes}T11:00:00`), asistencia: { estado: 'si' } }],
    tareas: [
      { fecha: martes, duracionMin: 120, hecha: true },
      { fecha: martes, duracionMin: 60, hecha: false },
      { fecha: miercoles, duracionMin: 30, hecha: true },
      { fecha: miercoles, hecha: true },
    ],
  };

  const porDia = api.estudioCasaPorDia(datos, { dias: 28 });
  const martesFila = porDia.find((s) => s.clave === martes);
  const miercolesFila = porDia.find((s) => s.clave === miercoles);
  assert.ok(martesFila && martesFila.horas === 2, 'ni la clase ni la tarea sin duración');
  assert.ok(miercolesFila && miercolesFila.horas === 0.5);

  const porSemana = api.estudioCasaPorSemana(datos, { semanas: 2 });
  assert.strictEqual(porSemana.find((s) => s.clave === lunes).horas, 2.5);
  assert.strictEqual(porSemana.reduce((s, x) => s + x.horas, 0), 2.5);
});

test('serieClaseYCasa alinea las dos series por clave', () => {
  const { api } = montarApp(estadoFalso());
  const clases = [{ clave: '2026-10-05', horas: 2 }, { clave: '2026-10-06', horas: 0 }];
  const casa = [{ clave: '2026-10-05', horas: 1.5 }, { clave: '2026-10-06', horas: 3 }];
  const juntas = api.serieClaseYCasa(clases, casa);
  assert.deepStrictEqual(Array.from(juntas, (s) => ({ clave: s.clave, horas: s.horas, casa: s.casa })), [
    { clave: '2026-10-05', horas: 2, casa: 1.5 },
    { clave: '2026-10-06', horas: 0, casa: 3 },
  ]);
  const sinCasa = api.serieClaseYCasa(clases, []);
  assert.deepStrictEqual(Array.from(sinCasa, (s) => ({ clave: s.clave, horas: s.horas, casa: s.casa })), [
    { clave: '2026-10-05', horas: 2, casa: 0 },
    { clave: '2026-10-06', horas: 0, casa: 0 },
  ]);
});

test('graficoClasesSvg apila clase y estudio en casa con dos colores', () => {
  const { api } = montarApp(estadoFalso());
  const svg = api.graficoClasesSvg(
    [{ clave: '2026-10-05', horas: 3, casa: 2 }, { clave: '2026-10-06', horas: 0, casa: 0 }],
    { unidad: 'dia' },
  );
  assert.match(svg, /<svg class="grafico-horas"/);
  assert.match(svg, /grafico-barra verde/);
  assert.match(svg, /grafico-barra casa/);
  assert.match(svg, /Clase 3 h/);
  assert.match(svg, /Estudio en casa 2 h/);
  assert.match(svg, /05\/10/);
  assert.match(svg, /Estudio en casa<\/span>/);
  assert.match(svg, /3 h de clase y 2 h de estudio en casa/);
});

test('horasPorAsignaturaSemana agrupa las horas por asignatura y semana', () => {
  const { api } = montarApp(estadoFalso());
  const msHora = 3600000;
  const ahora = Date.now();
  const lunes = api.lunesDe(api.hoyClave());
  const datos = {
    eventos: [
      { tipo: 'clase', asignaturaId: 'arq', inicio: ahora - 2 * msHora, fin: ahora - msHora, asistencia: { estado: 'si' } },
      { tipo: 'clase', asignaturaId: 'so', inicio: ahora - 2 * msHora, fin: ahora - msHora, asistencia: { estado: 'si' } },
      { tipo: 'clase', asignaturaId: 'arq', inicio: ahora - 2 * msHora, fin: ahora - msHora, asistencia: { estado: 'no' } },
    ],
  };
  const serie = api.horasPorAsignaturaSemana(datos, { semanas: 4 });
  const semana = serie.find((s) => s.lunes === lunes);
  assert.strictEqual(serie.length, 4);
  assert.strictEqual(semana.porAsignatura.arq, 1, 'solo la clase asistida de arq');
  assert.strictEqual(semana.porAsignatura.so, 1);
  assert.strictEqual(semana.total, 2);
});

test('horasPorAsignaturaSemana respeta el filtro de visibles', () => {
  const { api } = montarApp(estadoFalso());
  const msHora = 3600000;
  const ahora = Date.now();
  const datos = {
    eventos: [
      { tipo: 'clase', asignaturaId: 'arq', inicio: ahora - 2 * msHora, fin: ahora - msHora, asistencia: { estado: 'si' } },
      { tipo: 'clase', asignaturaId: 'so', inicio: ahora - 2 * msHora, fin: ahora - msHora, asistencia: { estado: 'si' } },
    ],
  };
  const serie = api.horasPorAsignaturaSemana(datos, { semanas: 4, visibles: new Set(['arq']) });
  const semana = serie[serie.length - 1];
  assert.strictEqual(semana.porAsignatura.arq, 1);
  assert.strictEqual(semana.porAsignatura.so, undefined);
  assert.strictEqual(semana.total, 1);
});

test('ritmoTareas cuenta creadas y completadas por semana e ignora el plan semanal', () => {
  const { api } = montarApp(estadoFalso());
  const ahora = new Date().toISOString();
  const datos = {
    tareas: [
      { creada: ahora, completada: ahora, planSemanal: false },
      { creada: ahora, completada: null, planSemanal: false },
      { creada: ahora, completada: ahora, planSemanal: true },
    ],
  };
  const serie = api.ritmoTareas(datos, { semanas: 4 });
  const semana = serie[serie.length - 1];
  assert.strictEqual(serie.length, 4);
  assert.strictEqual(semana.creadas, 2, 'la del plan semanal no cuenta');
  assert.strictEqual(semana.completadas, 1);
});

test('ritmoTareas imputa la tarea completada a su fecha planificada', () => {
  const { api } = montarApp(estadoFalso());
  const lunes = api.lunesDe(api.sumarDias(api.hoyClave(), -14));
  const fecha = api.sumarDias(lunes, 6);
  const completada = `${api.sumarDias(lunes, 7)}T09:00:00`;
  const serie = api.ritmoTareas({ tareas: [{ hecha: true, fecha, completada }] }, { semanas: 4 });
  const semana = serie.find((s) => s.lunes === lunes);
  const siguiente = serie.find((s) => s.lunes === api.sumarDias(lunes, 7));
  assert.strictEqual(semana.completadas, 1);
  assert.strictEqual(siguiente.completadas, 0, 'no cuenta la semana en que se marcó');
});

test('sinImportacionMasiva quita la semana del volcado inicial y deja el resto', () => {
  const { api } = montarApp(estadoFalso());
  const serie = [
    { lunes: '2026-09-28', creadas: 278, completadas: 6 },
    { lunes: '2026-10-05', creadas: 6, completadas: 8 },
    { lunes: '2026-10-12', creadas: 32, completadas: 8 },
  ];
  const limpia = api.sinImportacionMasiva(serie);
  assert.deepStrictEqual(
    limpia.map((s) => s.lunes),
    ['2026-10-05', '2026-10-12'],
    'la semana de 278 tareas de golpe se cae; una semana de 32 se queda',
  );
  assert.strictEqual(api.sinImportacionMasiva([]).length, 0);
  assert.strictEqual(api.sinImportacionMasiva([serie[0]]).length, 1, 'con una sola semana no se toca');
  const normales = serie.slice(1);
  assert.strictEqual(api.sinImportacionMasiva(normales).length, 2, 'sin picos se queda todo');
});

test('tendenciaTareas compara la última semana con la anterior', () => {
  const { api } = montarApp(estadoFalso());
  const semanas = [
    { lunes: 'a', creadas: 5, completadas: 3 },
    { lunes: 'b', creadas: 6, completadas: 7 },
  ];
  const t = api.tendenciaTareas(semanas);
  assert.strictEqual(t.delta, 4);
  assert.strictEqual(t.totalCompletadas, 10);
  assert.strictEqual(t.mejor, 7);
});

test('constanciaEstudio calcula racha actual, mejor racha y días activos', () => {
  const { api } = montarApp(estadoFalso());
  const hoy = api.hoyClave();
  const ayer = api.sumarDias(hoy, -1);
  const tareaEn = (claveDia) => {
    const ms = Date.parse(`${claveDia}T12:00:00Z`);
    return { hecha: true, duracionMin: 60, completada: new Date(ms).toISOString() };
  };
  const datos = { tareas: [tareaEn(hoy), tareaEn(ayer), tareaEn(api.sumarDias(hoy, -2))] };
  const c = api.constanciaEstudio(datos, { dias: 14 });
  assert.ok(c.dias.length >= 14);
  assert.strictEqual(c.rachaActual, 3);
  assert.strictEqual(c.mejorRacha, 3);
  assert.strictEqual(c.totalDiasActivos, 3);
});

test('cargaSemanal suma clase y estudio de la semana y clasifica la alerta', () => {
  const { api } = montarApp(estadoFalso());
  const hoy = api.hoyClave();
  const msHora = 3600000;
  const lunes = api.lunesDe(hoy);
  const inicioClase = Date.parse(`${lunes}T10:00:00Z`);
  const datos = {
    eventos: [{ tipo: 'clase', inicio: inicioClase, fin: inicioClase + 2 * msHora }],
    tareas: [
      { fecha: lunes, duracionMin: 120, hecha: false },
      { fecha: lunes, duracionMin: 60, hecha: true },
      { fecha: api.sumarDias(lunes, 20), duracionMin: 600, hecha: false },
    ],
  };
  const c = api.cargaSemanal(datos);
  assert.strictEqual(c.claseHoras, 2);
  assert.strictEqual(c.planificadoHoras, 2);
  assert.strictEqual(c.hechasHoras, 1);
  assert.strictEqual(c.ocupadas, 5);
  assert.strictEqual(c.base, 80, 'la base es fija');
  assert.strictEqual(c.semanaHoras, 168);
  assert.ok(c.libre > 0);
  assert.strictEqual(c.exceso, 0);
  assert.strictEqual(c.alerta, 'baja', '5 h de 80 es holgado');
});

test('cargaSemanal avisa del exceso cuando lo ocupado pasa de las 80 h', () => {
  const { api } = montarApp(estadoFalso());
  const lunes = api.lunesDe(api.hoyClave());
  const tareas = [];
  for (let i = 0; i < 7; i++) tareas.push({ fecha: api.sumarDias(lunes, i), duracionMin: 14 * 60, hecha: false });
  const c = api.cargaSemanal({ eventos: [], tareas });
  assert.strictEqual(c.ocupadas, 98);
  assert.strictEqual(c.libre, 0);
  assert.strictEqual(c.exceso, 18);
  assert.strictEqual(c.porcentaje, 100);
  assert.strictEqual(c.alerta, 'alta');
});

test('graficoHorasSvg en modo asignatura apila un trozo por asignatura y el total', () => {
  const { api } = montarApp(estadoFalso());
  api.estado.datos = estadoFalso();
  const svg = api.graficoHorasSvg([{ lunes: '2026-10-05', horas: 3, porAsignatura: { arq: 2, so: 1 } }], 50, {
    modo: 'asignatura',
  });
  assert.match(svg, /<svg class="grafico-horas"/);
  assert.strictEqual((svg.match(/grafico-trozo/g) || []).length, 2);
  assert.match(svg, /<title>Arquitectura: 2 h<\/title>/);
  assert.match(svg, /<title>Sistemas Oper.: 1 h<\/title>/);
});

test('ritmoTareasHtml, calendarioConstanciaHtml y bloqueCargaSemanalHtml devuelven markup', () => {
  const { api } = montarApp(estadoFalso());
  const ritmoHtml = api.ritmoTareasHtml([{ lunes: '2026-10-05', creadas: 4, completadas: 2 }]);
  assert.match(ritmoHtml, /ritmo-barra/);
  assert.match(ritmoHtml, /ritmo-relleno acento/);

  const constancia = { dias: [{ clave: '2026-10-05', activo: true, horas: 3 }, { clave: '2026-10-06', activo: false, horas: 0 }], rachaActual: 1, mejorRacha: 1, totalDiasActivos: 1, totalHoras: 3 };
  const calHtml = api.calendarioConstanciaHtml(constancia);
  assert.match(calHtml, /constancia-rejilla/);
  assert.strictEqual((calHtml.match(/constancia-celda/g) || []).length, 2);

  const cargaHtml = api.bloqueCargaSemanalHtml({
    ocupadas: 30,
    base: 80,
    porcentaje: 38,
    alerta: 'baja',
    claseHoras: 20,
    planificadoHoras: 6,
    hechasHoras: 4,
    libre: 50,
    exceso: 0,
    noDisponible: 88,
    semanaHoras: 168,
  });
  assert.match(cargaHtml, /carga-semana/);
  assert.match(cargaHtml, /38%/);
  assert.match(cargaHtml, /La semana entera/);
  assert.match(cargaHtml, /base fija de 80 h/);
  assert.strictEqual((cargaHtml.match(/class="carga-barra"/g) || []).length, 2, 'las dos barras');
});

test('bloqueCargaSemanalHtml enseña el exceso cuando no cabe todo', () => {
  const { api } = montarApp(estadoFalso());
  const cargaHtml = api.bloqueCargaSemanalHtml({
    ocupadas: 98,
    base: 80,
    porcentaje: 100,
    alerta: 'alta',
    claseHoras: 0,
    planificadoHoras: 98,
    hechasHoras: 0,
    libre: 0,
    exceso: 18,
    noDisponible: 88,
    semanaHoras: 168,
  });
  assert.match(cargaHtml, /carga-exceso/);
  assert.match(cargaHtml, /18 h/);
});

test('semanasParaGrafico recorta las semanas de delante sin actividad', () => {
  const { api } = montarApp(estadoFalso());
  const semanas = [0, 0, 0, 0, 0, 0, 2, 3, 1, 4].map((h, i) => ({ lunes: `L${i}`, horas: h, porAsignatura: {} }));
  const recortadas = api.semanasParaGrafico(semanas, { semanas: 12, minimo: 6 });
  assert.strictEqual(recortadas.length, 6);
  assert.strictEqual(recortadas[recortadas.length - 1].horas, 4);
  const vacias = semanas.map((s) => ({ ...s, horas: 0 }));
  assert.strictEqual(api.semanasParaGrafico(vacias, { semanas: 12, minimo: 6 }).length, 10, 'sin actividad no recorta');
  assert.strictEqual(api.semanasParaGrafico(semanas, { semanas: 4, minimo: 2 }).length, 4, 'solo las ultimas semanas');
});

test('el grafico de horas no amontona las etiquetas del eje X', () => {
  const { api } = montarApp(estadoFalso());
  api.estado.datos = estadoFalso();
  const semanas = Array.from({ length: 26 }, (_, i) => ({
    lunes: `2026-09-${String((i % 28) + 1).padStart(2, '0')}`,
    horas: 10,
    porAsignatura: {},
  }));
  const svg = api.graficoHorasSvg(semanas, 50);
  const etiquetas = (svg.match(/class="grafico-eje" text-anchor="middle"/g) || []).length;
  assert.ok(etiquetas <= 9, `etiquetas del eje X: ${etiquetas}`);
  assert.ok(etiquetas >= 4, `deja algunas etiquetas: ${etiquetas}`);
  assert.match(svg, /class="grafico-meta"/);
  assert.match(svg, /meta 50 h/);
});

test('ritmoSemanal calcula lo que falta y el ritmo diario', () => {
  const { api } = montarApp(estadoFalso());
  const lunes = api.ritmoSemanal(20, 50, '2026-10-05');
  assert.strictEqual(lunes.diasRestantes, 6, 'el lunes no cuenta: quedan de martes a domingo');
  assert.strictEqual(lunes.falta, 30);
  assert.strictEqual(lunes.porDia, 5);
  assert.strictEqual(lunes.cumplida, false);
  const sabado = api.ritmoSemanal(0, 10, '2026-10-10');
  assert.strictEqual(sabado.diasRestantes, 1, 'un sábado solo queda el domingo');
  assert.strictEqual(sabado.porDia, 10);
  const domingo = api.ritmoSemanal(0, 10, '2026-10-11');
  assert.strictEqual(domingo.diasRestantes, 1);
  assert.strictEqual(domingo.porDia, 10);
  const superada = api.ritmoSemanal(55, 50, '2026-10-05');
  assert.strictEqual(superada.cumplida, true);
  assert.strictEqual(superada.falta, 0);
  assert.strictEqual(superada.sobra, 5);
});

test('rachaSemanas y deltaSemanal miran la historia reciente', () => {
  const { api } = montarApp(estadoFalso());
  const semanas = [0, 50, 0, 50, 60, 55].map((h) => ({ horas: h }));
  assert.strictEqual(api.rachaSemanas(semanas, 50), 3);
  assert.strictEqual(api.rachaSemanas(semanas, 100), 0);
  assert.strictEqual(api.deltaSemanal(semanas), -5);
  assert.strictEqual(api.deltaSemanal([{ horas: 3 }]), 0);
});

test('hitosCruzados devuelve solo los hitos que se acaban de cruzar', () => {
  const { api } = montarApp(estadoFalso());
  const meta = 40;
  assert.deepStrictEqual([...api.hitosCruzados(0, 12, meta).map((h) => h.objetivo)], [10]);
  assert.deepStrictEqual([...api.hitosCruzados(12, 12, meta).map((h) => h.objetivo)], []);
  assert.deepStrictEqual([...api.hitosCruzados(25, 41, meta).map((h) => h.objetivo)], [30, 40]);
});

test('graficoHorasSvg en modo asignatura apila trozos con color', () => {
  const { api } = montarApp(estadoFalso());
  api.estado.datos = estadoFalso();
  const actual = api.lunesDe(api.hoyClave());
  const svg = api.graficoHorasSvg([{ lunes: actual, horas: 3, porAsignatura: { arq: 2, so: 1 } }], 50, { modo: 'asignatura' });
  assert.match(svg, /grafico-trozo/);
  assert.match(svg, /fill="#7c9cff"/, 'color de Arquitectura');
  assert.match(svg, /fill="#ffb74d"/, 'color de Sistemas Oper.');
  assert.match(api.leyendaHoras([{ porAsignatura: { arq: 2 } }]), /Arquitectura/);
});

test('el grafico y la leyenda respetan el orden de asignaturas de la config', () => {
  const { api } = montarApp(estadoFalso());
  api.estado.datos = estadoFalso();
  const svg = api.graficoHorasSvg([{ lunes: '2026-10-05', horas: 4, porAsignatura: { so: 3, arq: 1 } }], 50, {
    modo: 'asignatura',
  });
  assert.ok(svg.indexOf('<title>Arquitectura') < svg.indexOf('<title>Sistemas Oper.'), 'Arquitectura va antes que Sistemas');

  const leyenda = api.leyendaHoras([{ porAsignatura: { so: 1, arq: 1 } }]);
  assert.ok(leyenda.indexOf('Arquitectura') < leyenda.indexOf('Sistemas Oper.'), 'la leyenda usa el mismo orden');
});

test('Progreso muestra el ritmo de la semana y avisa de tareas sin duracion', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  datos.config.metaHorasSemana = 50;
  datos.tareas = [{ id: 'x', titulo: 'Sin medir', hecha: true, duracionMin: 0 }];
  datos.progreso.global = { total: 1, hechas: 1, porcentaje: 100 };
  api.estado.datos = datos;
  api.estado.vista = 'progreso';
  api.pintar();

  const html = document.querySelector('#vista-progreso').innerHTML;
  assert.match(html, /Te faltan 50 h/);
  assert.match(html, /al día/);
  assert.match(html, /sin duración no cuenta/);
  assert.match(html, /data-horas-duracion/);
});

test('Progreso pinta el reparto apilado, la constancia y las dos barras de carga', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  const lunes = api.lunesDe(api.hoyClave());
  const msHora = 3600000;
  const inicio = Date.parse(`${lunes}T10:00:00Z`);
  datos.eventos = [{ tipo: 'clase', inicio, fin: inicio + 2 * msHora }];
  datos.tareas = [
    { id: 't1', titulo: 'Practicas', asignaturaId: 'arq', fecha: lunes, duracionMin: 180, hecha: false },
    { id: 't2', titulo: 'Ejercicios', asignaturaId: 'so', fecha: lunes, duracionMin: 120, hecha: true },
  ];
  datos.progreso.global = { total: 2, hechas: 1, porcentaje: 50 };
  api.estado.datos = datos;
  api.estado.vista = 'progreso';
  api.pintar();

  const html = document.querySelector('#vista-progreso').innerHTML;
  assert.match(html, /Reparto por asignatura/);
  assert.match(html, /grafico-trozo/, 'el grafico apilado por asignatura');
  assert.match(html, /leyenda-horas/);
  assert.match(html, /constancia-leyenda/, 'la escala de la constancia');
  assert.match(html, /La semana entera/);
  assert.match(html, /base fija de 80 h/);
  assert.strictEqual((html.match(/class="carga-barra"/g) || []).length, 2, 'las dos barras de carga');
  assert.match(html, /ocupadas de 80 h disponibles/);
  assert.match(html, /2 h en clase/);
  assert.match(html, /3 h de estudio pendiente/);
});

test('totalesHorasPorAsignatura ordena por horas y separa lo que no es de ninguna asignatura', () => {
  const { api } = montarApp(estadoFalso());
  const datos = datosConPartes(api);
  api.estado.datos = datos;

  const filas = api.totalesHorasPorAsignatura(api.resumenHoras(datos));
  assert.deepStrictEqual(Array.from(filas, (f) => f.id), ['arq', 'so', null]);
  assert.strictEqual(filas[0].total, 5.5, 'clase más las cuatro tareas de Arquitectura');
  assert.strictEqual(filas[0].horasClase, 1);
  assert.strictEqual(filas[0].horasTarea, 4.5);
  assert.strictEqual(filas[1].total, 1.5);
  assert.strictEqual(filas[2].nombre, 'Sin asignatura');
  assert.strictEqual(filas[2].total, 1);

  const soloSo = api.totalesHorasPorAsignatura(api.resumenHoras(datos), new Set(['so']));
  assert.deepStrictEqual(Array.from(soloSo, (f) => f.id), ['so', null], 'la fila sin asignatura siempre cuadra el total');
});

test('partesConHoras cuenta solo tareas completadas con duración y excluye las clases', () => {
  const { api } = montarApp(estadoFalso());
  const datos = datosConPartes(api);
  api.estado.datos = datos;

  const filas = api.partesConHoras(datos, 'arq');
  assert.deepStrictEqual(Array.from(filas, (f) => f.nombre), ['Matrices', 'Sin parte', 'Determinantes']);
  assert.deepStrictEqual(Array.from(filas, (f) => f.total), [2, 1.5, 1]);
  assert.deepStrictEqual(Array.from(filas, (f) => f.clave), ['parte:p1', 'sin-parte', 'parte:p2']);
  assert.ok(filas.every((f) => f.horas === f.total), 'la fila sirve al ranking y a la leyenda');

  const deSo = api.partesConHoras(datos, 'so');
  assert.strictEqual(deSo.length, 1, 'una parte ajena no se le cuela a otra asignatura');
  assert.strictEqual(deSo[0].total, 1.5);
});

test('horasPorParteSemana reparte las tareas por parte y por semana, sin clases', () => {
  const { api } = montarApp(estadoFalso());
  const datos = datosConPartes(api);
  api.estado.datos = datos;

  const semanas = api.horasPorParteSemana(datos, { asignaturaId: 'arq' });
  assert.strictEqual(semanas.length, 12);
  const actual = semanas[semanas.length - 1];
  assert.strictEqual(actual.lunes, api.lunesDe(api.hoyClave()));
  assert.strictEqual(actual.porParte['parte:p1'], 2);
  assert.strictEqual(actual.porParte['sin-parte'], 1.5);
  assert.strictEqual(actual.total, 3.5, 'la clase de hoy no entra en el desglose');

  const anterior = semanas[semanas.length - 2];
  assert.strictEqual(anterior.lunes, api.sumarDias(actual.lunes, -7));
  assert.strictEqual(anterior.porParte['parte:p2'], 1);
  assert.strictEqual(anterior.total, 1);

  const atras = api.horasPorParteSemana(datos, { asignaturaId: 'arq', semanas: 2, atras: 1 });
  assert.strictEqual(atras[atras.length - 1].lunes, anterior.lunes);
  assert.strictEqual(atras[atras.length - 1].total, 1);
});

test('graficoHorasBarrasHtml pinta los rankings sin cifras rotas', () => {
  const { api } = montarApp(estadoFalso());
  const datos = datosConPartes(api);
  api.estado.datos = datos;

  const html = api.graficoHorasBarrasHtml(api.totalesHorasPorAsignatura(api.resumenHoras(datos)));
  assert.match(html, /class="grafico-horas-lista"/);
  assert.match(html, /Arquitectura/);
  assert.match(html, /Sistemas Oper\./);
  assert.match(html, /Sin asignatura/);
  assert.match(html, /5,5 h/);
  assert.doesNotMatch(html, /undefined/);
  assert.doesNotMatch(html, /NaN/);

  const vertical = api.graficoHorasBarrasHtml(api.totalesHorasPorAsignatura(api.resumenHoras(datos)), { vertical: true });
  assert.match(vertical, /class="grafico-horas-vertical"/);
  assert.doesNotMatch(vertical, /grafico-horas-lista/);
  assert.strictEqual((vertical.match(/grafico-horas-columna/g) || []).length, 3);
  assert.match(vertical, /height:100\.0%/, 'la asignatura con más horas llega arriba');
  assert.match(vertical, /Arquitectura/);
  assert.match(vertical, /5,5 h/);
  assert.doesNotMatch(vertical, /undefined/);
  assert.doesNotMatch(vertical, /NaN/);

  const partes = api.graficoHorasBarrasHtml(api.partesConHoras(datos, 'arq'));
  assert.strictEqual((partes.match(/grafico-horas-fila/g) || []).length, 3);
  assert.match(partes, /Matrices/);
  assert.match(partes, /Sin parte/);
  assert.match(partes, /2 h/);
  assert.doesNotMatch(partes, /NaN/);
  assert.match(api.graficoHorasBarrasHtml([]), /Todavía no hay horas/);
});

test('elegirParteHoras recuerda la asignatura y vuelve a una válida si la elección ya no sirve', () => {
  const { api } = montarApp(estadoFalso());
  const datos = datosConPartes(api);
  api.estado.datos = datos;

  assert.strictEqual(api.elegirParteHoras(null), 'arq');
  assert.strictEqual(api.estado.parteHorasAsignatura, 'arq');
  assert.strictEqual(api.elegirParteHoras('so'), 'so');
  assert.strictEqual(api.estado.parteHorasAsignatura, 'so');
  assert.strictEqual(api.elegirParteHoras('no-existe'), 'arq', 'vuelve a la primera válida');

  datos.config.asignaturas[1].activa = false;
  assert.strictEqual(api.elegirParteHoras('so'), 'arq', 'una asignatura apagada no se puede elegir');
  for (const a of datos.config.asignaturas) delete a.temas;
  assert.strictEqual(api.elegirParteHoras('arq'), null);
  assert.strictEqual(api.estado.parteHorasAsignatura, null);
});

test('Progreso pinta los dos rankings de horas, el selector por parte y la evolución apilada', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = datosConPartes(api);
  api.estado.datos = datos;
  api.estado.vista = 'progreso';
  api.estado.parteHorasAsignatura = 'no-existe';
  api.pintar();

  const html = document.querySelector('#vista-progreso').innerHTML;
  assert.strictEqual((html.match(/class="panel-progreso" data-panel-progreso=/g) || []).length, 5, 'todo junto');
  assert.match(html, /Horas por asignatura/);
  assert.match(html, /Horas por parte/);
  assert.match(html, /Evolución semanal por parte/);
  assert.strictEqual((html.match(/grafico-horas-lista/g) || []).length, 1, 'el ranking de partes sigue horizontal');
  assert.strictEqual((html.match(/grafico-horas-vertical/g) || []).length, 1, 'el de asignaturas va en columnas');

  assert.match(html, /data-parte-asig="arq"/);
  assert.match(html, /data-parte-asig="so"/);
  assert.match(html, /class="chip activo" data-parte-asig="arq"/);
  assert.match(html, /Solo tareas completadas con duración/);
  assert.match(html, /Las clases no tienen parte asignada/);
  assert.match(html, /class="grafico-trozo"/, 'la evolución semanal está apilada');
  assert.match(html, /<title>Matrices: 2 h<\/title>/);
  assert.match(html, /<title>Sin parte: 1,5 h<\/title>/);

  assert.doesNotMatch(html, /undefined/);
  assert.doesNotMatch(html, /NaN/);
  assert.doesNotMatch(html, /Clases asistidas/);
  assert.strictEqual(api.estado.parteHorasAsignatura, 'arq', 'un id inexistente vuelve al primero');
});

test('Ajustes lista los eventos escondidos y dice como devolverlos', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  datos.ignorados = { version: 1, permanentes: ['gim-1'], semanas: { '2026-09-28': ['clase-x'] } };
  datos.eventos = [
    { uid: 'clase-x', titulo: 'Laboratorio', etiqueta: 'Laboratorio', inicio: Date.UTC(2026, 8, 29, 9), fin: Date.UTC(2026, 8, 29, 11), color: '#7c9cff' },
  ];
  api.estado.datos = datos;
  api.estado.vista = 'ajustes';
  api.pintar();

  const html = document.querySelector('#vista-ajustes').innerHTML;
  assert.match(html, /Eventos escondidos/);
  // Las filas viven en su propia caja, no dentro de la vista entera.
  const lista = document.querySelector('#lista-ignorados').innerHTML;
  assert.match(lista, /Laboratorio/);
  assert.match(lista, /para siempre/);
  assert.match(lista, /semana del 2026-09-28/);
  assert.match(lista, /data-restaurar="gim-1"/, 'el que no esta en el feed tambien sale, por su uid');
  assert.strictEqual(document.querySelector('#n-ignorados').textContent, '2');
});

test('pintarIgnorados aguanta que no haya lista ninguna', () => {
  const { api, document } = montarApp(estadoFalso());
  api.estado.datos = estadoFalso();
  api.pintarIgnorados();
  assert.match(document.querySelector('#lista-ignorados').innerHTML, /No hay nada escondido/);
});

test('abrirModalClase se abre sin petar cuando el evento no tiene asistencia', () => {
  const { api, document } = montarApp(estadoFalso());
  api.estado.datos = estadoFalso();
  api.abrirModalClase({ uid: 'ev9', titulo: 'Teoría', etiqueta: 'Teoría', lugar: 'A1', inicio: Date.UTC(2026, 8, 28, 9), fin: Date.UTC(2026, 8, 28, 11), color: '#7c9cff', fuente: 'ual' });
  const html = document.querySelector('#modal-form').innerHTML;
  assert.match(html, /¿Has ido\?/);
  assert.match(html, /Para siempre/);
  assert.match(html, /Solo esta semana/);
  assert.doesNotMatch(html, /undefined/, 'nada de "undefined" en el modal');
});

test('abrirModalNotas pinta una parte por criterio y no borra las notas si no hay', () => {
  const { api, document } = montarApp(estadoFalso());
  const datos = estadoFalso();
  datos.notas = [
    {
      asignaturaId: 'arq', nombre: 'Arquitectura de Computadores', corto: 'Arquitectura', color: '#7c9cff',
      media: 6.48, aprobado: false, motivo: 'x', exigirTodas: true,
      criterios: [
        { id: 'c1', nombre: 'Teoria', peso: 60, media: 8, cuenta: 1, aprobadas: true, notas: [{ id: 'n1', nombre: 'Parcial', valor: 8 }] },
        { id: 'c2', nombre: 'Practicas', peso: 40, media: 4.2, cuenta: 1, aprobadas: false, notas: [{ id: 'n2', nombre: 'Entrega', valor: 4.2 }] },
      ],
    },
  ];
  api.estado.datos = datos;
  api.abrirModalNotas('arq');

  // El DOM del arnes es plano: #n-criterios no es hijo de verdad de #modal-form,
  // asi que hay que leer la caja donde se pintan las partes.
  const html = document.querySelector('#n-criterios').innerHTML;
  assert.match(html, /value="Teoria"/);
  assert.match(html, /value="Practicas"/);
  assert.match(html, /value="8"/);
  assert.match(html, /value="4.2"/);
  assert.match(document.querySelector('#modal-form').innerHTML, /checked/, 'exigir todas viene marcado por defecto');
  assert.match(document.querySelector('#modal-borrar').textContent, /Borrar las notas/);

  // Sin notas guardadas, el boton de borrar no debe estar.
  api.abrirModalNotas('so');
  assert.strictEqual(document.querySelector('#modal-borrar').hidden, true, 'sin notas no hay nada que borrar');
});

test('las estrellas de una clase ofrecen llevarlas a las de su mismo nombre', () => {
  const { api, document } = montarApp(estadoFalso());
  const datos = estadoFalso();
  const lunes = Date.UTC(2026, 8, 28, 9);
  datos.eventos = [
    { uid: 'a1', titulo: 'Teoría 2', etiqueta: 'Teoría 2', inicio: lunes, fin: lunes + 3600000, color: '#7c9cff', fuente: 'ual', asignaturaId: 'arq' },
    { uid: 'a2', titulo: 'Teoría 2', etiqueta: 'Teoría 2', inicio: lunes + 7 * 86400000, fin: lunes + 7 * 86400000 + 3600000, color: '#7c9cff', fuente: 'ual', asignaturaId: 'arq' },
    { uid: 'b1', titulo: 'Prácticas 1', etiqueta: 'Prácticas 1', inicio: lunes, fin: lunes + 3600000, color: '#ffb74d', fuente: 'ual', asignaturaId: 'arq' },
  ];
  datos.eventos.forEach((e) => { e.asistencia = { estado: null, prioridad: 3 }; });
  api.estado.datos = datos;

  api.abrirModalEstrellasClase(datos.eventos[0]);
  const html = document.querySelector('#modal-form').innerHTML;
  assert.match(html, /otras <strong>1<\/strong> clases/, 'otra Teoría 2 más');
  assert.doesNotMatch(html, /Prácticas/, 'las de otro nombre no se ofrecen');

  api.abrirModalEstrellasClase(datos.eventos[2]);
  assert.match(document.querySelector('#modal-form').innerHTML, /única clase con este nombre/);
});

test('idAleatorioJs no repite dos veces seguidas', () => {
  const { api } = montarApp(estadoFalso());
  const muchos = new Set(Array.from({ length: 200 }, () => api.idAleatorioJs()));
  assert.strictEqual(muchos.size, 200, 'deben ser 200 ids distintos');
});

/* ------------------------------- repaso semanal suelto: prioridad solo dentro */

test('un repaso semanal sin colocar no enseña estrellas ni en el chip ni en la lista', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  const hoy = api.hoyClave();
  datos.tareas.push(
    tarea({ titulo: 'Repaso semanal de Arquitectura', tipo: 'repaso', asignaturaId: 'arq', fecha: hoy, prioridad: 5, plantilla: true }),
  );
  api.estado.datos = datos;
  api.estado.vista = 'calendario';
  api.estado.modoCalendario = 'semana';
  api.estado.semana = hoy;
  api.pintar();

  const html = document.querySelector('#vista-calendario').innerHTML;
  assert.match(html, /Repaso semanal de Arquitectura/, 'el chip del repaso está en la semana');
  assert.doesNotMatch(html, /estrellas p5/, `sin estrellas desde fuera (p5), pero: ${html.slice(0, 300)}`);

  // En la lista de tareas tampoco.
  api.estado.vista = 'tareas';
  api.estado.filtros = { ...api.estado.filtros, texto: '' };
  api.pintar();
  const lista = document.querySelector('#vista-tareas').innerHTML;
  assert.match(lista, /data-abrir-tareas="arq"/, 'la asignatura está en las tarjetas');
  assert.doesNotMatch(lista, /estrellas p5/, 'la tarjeta no enseña estrellas del repaso suelto');

  api.abrirTareasAsignatura('arq');
  const modal = document.querySelector('#modal-form').innerHTML;
  assert.match(modal, /Repaso semanal de Arquitectura/, 'el repaso está dentro de su asignatura');
  assert.doesNotMatch(modal, /estrellas p5/, 'la fila del repaso suelto no enseña estrellas');
});

test('un repaso semanal colocado no enseña estrellas y se puede volver a arrastrar', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  const hoy = api.hoyClave();
  datos.tareas.push(
    tarea({
      titulo: 'Repaso semanal de Arquitectura', tipo: 'repaso', asignaturaId: 'arq',
      fecha: hoy, hora: '17:00', duracionMin: 60, prioridad: 4, plantilla: true,
    }),
  );
  api.estado.datos = datos;
  api.estado.vista = 'calendario';
  api.estado.modoCalendario = 'semana';
  api.estado.semana = hoy;
  api.pintar();

  const html = document.querySelector('#vista-calendario').innerHTML;
  assert.match(html, /bloque-tarea/, 'se pinta como bloque (colocado)');
  assert.doesNotMatch(html, /estrellas/, 'el bloque colocado ya no enseña estrellas');
  assert.match(html, /bloque-tarea[^>]*draggable="true"/, 'el bloque colocado es arrastrable a otra franja');

  // En la lista de tareas tampoco.
  api.estado.vista = 'tareas';
  api.estado.filtros = { ...api.estado.filtros, texto: '' };
  api.pintar();
  assert.doesNotMatch(document.querySelector('#vista-tareas').innerHTML, /estrellas/, 'la fila de un repaso colocado ya no enseña estrellas');
});

/* ----------------------------------------------- panel de asignaturas */

function datosConPanel() {
  const datos = estadoFalso();
  const ids = ['fi', 'so', 'si', 'isw', 'arq', 'eda1'];
  datos.config.asignaturas = ids.map((id) => ({
    id,
    nombre: `Nombre de ${id}`,
    corto: id.toUpperCase(),
    color: '#7c9cff',
    activa: true,
  }));
  datos.config.horasAsignaturas = ids;
  datos.tareas = [
    tarea({ id: 'panel-1', titulo: 'Tarea del panel', asignaturaId: 'so', enPanel: true, duracionMin: 90 }),
  ];
  return datos;
}

test('el panel de asignaturas está oculto hasta que se pulsa el botón', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  api.estado.datos = datosConPanel();
  api.estado.panel.visible = false;
  api.pintar();
  assert.strictEqual(document.querySelector('#vista-calendario').children.length, 0, 'sin panel por defecto');
  assert.match(document.querySelector('#vista-calendario').innerHTML, /id="panel-toggle"/);

  api.estado.panel.visible = true;
  api.pintar();
  const panel = document.querySelector('#vista-calendario').children.at(-1).innerHTML;
  assert.match(panel, /id="panel-asignaturas"|bandeja-rejilla/, 'el panel se pinta debajo del calendario');
  assert.strictEqual((panel.match(/data-asignatura=/g) || []).length, 6, 'seis columnas en una sola fila');
  assert.doesNotMatch(panel, /Fila [12]/, 'no hay rótulos de fila');
  assert.match(panel, /Tarea del panel/, 'la tarea del panel aparece en su sitio');
  assert.match(panel, /data-tarea="panel-1"[^>]*draggable="true"/, 'y se puede arrastrar');
  assert.strictEqual(document.querySelector('.panel-pend').textContent, '1');
});

test('el panel ordena las tareas de menos a más tiempo', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  api.estado.datos = datosConPanel();
  api.estado.datos.tareas.push(
    tarea({ id: 'larga', titulo: 'Tarea de 120', asignaturaId: 'so', enPanel: true, panelFila: 2, duracionMin: 120 }),
    tarea({ id: 'corta', titulo: 'Tarea de 30', asignaturaId: 'so', enPanel: true, panelFila: 1, duracionMin: 30 }),
    tarea({ id: 'media', titulo: 'Tarea de 60', asignaturaId: 'so', enPanel: true, panelFila: 2, duracionMin: 60 }),
  );
  api.estado.panel.visible = true;
  api.pintar();
  const panel = document.querySelector('#vista-calendario').children.at(-1).innerHTML;
  const pos = (titulo) => panel.indexOf(titulo);
  assert.ok(pos('Tarea de 30') < pos('Tarea de 60'), '30 min antes que 60 min');
  assert.ok(pos('Tarea de 60') < pos('Tarea del panel'), '60 min antes que 90 min');
  assert.ok(pos('Tarea del panel') < pos('Tarea de 120'), '90 min antes que 120 min');
  assert.match(panel, /Tarea de 120/, 'las tareas con panelFila 2 también se muestran');
});

test('el panel usa las seis asignaturas elegidas y añade otra si hay tareas del panel', async () => {
  const { api } = montarApp(estadoFalso());
  await tick();
  api.estado.datos = datosConPanel();
  api.estado.datos.config.asignaturas.push({
    id: 'pss',
    nombre: 'Prácticas de Sistemas',
    corto: 'PSS',
    color: '#22c55e',
    activa: true,
  });
  api.estado.datos.tareas.push(
    tarea({ id: 'panel-2', titulo: 'Otra del panel', asignaturaId: 'arq', enPanel: true, panelFila: 2, duracionMin: 120 }),
    tarea({ id: 'panel-3', titulo: 'De otra asignatura', asignaturaId: 'pss', enPanel: true, duracionMin: 45 }),
    tarea({ id: 'panel-4', titulo: 'Sin asignatura', asignaturaId: null, enPanel: true, duracionMin: 30 }),
    tarea({ id: 'cal-1', titulo: 'Ya colocada', asignaturaId: 'so', fecha: api.hoyClave(), hora: '12:30' }),
  );

  assert.deepStrictEqual([...api.columnasPanel().map((a) => a.id)], ['fi', 'so', 'si', 'isw', 'arq', 'eda1', 'pss', '']);
  assert.deepStrictEqual([...api.tareasDelPanel().map((t) => t.id)], ['panel-1', 'panel-2', 'panel-3', 'panel-4']);
});

/* ------------------------------------------------------- añadir y series */

test('la cabecera de Tareas, Hoy y Calendario lleva el boton + Añadir', () => {
  const { api, document } = montarApp(estadoFalso());
  api.estado.datos = estadoFalso();

  for (const vista of ['tareas', 'hoy', 'calendario']) {
    api.estado.vista = vista;
    api.pintarCabecera();
    const html = document.querySelector('#cabecera-acciones').innerHTML;
    assert.match(html, /\+ Añadir/, `${vista} debe tener el boton + Añadir`);
    assert.match(html, /btn-anadir-menu/, `${vista} debe tener el desplegable`);
    // Sin eventos, el CTA de sembrar sigue ahí junto al boton nuevo.
    assert.match(html, /id="sembrar"/, `${vista} sin eventos debe seguir ofreciendo sembrar`);
  }

  // Con la semilla ya hecha (usados > 0) y eventos cargados, el CTA de
  // sembrar se retira, pero + Añadir se queda.
  const conEventos = estadoFalso();
  conEventos.eventos = [{ uid: 'e1', tipo: 'clase', inicio: Date.now(), fin: Date.now() + 3600000 }];
  conEventos.fuentes = { ...conEventos.fuentes, ual: { ok: true, usados: 12, error: null } };
  api.estado.datos = conEventos;
  api.estado.vista = 'calendario';
  api.pintarCabecera();
  const html = document.querySelector('#cabecera-acciones').innerHTML;
  assert.match(html, /\+ Añadir/);
  assert.doesNotMatch(html, /id="sembrar"/, 'con la semilla hecha ya no sale el CTA de sembrar');

  // El resto de vistas no lo lleva.
  api.estado.datos = estadoFalso();
  for (const vista of ['progreso', 'ajustes']) {
    api.estado.vista = vista;
    api.pintarCabecera();
    assert.strictEqual(document.querySelector('#cabecera-acciones').innerHTML, '', `${vista} no lleva + Añadir`);
  }
});

test('el modal de tarea nueva ofrece el alcance y el de serie permite quitar las siguientes', () => {
  const { api, document } = montarApp(estadoFalso());
  api.estado.datos = estadoFalso();
  // El DOM falso no parsea el innerHTML del modal, asi que el selector de
  // asignatura (al que abrirModalTarea le pide su label) se le sirve hecho.
  document.querySelector('#m-caja-asig').querySelector = () => elemento('label');

  // Tarea nueva: selector de repeticion, sin boton de quitar siguientes.
  api.abrirModalTarea(null);
  const nueva = document.querySelector('#modal-form').innerHTML;
  assert.match(nueva, /name="alcance"/, 'tarea nueva tiene el selector de repeticion');
  assert.match(nueva, /value="todas"/, 'la opcion "todas las proximas" esta ahi');
  assert.doesNotMatch(nueva, /m-quitar-siguientes/, 'una tarea nueva no ofrece quitar siguientes');

  // Tarea suelta al editar: sin alcance (no se puede convertir en serie) ni boton.
  api.abrirModalTarea(tarea({ fecha: '2026-10-05' }));
  const suelta = document.querySelector('#modal-form').innerHTML;
  assert.doesNotMatch(suelta, /name="alcance"/, 'al editar no se cambia el alcance');
  assert.doesNotMatch(suelta, /m-quitar-siguientes/, 'una tarea sin serie no tiene boton de serie');

  // Tarea de serie al editar: aparece el boton de quitar las siguientes.
  api.abrirModalTarea(tarea({ fecha: '2026-10-05', serieId: 'serie-1' }));
  const serie = document.querySelector('#modal-form').innerHTML;
  assert.match(serie, /m-quitar-siguientes/, 'la tarea de serie si ofrece quitar las siguientes');
  assert.doesNotMatch(serie, /name="alcance"/, 'el alcance no se edita despues de crearla');
});

test('el modal de una tarea existente permite marcarla hecha o pendiente', () => {
  const { api, document } = montarApp(estadoFalso());
  api.estado.datos = estadoFalso();
  document.querySelector('#m-caja-asig').querySelector = () => elemento('label');

  api.abrirModalTarea(tarea({ hecha: false }));
  const pendiente = document.querySelector('#modal-form').innerHTML;
  assert.match(pendiente, /name="hecha"/, 'el estado se puede cambiar al editar');
  assert.doesNotMatch(pendiente, /id="m-hecha"[^>]*checked/, 'una tarea pendiente sale sin marcar');

  api.abrirModalTarea(tarea({ hecha: true }));
  const hecha = document.querySelector('#modal-form').innerHTML;
  assert.match(hecha, /id="m-hecha" name="hecha" value="1" checked/, 'una tarea hecha sale marcada');
});

/* ------------------------------------------- mover tareas del domingo al lunes */

const SEMANA = '2026-10-05'; // lunes
const DOMINGO = '2026-10-11';
const LUNES_SIG = '2026-10-12';

function semanaCon(tareas) {
  const { api, document } = montarApp(estadoFalso());
  api.estado.datos = { ...estadoFalso(), tareas };
  api.estado.semana = SEMANA;
  api.pintarSemanal('');
  return document.querySelector('#vista-calendario').innerHTML;
}

test('los bloques del domingo llevan la flecha de pasar al lunes y siguen siendo arrastrables', () => {
  const domingo = tarea({ id: 'dm', titulo: 'Tarea del domingo', fecha: DOMINGO, hora: '10:00', duracionMin: 60, tipo: 'repaso' });
  const html = semanaCon([domingo]);
  // El bloque deja de ser un boton para poder meter la flecha dentro: div con role.
  assert.match(html, /<div class="bloque bloque-tarea[^"]*" [^>]*data-tarea="dm"[^>]*role="button"/, 'el bloque es un div accesible');
  assert.match(html, /data-mover-mas-tarea="dm"/);
  assert.match(html, /Pasar al d[íi]a siguiente/, 'con su titulo explicativo');
});

test('los chips sin hora del domingo llevan su flecha hermana', () => {
  const suelta = tarea({ id: 'sd', titulo: 'Repaso suelto', fecha: DOMINGO, tipo: 'repaso' });
  const html = semanaCon([suelta]);
  assert.match(html, /class="chip-dia[^"]*" data-tarea="sd"/, 'el chip sigue ahi');
  assert.match(html, /class="b-mas-chip" data-mover-mas="sd"/, 'y la flecha va al lado');
});

test('la flecha de pasar al siguiente esta en todos los dias; las hechas no la llevan', () => {
  const miercoles = tarea({ id: 'mx', titulo: 'Mitad de semana', fecha: '2026-10-07', hora: '11:00', tipo: 'repaso' });
  const hecha = tarea({ id: 'hd', titulo: 'Hecha', fecha: DOMINGO, hora: '09:00', hecha: true, tipo: 'repaso' });
  const html = semanaCon([miercoles, hecha]);
  assert.match(html, /Pasar al lunes siguiente|Pasar al d[íi]a siguiente/);
  assert.doesNotMatch(html, /data-mover-mas="hd"/, 'una tarea hecha no se ofrece');
});

test('la cabecera del domingo ofrece pasar el dia entero al lunes', () => {
  const domingo = tarea({ id: 'dm', titulo: 'Tarea del domingo', fecha: DOMINGO, hora: '10:00', tipo: 'repaso' });
  const lunes = tarea({ id: 'lu', titulo: 'Del lunes', fecha: SEMANA, hora: '10:00', tipo: 'repaso' });
  const html = semanaCon([domingo, lunes]);
  assert.match(html, /class="btn-lunes" data-al-lunes="2026-10-11"/, 'solo el domingo tiene "→ Lunes"');
  assert.strictEqual((html.match(/data-al-lunes=/g) || []).length, 1, 'ningun otro dia de la semana lo tiene');
  assert.match(html, /data-descanso="2026-10-11"/, 'el dia de descanso sigue ahi');
});

test('el detalle del domingo permite mover cada fila y el dia entero; en otros dias solo las filas', () => {
  const { api, document } = montarApp(estadoFalso());
  api.estado.datos = {
    ...estadoFalso(),
    tareas: [
      tarea({ id: 'dm', titulo: 'Del domingo', fecha: DOMINGO, hora: '10:00', tipo: 'repaso' }),
      tarea({ id: 'lun', titulo: 'Del lunes', fecha: LUNES_SIG, hora: '10:00', tipo: 'repaso' }),
    ],
  };

  api.pintarDetalleDia(DOMINGO);
  const domingo = document.querySelector('#detalle-dia').innerHTML;
  assert.match(domingo, /data-al-lunes-dia/, 'el domingo ofrece mover el dia entero');
  assert.match(domingo, /data-mover-dia="dm"/, 'y del detalle, la fila de su tarea');

  api.pintarDetalleDia(LUNES_SIG);
  const lunes = document.querySelector('#detalle-dia').innerHTML;
  assert.doesNotMatch(lunes, /data-al-lunes-dia/, 'un lunes no ofrece moverse a si mismo');
  assert.match(lunes, /data-mover-dia="lun"/, 'pero sus filas si ofrecen pasar al dia siguiente');

  // La vista de tareas sigue sin botones de lunes: solo el calendario.
  const tareasVista = api.filaTarea(tarea({ id: 'v', titulo: 'Normal', fecha: DOMINGO }));
  assert.doesNotMatch(tareasVista, /data-mover-dia/, 'la lista de tareas no los lleva');
});

test('pendientesBloc cuenta solo los pendientes', () => {
  const { api } = montarApp(estadoFalso());
  api.estado.datos = {
    ...estadoFalso(),
    miniObjetivos: [
      { id: 'm1', titulo: 'Comprar leche', hecha: false, fecha: null },
      { id: 'm2', titulo: 'Estudiar', hecha: true, fecha: null },
    ],
  };
  assert.strictEqual(api.pendientesBloc(), 1);
});

test('htmlBloc pinta los ítems con su estado y fecha', () => {
  const { api } = montarApp(estadoFalso());
  api.estado.datos = {
    ...estadoFalso(),
    miniObjetivos: [
      { id: 'm1', titulo: 'Comprar leche', hecha: false, fecha: null },
      { id: 'm2', titulo: 'Estudiar', hecha: true, fecha: '2026-12-01' },
    ],
  };
  const html = api.htmlBloc();
  assert.match(html, /checked/, 'muestra la casilla como marcada para el hecho');
  assert.match(html, /Comprar leche/, 'muestra el titulo sin escapar');
  assert.match(html, /input type="date"/, 'muestra input fecha para items sin fecha');
  assert.match(html, /2026-12-01/, 'muestra la fecha guardada en input');
  assert.match(html, /data-bloc-marcar="m1"/, 'data-bloc-marcar en la checkbox');
  assert.match(html, /data-bloc-borrar="m2"/, 'data-bloc-borrar en el boton de borrar');
  assert.match(html, /data-bloc-editar="m1"/, 'data-bloc-editar en el boton de editar');
});

test('toggleBloc muestra y oculta el bloc panel', () => {
  const { api, document } = montarApp(estadoFalso());
  api.estado.datos = { ...estadoFalso(), miniObjetivos: [{ id: 'm1', titulo: 'Comprar leche', hecha: false, fecha: null }] };
  api.renderBloc();
  assert.strictEqual(document.querySelector('#bloc-panel').hidden, true);
  api.toggleBloc();
  assert.strictEqual(document.querySelector('#bloc-panel').hidden, false);
  api.toggleBloc();
  assert.strictEqual(document.querySelector('#bloc-panel').hidden, true);
});

test('flotarBloc convierte el bloc a icono flotante', () => {
  const { api, document } = montarApp(estadoFalso());
  api.estado.datos = { ...estadoFalso(), miniObjetivos: [{ id: 'm1', titulo: 'Comprar leche', hecha: false, fecha: null }] };
  api.flotarBloc();
  const panel = document.querySelector('#bloc-panel');
  const icono = document.querySelector('#bloc-icono');
  assert.strictEqual(panel.hidden, true, 'el panel queda oculto al flotar');
  assert.strictEqual(icono.hidden, false, 'el icono queda visible al flotar');
  assert.strictEqual(icono.textContent, '1', 'el icono muestra el contador');
  api.anclarBloc();
  assert.strictEqual(panel.hidden, false, 'al anclar el panel vuelve a ser visible');
  assert.strictEqual(icono.hidden, true, 'el icono queda oculto al anclar');
  assert.strictEqual(panel.classList.contains('flotante'), false, 'no hay clase flotante al anclar');
});

test('pintarBloc no rompe cuando no hay miniObjetivos', () => {
  const { api } = montarApp(estadoFalso());
  api.estado.datos = estadoFalso();
  assert.doesNotThrow(() => api.pintarBloc());
});

test('en solo lectura carga los datos incrustados y no pide nada por red', () => {
  const datos = estadoFalso();
  datos.tareas = [tarea({ titulo: 'Pendiente', fecha: '2026-10-10' })];
  const { api, ctx } = montarApp(estadoFalso(), { soloLectura: true, datosIniciales: datos });
  assert.strictEqual(api.SOLO_LECTURA, true);
  assert.strictEqual(ctx.__MODO_SOLO_LECTURA__, true);
  assert.ok(api.estado.datos, 'carga los datos de la instantanea sin esperar a la red');
  assert.strictEqual(api.estado.datos.tareas.length, 1);
});

test('en solo lectura la API rechaza cualquier escritura', async () => {
  const datos = estadoFalso();
  const { api } = montarApp(datos, { soloLectura: true, datosIniciales: datos });
  await assert.rejects(() => api.api('/api/tareas', { method: 'POST', cuerpo: {} }), /solo lectura/);
  await assert.rejects(() => api.mutar('/api/config', 'PUT', { metaHorasSemana: 60 }), /solo lectura/);
  assert.doesNotThrow(() => api.abrirModalHoras(), 'abrir un modal no revienta: simplemente no hace nada');
});

test('en solo lectura se ocultan los botones de edicion y la cabecera no ofrece crear', async () => {
  const datos = estadoFalso();
  const { api, document } = montarApp(estadoFalso(), { soloLectura: true, datosIniciales: datos });
  api.estado.datos = datos;
  api.pintar();
  assert.strictEqual(document.querySelector('#btn-refrescar').hidden, true);
  const cabecera = document.querySelector('#cabecera-acciones').innerHTML;
  assert.doesNotMatch(cabecera, /btn-anadir/);
  assert.doesNotMatch(cabecera, /Añadir/);
  assert.match(cabecera, /Solo lectura/);
  assert.ok(document.body.classList.contains('solo-lectura'));
});

test('las tareas se agrupan por asignatura y, dentro, por subtema', () => {
  const datos = estadoFalso();
  datos.config.asignaturas[0].temas = [
    {
      id: 't1',
      nombre: 'Tema 1',
      partes: [
        { id: 'p2', nombre: 'Determinantes', hecha: false, orden: 2 },
        { id: 'p1', nombre: 'Matrices', hecha: false, orden: 1 },
        { id: 'p3', nombre: 'Vectores', hecha: true, orden: 3 },
      ],
    },
  ];
  datos.tareas = [
    tarea({ titulo: 'Estudiar matrices', asignaturaId: 'arq', parteId: 'p1' }),
    tarea({ titulo: 'Ejercicios de determinantes', asignaturaId: 'arq', parteId: 'p2' }),
    tarea({ titulo: 'Algo suelto de arq', asignaturaId: 'arq' }),
    tarea({ titulo: 'Recado personal' }),
  ];
  const { api, document } = montarApp(datos, { datosIniciales: datos });
  api.estado.datos = datos;

  const grupos = api.gruposDeTareas(datos.tareas);
  assert.strictEqual(grupos.map((g) => g.id).join(','), 'arq,__sin__');
  assert.strictEqual(
    grupos[0].listaSubtemas.map((s) => s.titulo).join('|'),
    'Tema 1 · Matrices|Tema 1 · Determinantes|Sin subtema',
  );
  assert.strictEqual(api.partesDeAsignatura('arq')[0].nombre, 'Matrices');

  api.pintarTareas();
  const html = document.querySelector('#vista-tareas').innerHTML;
  assert.match(html, /Sin asignatura/);
  assert.match(html, /data-abrir-tareas="arq"/);
  assert.match(html, /data-abrir-tareas="__sin__"/);
  assert.doesNotMatch(html, /Matrices/, 'los subtemas no se ven fuera de la tarjeta');

  api.abrirTareasAsignatura('arq');
  const modal = document.querySelector('#modal-form').innerHTML;
  assert.match(modal, /data-abrir-parte="p1"/);
  assert.match(modal, /data-abrir-parte="p2"/);
  assert.match(modal, /data-abrir-parte="p3"/);
  assert.match(modal, /data-abrir-parte="__sin__"/);
  assert.match(modal, /Sin tareas/, 'el subapartado vacío sigue en la lista');
  assert.doesNotMatch(modal, /Estudiar matrices/, 'las tareas no se ven en el modal de la asignatura');
  assert.ok(modal.indexOf('data-abrir-parte="p1"') < modal.indexOf('data-abrir-parte="p2"'));
  assert.ok(modal.indexOf('data-abrir-parte="p2"') < modal.indexOf('data-abrir-parte="p3"'));

  api.abrirTareasParte('arq', 'p1');
  const detalle = document.querySelector('#modal-form').innerHTML;
  assert.match(detalle, /Estudiar matrices/);
  assert.doesNotMatch(detalle, /Ejercicios de determinantes/);
  assert.match(detalle, /data-volver-asignatura="arq"/);

  api.abrirTareasParte('arq', 'p3');
  assert.match(document.querySelector('#modal-form').innerHTML, /Este subapartado no tiene tareas/);
});

test('la cola de prioridad vive en el bloc del calendario y no en Objetivos', () => {
  const datos = estadoFalso();
  datos.config.asignaturas[0].temas = [
    {
      id: 't1',
      nombre: '',
      partes: [
        { id: 'p2', nombre: 'Tema 2', hecha: false, orden: 2 },
        { id: 'p1', nombre: 'Tema 1', hecha: false, orden: 1 },
        { id: 'p3', nombre: 'Tema 3', hecha: true, orden: 3 },
      ],
    },
  ];
  datos.tareas = [
    tarea({ titulo: 'Tarea de matrices', asignaturaId: 'arq', parteId: 'p1' }),
  ];
  const { api, document } = montarApp(datos, { datosIniciales: datos });
  api.estado.datos = datos;

  api.renderBloc();
  const bloc = document.querySelector('#bloc-panel').innerHTML;
  assert.match(bloc, /Cola de prioridad/);
  assert.match(bloc, /data-parte="p1"/);
  assert.match(bloc, /data-parte="p2"/);
  assert.match(bloc, /data-parte="p3"/);
  assert.match(bloc, /data-parte-principio="p1" title="Mover al principio"/);
  assert.match(bloc, /data-parte-final="p1" title="Mover al final"/);
  assert.match(bloc, /1 tarea/);
  assert.match(bloc, /Sin tareas/);
  assert.doesNotMatch(bloc, /Tarea de matrices/, 'la cola de prioridad no enseña tareas');
  assert.ok(bloc.indexOf('data-parte="p1"') < bloc.indexOf('data-parte="p2"'));
  assert.ok(bloc.indexOf('data-parte="p2"') < bloc.indexOf('data-parte="p3"'));

  api.pintarObjetivos();
  const metas = document.querySelector('#metas-estudio').innerHTML;
  assert.doesNotMatch(metas, /Lista de prioridades|data-parte=/, 'la cola ya no se repite en Metas');
});

/* ----------------------------------------------- radar y temporizador */

test('diasHasta cuenta dias enteros y textoCuentaAtras los traduce', () => {
  const { api } = montarApp(estadoFalso());
  assert.strictEqual(api.diasHasta('2026-10-01', '2026-10-01'), 0);
  assert.strictEqual(api.diasHasta('2026-10-11', '2026-10-01'), 10);
  assert.strictEqual(api.diasHasta('2026-09-30', '2026-10-01'), -1);
  assert.strictEqual(api.diasHasta('', '2026-10-01'), null);
  assert.strictEqual(api.diasHasta('2026-10-01', ''), null);
  assert.strictEqual(api.textoCuentaAtras(0), '¡Hoy!');
  assert.strictEqual(api.textoCuentaAtras(1), 'Mañana');
  assert.match(api.textoCuentaAtras(4), /4 días/);
});

test('radarExamenes solo trae examenes y entregas pendientes y ordena por urgencia', () => {
  const { api } = montarApp(estadoFalso());
  const hoy = '2026-10-01';
  const tareas = [
    tarea({ titulo: 'Examen pronto', tipo: 'examen', fecha: '2026-10-03' }),
    tarea({ titulo: 'Entrega lejana', tipo: 'entrega', fecha: '2026-10-20' }),
    tarea({ titulo: 'Examen pasado', tipo: 'examen', fecha: '2026-09-20' }),
    tarea({ titulo: 'Examen hecho', tipo: 'examen', fecha: '2026-10-02', hecha: true }),
    tarea({ titulo: 'Lectura', tipo: 'lectura', fecha: '2026-10-02' }),
    tarea({ titulo: 'Sin fecha', tipo: 'examen', fecha: null }),
  ];
  const radar = api.radarExamenes(tareas, hoy);
  assert.deepStrictEqual(radar.map((t) => t.titulo), ['Examen pronto', 'Entrega lejana']);
  assert.strictEqual(radar[0].dias, 2);
  assert.strictEqual(api.radarExamenes(tareas, hoy, 1).length, 1);
});

test('el radar enseña cuatro y esconde el resto tras un boton', async () => {
  const { api, document } = montarApp(estadoFalso());
  await tick();
  const datos = estadoFalso();
  const hoy = api.hoyClave();
  datos.tareas = Array.from({ length: 6 }, (_, i) =>
    tarea({ titulo: `Examen ${i + 1}`, tipo: 'examen', fecha: api.sumarDias(hoy, i + 1) }),
  );
  api.estado.datos = datos;
  api.estado.vista = 'hoy';
  api.pintar();

  const html = document.querySelector('#vista-hoy').innerHTML;
  assert.strictEqual((html.match(/data-radar="/g) || []).length, 6, 'los seis estan en el DOM');
  assert.match(html, /id="radar-resto" hidden/, 'el resto empieza escondido');
  assert.match(html, /data-radar-mas data-resto="2"/);
  assert.match(html, /Ver 2 más/);
});

test('semanaCalendarioVisible devuelve solo la semana que se esta viendo', () => {
  const { api } = montarApp(estadoFalso());
  api.estado.vista = 'calendario';
  api.estado.modoCalendario = 'semana';
  api.estado.semana = '2026-10-05';
  assert.strictEqual(api.semanaCalendarioVisible(), '2026-10-05');

  api.estado.modoCalendario = 'mes';
  assert.strictEqual(api.semanaCalendarioVisible(), null);

  api.estado.modoCalendario = 'semana';
  api.estado.vista = 'hoy';
  assert.strictEqual(api.semanaCalendarioVisible(), null);
});

test('formatearCronometro no se inventa segundos ni minutos', () => {
  const { api } = montarApp(estadoFalso());
  assert.strictEqual(api.formatearCronometro(25 * 60), '25:00');
  assert.strictEqual(api.formatearCronometro(61), '01:01');
  assert.strictEqual(api.formatearCronometro(0), '00:00');
  assert.strictEqual(api.formatearCronometro(-5), '00:00');
});

test('comandosDisponibles encuentra tareas y asignaturas, y filtra tildes', () => {
  const { api } = montarApp(estadoFalso());
  const datos = estadoFalso();
  datos.tareas = [tarea({ titulo: 'Examen de Física', asignaturaId: 'arq', fecha: api.hoyClave() })];
  api.estado.datos = datos;
  const comandos = api.comandosDisponibles();
  assert.ok(comandos.some((c) => c.etiqueta === 'Examen de Física'));
  assert.ok(comandos.some((c) => c.etiqueta === 'Arquitectura de Computadores'));
  assert.strictEqual(api.normalizarTexto('Física'), 'fisica');
});
