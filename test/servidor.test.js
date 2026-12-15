'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { crearServidor, enmascararUrl } = require('../server/app');
const feeds = require('../server/feeds');

const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures', 'ual-real.ics'), 'utf8');

/** Sirve el ICS real por HTTP local: así se prueba la descarga de verdad sin
 *  depender de la red de la UAL. */
function servirFixture() {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      if (req.url.startsWith('/horario')) {
        res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8' });
        res.end(FIXTURE);
        return;
      }
      if (req.url.startsWith('/roto')) {
        res.writeHead(500).end('nope');
        return;
      }
      res.writeHead(404).end();
    });
    s.listen(0, '127.0.0.1', () => resolve({ servidor: s, url: `http://127.0.0.1:${s.address().port}` }));
  });
}

/** Monta una app completa con su propia carpeta data\ y public\. */

const ASIGNATURAS_FIXTURE = [
  { id: 'arq', nombre: 'Arquitectura de Computadores', corto: 'Arquitectura', semestre: 1, color: '#7c9cff', activa: true },
  { id: 'isw', nombre: 'Ingeniería del Software', corto: 'Ing. Software', semestre: 1, color: '#b388ff', activa: true },
  { id: 'si', nombre: 'Sistemas Inteligentes', corto: 'Sist. Inteligentes', semestre: 1, color: '#ff8fb1', activa: true },
  { id: 'eda1', nombre: 'Estructura de Datos y Algoritmos I', corto: 'EDA I', semestre: 1, color: '#4dd0e1', activa: true },
  { id: 'so', nombre: 'Sistemas Operativos', corto: 'Sistemas Oper.', semestre: 1, color: '#ffb74d', activa: true },
  { id: 'fi', nombre: 'Física para Informática', corto: 'Física', semestre: 1, color: '#ffd54f', activa: true },
  { id: 'pss', nombre: 'Programación de Servicios Software', corto: 'PSS', semestre: 2, color: '#a78bfa', activa: true },
  { id: 'pgp', nombre: 'Planificación y Gestión de Proyectos Informáticos', corto: 'PGPI', semestre: 2, color: '#f472b6', activa: true },
  { id: 'mp', nombre: 'Metodología de la Programación', corto: 'Met. Prog.', semestre: 2, color: '#34d399', activa: true },
  { id: 'est', nombre: 'Estadística', corto: 'Estadística', semestre: 2, color: '#2dd4bf', activa: true },
  { id: 'eda2', nombre: 'Estructura de Datos y Algoritmos II', corto: 'EDA II', semestre: 2, color: '#60a5fa', activa: true },
  { id: 'bd', nombre: 'Bases de Datos', corto: 'Bases de Datos', semestre: 2, color: '#fb923c', activa: true },
  { id: 'frd', nombre: 'Fundamentos de Redes de Computadores', corto: 'Redes', semestre: 2, color: '#a3e635', activa: true },
];
async function montar({ ualUrl, token, asignaturas } = {}) {
  const dirRaiz = fs.mkdtempSync(path.join(os.tmpdir(), 'unical-app-'));
  const dirCache = path.join(dirRaiz, 'data', 'cache');
  fs.mkdirSync(dirCache, { recursive: true });

  // Copia el public real para probar también el servido de ficheros.
  const dirPublic = path.join(dirRaiz, 'public');
  fs.cpSync(path.join(__dirname, '..', 'public'), dirPublic, { recursive: true });

  const asignaturasFinal = asignaturas !== undefined ? asignaturas : (ualUrl ? ASIGNATURAS_FIXTURE : undefined);
  if (ualUrl || token || asignaturasFinal) {
    const config = feeds.configPorDefecto();
    if (ualUrl) config.ualUrl = ualUrl;
    if (token) config.tokenAcceso = token;
    if (asignaturasFinal) config.asignaturas = asignaturasFinal;
    fs.writeFileSync(path.join(dirRaiz, 'data', 'config.json'), JSON.stringify(config, null, 2));
  }

  const app = crearServidor({ dirRaiz, dirCache, log: () => {} });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.address().port}`;

  const pedir = async (ruta, opciones = {}) => {
    const cabeceras = { ...(opciones.cuerpo ? { 'Content-Type': 'application/json' } : {}), ...(opciones.cabeceras || {}) };
    const respuesta = await fetch(base + ruta, {
      method: opciones.method || 'GET',
      headers: Object.keys(cabeceras).length ? cabeceras : undefined,
      body: opciones.cuerpo ? JSON.stringify(opciones.cuerpo) : undefined,
    });
    const texto = await respuesta.text();
    let datos = null;
    try {
      datos = JSON.parse(texto);
    } catch {
      datos = texto;
    }
    return { estado: respuesta.status, datos, cabeceras: respuesta.headers };
  };

  return { dirRaiz, dirCache, app, base, pedir, cerrar: () => new Promise((r) => app.close(r)) };
}

test('GET /api/salud responde y dice que todo va bien', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  const r = await m.pedir('/api/salud');
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.ok, true);
  assert.strictEqual(typeof r.datos.pid, 'number');
});

test('GET / devuelve la página de la app y sus estilos', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  const html = await m.pedir('/');
  assert.strictEqual(html.estado, 200);
  assert.match(html.cabeceras.get('content-type'), /text\/html/);
  assert.match(html.datos, /<title>/i);

  const css = await m.pedir('/styles.css');
  assert.strictEqual(css.estado, 200);
  assert.match(css.cabeceras.get('content-type'), /text\/css/);
});

test('no sirve ficheros de fuera de la carpeta public', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  const escapes = [
    '/..%2f..%2fserver%2fstore.js', // %2F: Node no lo decodifica solo
    '/%2e%2e%2f%2e%2e%2fserver%2fapp.js',
    '/....//server/store.js',
    '/../server/ical.js',
    '/%2e%2e/%2e%2e/data/config.json',
  ];
  for (const ruta of escapes) {
    const r = await fetch(m.base + ruta);
    const cuerpo = await r.text();
    assert.ok(r.status === 404 || r.status === 403, `${ruta} devolvio ${r.status}, esperaba 404 o 403`);
    assert.doesNotMatch(cuerpo, /className|module\.exports|googleIcalUrl/, `${ruta} ha filtrado contenido`);
  }
});

test('un %00 en la ruta se rechaza en vez de rarer una excepcion', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  const r = await fetch(`${m.base}/%00`);
  assert.ok(r.status === 400 || r.status === 404, `esperaba 400 o 404, llego ${r.status}`);
  // El servidor sigue vivo.
  assert.strictEqual((await m.pedir('/api/salud')).datos.ok, true);
});

test('un fallo al leer Google no enseña la URL privada en el error', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  // Una iCal que el servidor de pruebas rechaza: el error sale de la descarga.
  const secreta = `${fx.url}/ical/ESTOESELENLACESECRETO123/basic.ics`;
  await m.pedir('/api/config', { method: 'PUT', cuerpo: { googleIcalUrl: secreta } });
  const r = await m.pedir('/api/refrescar', { method: 'POST' });

  assert.strictEqual(r.estado, 200);
  const aviso = r.datos.fuentes.google.error;
  assert.ok(aviso, 'debe avisar de que Google fallo');
  assert.doesNotMatch(aviso, /ESTOESELENLACESECRETO123/, `el error filtra la URL privada: ${aviso}`);
  assert.doesNotMatch(aviso, /basic\.ics/, `el error filtra el nombre del archivo privado: ${aviso}`);

  const estado = await m.pedir('/api/estado');
  assert.doesNotMatch(estado.datos.fuentes.google.error, /ESTOESELENLACESECRETO123/);
});

test('el refresco descarga el feed y guarda la cache en disco', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: `${fx.url}/horario` });
  t.after(m.cerrar);

  const r = await m.pedir('/api/refrescar', { method: 'POST' });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.ok, true);
  assert.ok(r.datos.eventos > 400, `esperaba muchos eventos, llegó ${r.datos.eventos}`);
  assert.strictEqual(r.datos.fuentes.ual.ok, true);

  assert.ok(fs.existsSync(path.join(m.dirCache, 'eventos.json')));
  assert.ok(fs.existsSync(path.join(m.dirCache, 'ual.ics')));

  const estado = await m.pedir('/api/estado');
  assert.strictEqual(estado.datos.fuentes.ual.ok, true);
  const titulos = new Set(estado.datos.eventos.map((e) => e.titulo));
  assert.ok(estado.datos.eventos.length >= 400, `solo las 13 asignaturas activas (${estado.datos.eventos.length})`);
  assert.ok(titulos.has('Arquitectura de Computadores'));
  assert.ok(titulos.has('Fundamentos de Redes de Computadores'));
  assert.ok(!titulos.has('Cálculo'), 'Cálculo está desactivada, no debe aparecer');
  assert.ok(!titulos.has('Fundamentos de Electrónica'), 'Electrónica está desactivada, no debe aparecer');
  assert.ok(!titulos.has('San Isidro Labrador'), 'los actos no son asignaturas');
  // Todos los eventos vuelven con etiqueta y color: es lo que pinta la interfaz.
  for (const ev of estado.datos.eventos) {
    assert.ok(ev.asignaturaId, `evento sin asignatura: ${ev.titulo}`);
    assert.ok(ev.color && ev.color.startsWith('#'));
    assert.ok(ev.etiqueta);
  }
});

test('si el feed falla, la app sigue viva y avisa en la respuesta', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: `${fx.url}/roto` });
  t.after(m.cerrar);

  const r = await m.pedir('/api/refrescar', { method: 'POST' });
  assert.strictEqual(r.estado, 200, 'el refresco no debe devolver 500');
  assert.strictEqual(r.datos.fuentes.ual.ok, false);
  assert.match(r.datos.fuentes.ual.error, /caché/i);
  assert.strictEqual(r.datos.eventos, 0, 'no hay copia previa, así que 0 eventos');

  const salud = await m.pedir('/api/salud');
  assert.strictEqual(salud.datos.ok, true, 'el servidor sigue respondiendo');
});

test('el refresco conserva las clases pasadas que el feed ya no devuelve', async (t) => {
  // El feed de la UAL solo baja hacia delante: una clase de ayer desaparece de la
  // descarga, pero su asistencia ya está marcada por uid. Al refrescar no se puede
  // perder: va sumando al recuento de asistencia aunque la fuente no la repita.
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: `${fx.url}/horario` });
  t.after(m.cerrar);

  const uidAyer = 'PID_AYER_2026-09-28T09:00:00';
  const ayer = Date.now() - 86400000;
  const previo = {
    generado: new Date().toISOString(),
    ventana: null,
    fuentes: {},
    eventos: [
      {
        uid: uidAyer,
        titulo: 'Arquitectura de Computadores',
        inicio: ayer,
        fin: ayer + 3600000,
        fuente: 'ual',
        asignaturaId: 'arq',
        color: '#7c9cff',
        etiqueta: 'Arquitectura',
        tipo: 'clase',
      },
    ],
  };
  fs.writeFileSync(path.join(m.dirCache, 'eventos.json'), JSON.stringify(previo));

  const r = await m.pedir('/api/refrescar', { method: 'POST' });
  assert.strictEqual(r.estado, 200);

  const estado = await m.pedir('/api/estado');
  const uids = new Set(estado.datos.eventos.map((e) => e.uid));
  assert.ok(uids.has(uidAyer), 'la clase de ayer sigue en el cache tras refrescar');
  assert.ok(estado.datos.eventos.length >= 400, `y las del feed siguen entrando (${estado.datos.eventos.length})`);
});

test('un 500 transitorio se reintenta y la descarga acaba saliendo', async (t) => {
  // Un servidor que falla con 500 la primera vez y responde bien a la segunda.
  let fallos = 0;
  const servidor = http.createServer((req, res) => {
    if (req.url.startsWith('/flojo')) {
      if (fallos++ === 0) {
        res.writeHead(500).end('aun no');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8' });
      res.end(FIXTURE);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  t.after(() => servidor.close());
  const m = await montar({ ualUrl: `http://127.0.0.1:${servidor.address().port}/flojo` });
  t.after(m.cerrar);

  const r = await m.pedir('/api/refrescar', { method: 'POST' });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.fuentes.ual.ok, true, 'tras el reintento la fuente responde');
  assert.ok(r.datos.eventos > 0, 'se leyeron eventos del fixture');
});

test('ciclo completo de una tarea por la API: crear, editar, completar, borrar', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  const creado = await m.pedir('/api/tareas', {
    method: 'POST',
    cuerpo: { titulo: 'Hacer los ejercicios 4', tipo: 'ejercicios', asignaturaId: 'arq', fecha: '2026-10-14' },
  });
  assert.strictEqual(creado.estado, 201);
  assert.ok(creado.datos.id);
  assert.strictEqual(creado.datos.hecha, false);
  assert.strictEqual(creado.datos.plantilla, false);
  const id = creado.datos.id;

  const editada = await m.pedir(`/api/tareas/${id}`, { method: 'PATCH', cuerpo: { titulo: 'Ejercicios 4 y 5' } });
  assert.strictEqual(editada.estado, 200);
  assert.strictEqual(editada.datos.titulo, 'Ejercicios 4 y 5');

  const hecha = await m.pedir(`/api/tareas/${id}`, { method: 'PATCH', cuerpo: { hecha: true } });
  assert.strictEqual(hecha.datos.hecha, true);
  assert.ok(hecha.datos.completada);

  const estado = await m.pedir('/api/estado');
  assert.strictEqual(estado.datos.tareas.length, 1);
  assert.strictEqual(estado.datos.progreso.global.hechas, 1);
  assert.strictEqual(estado.datos.progreso.global.porcentaje, 100);

  const borrada = await m.pedir(`/api/tareas/${id}`, { method: 'DELETE' });
  assert.strictEqual(borrada.estado, 200);
  assert.deepStrictEqual(borrada.datos, { borradas: 1 });

  const vacio = await m.pedir('/api/estado');
  assert.strictEqual(vacio.datos.tareas.length, 0);
  assert.strictEqual(vacio.datos.progreso.global.porcentaje, 0);
});

test('el progreso cuenta desde la primera clase a la que fuiste', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: `${fx.url}/horario` });
  t.after(m.cerrar);

  const refresco = await m.pedir('/api/refrescar', { method: 'POST' });
  assert.strictEqual(refresco.estado, 200);

  const estado = await m.pedir('/api/estado');
  const clase = estado.datos.eventos
    .filter((e) => e.fuente !== 'gimnasio' && (e.tipo === 'clase' || e.tipo === 'laboratorio'))
    .sort((a, b) => a.inicio - b.inicio)[0];
  assert.ok(clase, 'el fixture trae clases');
  const dia = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(clase.inicio));

  await m.pedir('/api/tareas', {
    method: 'POST',
    cuerpo: { titulo: 'De la semana de bienvenida', tipo: 'lectura', asignaturaId: 'arq', fecha: sumarDias(dia, -7) },
  });
  const despues = await m.pedir('/api/tareas', {
    method: 'POST',
    cuerpo: { titulo: 'De la primera clase', tipo: 'lectura', asignaturaId: 'arq', fecha: dia },
  });
  await m.pedir(`/api/tareas/${despues.datos.id}`, { method: 'PATCH', cuerpo: { hecha: true } });

  const sinAsistencia = await m.pedir('/api/estado');
  assert.strictEqual(sinAsistencia.datos.progreso.global.total, 2);
  assert.strictEqual(sinAsistencia.datos.progreso.global.porcentaje, 50);

  const marcada = await m.pedir(`/api/asistencia/${encodeURIComponent(clase.uid)}`, {
    method: 'POST',
    cuerpo: { estado: 'si' },
  });
  assert.strictEqual(marcada.estado, 200);

  const conAsistencia = await m.pedir('/api/estado');
  assert.strictEqual(conAsistencia.datos.progreso.global.total, 1, 'la tarea de antes de ir a clase ya no cuenta');
  assert.strictEqual(conAsistencia.datos.progreso.global.porcentaje, 100);
  assert.ok(conAsistencia.datos.progreso.cuatrimestre, 'la API dice en qué cuatrimestre está');
});

test('dia de descanso pasa las tareas pendientes al panel de asignaturas', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  await m.pedir('/api/tareas', { method: 'POST', cuerpo: { titulo: 'Repaso del lunes', tipo: 'repaso', fecha: '2026-10-12', duracionMin: 60 } });
  // Una tarea ya hecha del mismo dia no debe moverse.
  const hecha = await m.pedir('/api/tareas', { method: 'POST', cuerpo: { titulo: 'Ya entregado', tipo: 'repaso', fecha: '2026-10-12', duracionMin: 30 } });
  await m.pedir(`/api/tareas/${hecha.datos.id}`, { method: 'PATCH', cuerpo: { hecha: true } });

  const r = await m.pedir('/api/dia-descanso', { method: 'POST', cuerpo: { fecha: '2026-10-12' } });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.movidas.length, 1);
  assert.strictEqual(r.datos.movidas[0].titulo, 'Repaso del lunes');
  assert.strictEqual(r.datos.sinColocar.length, 0);

  const estado = await m.pedir('/api/estado');
  const movida = estado.datos.tareas.find((x) => x.titulo === 'Repaso del lunes');
  assert.strictEqual(movida.enPanel, true);
  assert.strictEqual(movida.fecha, null);
  assert.strictEqual(movida.hora, null);
  assert.strictEqual(movida.hecha, false);
  const hechaGuardada = estado.datos.tareas.find((x) => x.titulo === 'Ya entregado');
  assert.strictEqual(hechaGuardada.enPanel, false, 'la tarea ya hecha se queda en su dia');
});

test('dia de descanso valida la fecha', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  const r = await m.pedir('/api/dia-descanso', { method: 'POST', cuerpo: { fecha: 'cualquiera' } });
  assert.strictEqual(r.estado, 400);
  assert.match(String(r.datos.error), /Dia no valido/);
});

test('POST /api/tareas/mover-dia pasa al dia siguiente una tarea concreta', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  const domingo = '2026-10-11';
  const lunes = '2026-10-12';
  const creada = await m.pedir(
    '/api/tareas',
    { method: 'POST', cuerpo: { titulo: 'Repaso del domingo', tipo: 'repaso', fecha: domingo, hora: '09:30', duracionMin: 60 } },
  );
  const r = await m.pedir('/api/tareas/mover-dia', { method: 'POST', cuerpo: { id: creada.datos.id } });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.movidas.length, 1);
  assert.strictEqual(r.datos.movidas[0].fecha, lunes);
  assert.strictEqual(r.datos.movidas[0].hora, '09:30', 'sin clases alrededor, se conserva la hora');
  assert.strictEqual(r.datos.sinColocar.length, 0);

  const estado = await m.pedir('/api/estado');
  const persistida = estado.datos.tareas.find((x) => x.id === creada.datos.id);
  assert.strictEqual(persistida.fecha, lunes);
  assert.strictEqual(persistida.hora, '09:30');
});

test('POST /api/tareas/mover-dia mueve un dia entero salvo hechas y examenes', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  const domingo = '2026-10-11';
  const lunes = '2026-10-12';
  await m.pedir('/api/tareas', { method: 'POST', cuerpo: { titulo: 'Sin hora', tipo: 'repaso', fecha: domingo } });
  const hecha = await m.pedir('/api/tareas', { method: 'POST', cuerpo: { titulo: 'Hecha', tipo: 'repaso', fecha: domingo } });
  await m.pedir(`/api/tareas/${hecha.datos.id}`, { method: 'PATCH', cuerpo: { hecha: true } });
  await m.pedir('/api/tareas', { method: 'POST', cuerpo: { titulo: 'Examen', tipo: 'examen', fecha: domingo } });

  const r = await m.pedir('/api/tareas/mover-dia', { method: 'POST', cuerpo: { fecha: domingo } });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.movidas.length, 1);
  assert.strictEqual(r.datos.movidas[0].titulo, 'Sin hora');
  assert.strictEqual(r.datos.movidas[0].fecha, lunes);
  assert.strictEqual(r.datos.movidas[0].hora, null, 'una tarea de todo el dia se pasa sin hora');
});

test('POST /api/tareas/mover-dia valida el cuerpo y permite mover examenes', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  const sinNada = await m.pedir('/api/tareas/mover-dia', { method: 'POST', cuerpo: {} });
  assert.strictEqual(sinNada.estado, 400);
  assert.match(String(sinNada.datos.error), /necesita/);

  const inexistente = await m.pedir('/api/tareas/mover-dia', { method: 'POST', cuerpo: { id: 'no-existe' } });
  assert.strictEqual(inexistente.estado, 400);
  assert.match(String(inexistente.datos.error), /No existe/);

  const conFecha = await m.pedir('/api/tareas/mover-dia', { method: 'POST', cuerpo: { fecha: '11/10/2026' } });
  assert.strictEqual(conFecha.estado, 400);
  assert.match(String(conFecha.datos.error), /Dia no valido/);

  const examen = await m.pedir(
    '/api/tareas',
    { method: 'POST', cuerpo: { titulo: 'Examen de EDA', tipo: 'examen', fecha: '2026-10-11' } },
  );
  const conExamen = await m.pedir('/api/tareas/mover-dia', { method: 'POST', cuerpo: { id: examen.datos.id } });
  assert.strictEqual(conExamen.estado, 200, 'la flecha deja mover tambien examenes');
  assert.strictEqual(conExamen.datos.movidas.length, 1);
  assert.strictEqual(conExamen.datos.movidas[0].fecha, '2026-10-12');
  assert.strictEqual(conExamen.datos.movidas[0].hora, null, 'examen de todo el dia, se pasa sin hora');
});

test('POST /api/tareas/colocar-pendientes coloca una tarea sin hora y la persiste', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  const lunes = primerLunesSinClases();
  const creada = await m.pedir(
    '/api/tareas',
    { method: 'POST', cuerpo: { titulo: 'Suelta', tipo: 'repaso', fecha: lunes, duracionMin: 60 } },
  );
  const r = await m.pedir('/api/tareas/colocar-pendientes', { method: 'POST', cuerpo: { rellenar: false } });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.colocadas.length, 1);
  assert.strictEqual(r.datos.colocadas[0].id, creada.datos.id);
  assert.strictEqual(r.datos.colocadas[0].fecha, lunes);
  assert.strictEqual(r.datos.colocadas[0].hora, '08:00', 'sin clases, el primer hueco es a las 8:00');
  assert.deepStrictEqual(r.datos.generadas, []);

  const estado = await m.pedir('/api/estado');
  const persistida = estado.datos.tareas.find((x) => x.id === creada.datos.id);
  assert.strictEqual(persistida.hora, '08:00');
});

test('POST /api/tareas/colocar-pendientes rellena los dias con trabajo hasta el tope', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  const lunes = primerLunesSinClases();
  await m.pedir(
    '/api/tareas',
    { method: 'POST', cuerpo: { titulo: 'Repaso de EDA', tipo: 'repaso', fecha: lunes, duracionMin: 60, asignaturaId: 'eda2' } },
  );
  const r = await m.pedir('/api/tareas/colocar-pendientes', {
    method: 'POST',
    cuerpo: { rellenar: true, minutosSesion: 60, topeHorasDia: 3 },
  });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.colocadas.length, 1);
  assert.strictEqual(r.datos.generadas.length, 2, 'la tarea deja 1 h y se rellena hasta las 3 h con 2 sesiones');
  assert.ok(r.datos.generadas.every((g) => g.fecha === lunes && g.hora && g.duracionMin === 60));
  assert.strictEqual(r.datos.generadas[0].asignaturaId, 'eda2');

  const estado = await m.pedir('/api/estado');
  const nuevas = estado.datos.tareas.filter((x) => x.generada);
  assert.strictEqual(nuevas.length, 2);
  assert.ok(nuevas.every((x) => x.fecha === lunes && x.hora));
});

test('los datos sobreviven a reiniciar el servidor', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  await m.pedir('/api/tareas', { method: 'POST', cuerpo: { titulo: 'Persistente', asignaturaId: 'so' } });
  await m.cerrar();

  // Segundo servidor sobre la misma carpeta: es un reinicio de verdad.
  const app2 = crearServidor({ dirRaiz: m.dirRaiz, dirCache: m.dirCache, log: () => {} });
  await new Promise((r) => app2.listen(0, '127.0.0.1', r));
  const base2 = `http://127.0.0.1:${app2.address().port}`;
  t.after(() => new Promise((r) => app2.close(r)));

  const estado = await (await fetch(`${base2}/api/estado`)).json();
  assert.strictEqual(estado.tareas.length, 1);
  assert.strictEqual(estado.tareas[0].titulo, 'Persistente');
});

test('ciclo completo de un objetivo por la API', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  const creado = await m.pedir('/api/objetivos', {
    method: 'POST',
    cuerpo: { titulo: 'Aprobar EDA II', asignaturaId: 'eda2', fin: '2027-01-20' },
  });
  assert.strictEqual(creado.estado, 201);
  const id = creado.datos.id;

  await m.pedir('/api/tareas', { method: 'POST', cuerpo: { titulo: 'Árboles binarios', objetivoId: id, asignaturaId: 'eda2' } });
  await m.pedir('/api/tareas', { method: 'POST', cuerpo: { titulo: 'Grafos', objetivoId: id, asignaturaId: 'eda2' } });

  const estado = await m.pedir('/api/estado');
  const prog = estado.datos.progreso.objetivos.find((o) => o.id === id);
  assert.deepStrictEqual({ t: prog.total, h: prog.hechas, pct: prog.porcentaje }, { t: 2, h: 0, pct: 0 });

  const borrado = await m.pedir(`/api/objetivos/${id}`, { method: 'DELETE' });
  assert.strictEqual(borrado.datos.borradas, 1);
});

test('la semilla crea objetivos y tareas de plantilla enlazadas al objetivo', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: `${fx.url}/horario` });
  t.after(m.cerrar);

  await m.pedir('/api/refrescar', { method: 'POST' });
  const r = await m.pedir('/api/semilla', { method: 'POST', cuerpo: { reemplazar: true } });
  assert.strictEqual(r.estado, 200);
  assert.ok(r.datos.creadas > 0, 'debe crear alguna tarea');

  const estado = await m.pedir('/api/estado');
  const idsObjetivo = new Set(estado.datos.objetivos.map((o) => o.id));
  const plantillas = estado.datos.tareas.filter((t) => t.plantilla);
  assert.ok(plantillas.length > 0);
  for (const t of plantillas) {
    assert.ok(t.objetivoId, `la plantilla "${t.titulo}" no está enlazada a ningún objetivo`);
    assert.ok(idsObjetivo.has(t.objetivoId), 'el objetivo enlazado existe de verdad');
  }
  // El objetivo de cada asignatura debe tener tareas propias.
  for (const o of estado.datos.objetivos) {
    const suyas = plantillas.filter((t) => t.objetivoId === o.id);
    assert.ok(suyas.length > 0, `el objetivo "${o.titulo}" se quedó sin tareas`);
  }
  // Regenerar no debe duplicar.
  const antes = estado.datos.tareas.length;
  const otra = await m.pedir('/api/semilla', { method: 'POST', cuerpo: { reemplazar: true } });
  assert.strictEqual(otra.estado, 200);
  const despues = await m.pedir('/api/estado');
  assert.strictEqual(despues.datos.tareas.length, antes, 'la segunda siembra no puede duplicar tareas');
  assert.strictEqual(despues.datos.objetivos.length, estado.datos.objetivos.length, 'ni objetivos');
});

test('las tareas que creas a mano sobreviven a regenerar la semilla', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: `${fx.url}/horario` });
  t.after(m.cerrar);

  await m.pedir('/api/refrescar', { method: 'POST' });
  await m.pedir('/api/semilla', { method: 'POST', cuerpo: { reemplazar: true } });
  await m.pedir('/api/tareas', { method: 'POST', cuerpo: { titulo: 'Llamar al tutor', tipo: 'personal' } });

  await m.pedir('/api/semilla', { method: 'POST', cuerpo: { reemplazar: true } });
  const estado = await m.pedir('/api/estado');
  assert.ok(estado.datos.tareas.some((t) => t.titulo === 'Llamar al tutor' && !t.plantilla));
});

test('cada repaso de la semilla cae el dia siguiente a una clase real', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: `${fx.url}/horario` });
  t.after(m.cerrar);

  await m.pedir('/api/refrescar', { method: 'POST' });
  await m.pedir('/api/semilla', { method: 'POST', cuerpo: { reemplazar: true } });
  const estado = await m.pedir('/api/estado');

  // Hay dos tipos de repaso: el del dia siguiente a la clase, que es el nuevo, y
  // el dominical de la semana, que sigue ahí. Solo se comprueba el primero.
  const alDiaSiguiente = estado.datos.tareas.filter((t) => t.tipo === 'repaso' && /^Repaso de /.test(t.titulo));
  assert.ok(alDiaSiguiente.length > 0, 'debe haber repasos del dia siguiente');

  // Cada repaso tiene que caer el dia DESPUES de la primera clase de su
  // asignatura, que es lo que se pidio: repasar lo visto, no un dia suelto.
  const diaEnMadrid = (ms) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  for (const t of alDiaSiguiente) {
    const asig = estado.datos.config.asignaturas.find((a) => a.id === t.asignaturaId);
    assert.ok(asig, `${t.titulo}: sin asignatura`);
    const clase = estado.datos.eventos.find((e) => e.asignaturaId === t.asignaturaId && diaEnMadrid(e.inicio) === sumarDia(t.fecha, -1));
    assert.ok(clase, `"${t.titulo}" está el ${t.fecha} y no hay ninguna clase de ${asig.corto} el dia anterior`);
  }
});

/** Fecha YYYY-MM-DD +/- dias, sin meterse con la zona horaria. */
function sumarDia(fecha, dias) {
  const [a, m, d] = fecha.split('-').map(Number);
  const t = new Date(Date.UTC(a, m - 1, d) + dias * 86400000);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

test('el repaso dominical sigue cayendo en domingo', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: `${fx.url}/horario` });
  t.after(m.cerrar);

  await m.pedir('/api/refrescar', { method: 'POST' });
  await m.pedir('/api/semilla', { method: 'POST', cuerpo: { reemplazar: true } });
  const estado = await m.pedir('/api/estado');

  const dominicales = estado.datos.tareas.filter((t) => /^Repaso semanal de /.test(t.titulo));
  assert.ok(dominicales.length > 0, 'debe haber repasos semanales');
  for (const t of dominicales) {
    const [a, mth, d] = t.fecha.split('-').map(Number);
    const dow = new Date(Date.UTC(a, mth - 1, d)).getUTCDay();
    assert.strictEqual(dow, 0, `"${t.titulo}" está en ${t.fecha}, que es día ${dow}, no domingo`);
  }
});

test('sin caché, la semilla avisa en vez de fingir que ha hecho algo', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: `${fx.url}/roto` });
  t.after(m.cerrar);

  const r = await m.pedir('/api/semilla', { method: 'POST', cuerpo: { reemplazar: true } });
  assert.strictEqual(r.estado, 409);
  assert.match(r.datos.error, /Refrescar/i);
});

test('la configuración se guarda y las asignaturas se pueden activar y desactivar', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({
    ualUrl: fx.url,
    asignaturas: [
      { id: 'arq', nombre: 'Arquitectura', corto: 'Arq', semestre: 1, color: '#7c9cff', activa: true },
      { id: 'so', nombre: 'Sistemas Operativos', corto: 'SO', semestre: 1, color: '#ffb74d', activa: true },
      { id: 'bd', nombre: 'Bases de Datos', corto: 'BD', semestre: 2, color: '#fb923c', activa: true },
    ],
  });
  t.after(m.cerrar);

  const r = await m.pedir('/api/config', {
    method: 'PUT',
    cuerpo: { refrescoMinutos: 15, asignaturas: [{ id: 'arq', activa: false }, { id: 'so', activa: true }] },
  });
  assert.strictEqual(r.estado, 200);
  const guardadas = r.datos.config.asignaturas;
  assert.strictEqual(guardadas.find((a) => a.id === 'arq').activa, false);
  assert.strictEqual(guardadas.find((a) => a.id === 'so').activa, true);
  // Las que no se mencionan no se tocan.
  assert.strictEqual(guardadas.find((a) => a.id === 'bd').activa, true);
  assert.strictEqual(guardadas.length, 3);

  const leida = JSON.parse(fs.readFileSync(path.join(m.dirRaiz, 'data', 'config.json'), 'utf8'));
  assert.strictEqual(leida.refrescoMinutos, 15);
  assert.strictEqual(leida.asignaturas.find((a) => a.id === 'arq').activa, false);
});

test('la eleccion de asignaturas del reparto de horas se guarda y vuelve', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  // Sin tocar nada, el selector nunca se ha elegido: salen todas.
  const inicial = await m.pedir('/api/estado');
  assert.strictEqual(inicial.datos.config.horasAsignaturas, null);

  const r = await m.pedir('/api/config', { method: 'PUT', cuerpo: { horasAsignaturas: ['so', ' arq ', 42] } });
  assert.strictEqual(r.estado, 200);
  // Solo se guardan ids: se limpian y se ignoran los que no son texto.
  assert.deepStrictEqual(r.datos.config.horasAsignaturas, ['so', 'arq']);

  const leida = JSON.parse(fs.readFileSync(path.join(m.dirRaiz, 'data', 'config.json'), 'utf8'));
  assert.deepStrictEqual(leida.horasAsignaturas, ['so', 'arq']);

  // Una lista vacia es una eleccion valida (ninguna asignatura), no un reset.
  const vacia = await m.pedir('/api/config', { method: 'PUT', cuerpo: { horasAsignaturas: [] } });
  assert.strictEqual(vacia.estado, 200);
  assert.deepStrictEqual(vacia.datos.config.horasAsignaturas, []);
});

test('la meta de horas semanales se guarda, valida y sale en /api/estado', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  // Por defecto el config trae la meta de horas semanales.
  const inicial = await m.pedir('/api/estado');
  assert.strictEqual(inicial.datos.config.metaHorasSemana, 40);

  const r = await m.pedir('/api/config', { method: 'PUT', cuerpo: { metaHorasSemana: 42 } });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.config.metaHorasSemana, 42);

  const leida = JSON.parse(fs.readFileSync(path.join(m.dirRaiz, 'data', 'config.json'), 'utf8'));
  assert.strictEqual(leida.metaHorasSemana, 42);

  // Un valor invalido no pisa la meta buena.
  const mala = await m.pedir('/api/config', { method: 'PUT', cuerpo: { metaHorasSemana: 'primavera' } });
  assert.strictEqual(mala.estado, 200);
  assert.strictEqual(mala.datos.config.metaHorasSemana, 42);
});

test('la URL privada de Google nunca sale entera por la API ni se pisa al guardar', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  const secreta = 'https://calendar.google.com/calendar/ical/SECRETO123456789/basic.ics';
  await m.pedir('/api/config', { method: 'PUT', cuerpo: { googleIcalUrl: secreta } });

  const estado = await m.pedir('/api/estado');
  assert.ok(estado.datos.config.googleIcalUrlConfigurada);
  assert.doesNotMatch(estado.datos.config.googleIcalUrl, /SECRETO123456789/);
  assert.match(estado.datos.config.googleIcalUrl, /•/);

  // Si el formulario devuelve la versión enmascarada, no debe vaciar la real.
  const otra = await m.pedir('/api/config', {
    method: 'PUT',
    cuerpo: { googleIcalUrl: estado.datos.config.googleIcalUrl, refrescoMinutos: 20 },
  });
  assert.strictEqual(otra.estado, 200);
  const guardada = JSON.parse(fs.readFileSync(path.join(m.dirRaiz, 'data', 'config.json'), 'utf8'));
  assert.strictEqual(guardada.googleIcalUrl, secreta, 'la URL real sigue guardada');
  assert.strictEqual(guardada.refrescoMinutos, 20, 'y los demás cambios sí se aplican');
});

test('exportar e importar por la API conserva el estado', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  await m.pedir('/api/objetivos', { method: 'POST', cuerpo: { titulo: 'Aprobar todo', fin: '2027-06-01' } });
  await m.pedir('/api/tareas', { method: 'POST', cuerpo: { titulo: 'Con notas', notas: 'ojo con el punto 4' } });

  const exportado = await fetch(`${m.base}/api/exportar`);
  assert.strictEqual(exportado.status, 200);
  assert.match(exportado.headers.get('content-disposition'), /attachment; filename="uni-calendario-\d{4}-\d{2}-\d{2}\.json"/);
  const copia = await exportado.json();

  await m.pedir('/api/tareas-plantillas/limpiar', { method: 'POST' });
  const limpio = await m.pedir('/api/estado');
  assert.strictEqual(limpio.datos.tareas.length, 1);

  const importado = await m.pedir('/api/importar', { method: 'POST', cuerpo: copia });
  assert.strictEqual(importado.estado, 200);
  assert.deepStrictEqual(importado.datos, { objetivos: 1, miniObjetivos: 0, metas: 0, tareas: 1, descartados: 0 });
  const final = await m.pedir('/api/estado');
  assert.strictEqual(final.datos.tareas[0].notas, 'ojo con el punto 4');
});

test('importar un archivo manipulado no rompe la app', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  const r = await m.pedir('/api/importar', {
    method: 'POST',
    cuerpo: {
      objetivos: [{ titulo: 'Aprobar todo', fin: '2027-06-01' }],
      tareas: [
        { titulo: 'Sin id', fecha: null },
        { titulo: 'Con id repetido', id: 'X' },
        { titulo: 'Con id repetido otra vez', id: 'X' },
        { titulo: 'Fecha mala', fecha: '2026-02-30' },
      ],
    },
  });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.tareas, 4);

  const ids = (await m.pedir('/api/estado')).datos.tareas.map((t) => t.id);
  assert.strictEqual(new Set(ids).size, ids.length, 'no puede haber ids repetidos');

  // Y lo importante: cada tarea sigue siendo editable y borrable por su id.
  for (const id of ids) {
    const ed = await m.pedir(`/api/tareas/${id}`, { method: 'PATCH', cuerpo: { hecha: true } });
    assert.strictEqual(ed.estado, 200, `no se puede editar ${id}`);
  }
  for (const id of ids) {
    const bo = await m.pedir(`/api/tareas/${id}`, { method: 'DELETE' });
    assert.deepStrictEqual(bo.datos, { borradas: 1 }, `borrar ${id} no debe tocar mas de una`);
  }
});

test('los errores del cliente son 400 con un mensaje que dice qué hacer', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  const sinTitulo = await m.pedir('/api/tareas', { method: 'POST', cuerpo: { titulo: '' } });
  assert.strictEqual(sinTitulo.estado, 400);
  assert.match(sinTitulo.datos.error, /necesita un t/i);

  const inexistente = await m.pedir('/api/tareas/no-existe', { method: 'DELETE' });
  assert.strictEqual(inexistente.estado, 400);
  assert.match(inexistente.datos.error, /No existe esa tarea/);

  const malJson = await fetch(`${m.base}/api/tareas`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{esto no es json',
  });
  assert.strictEqual(malJson.status, 400);
  assert.match((await malJson.json()).error, /no es JSON/i);
});

/* ------------------------------------------------------------- series (alcance) */

test('POST /api/tareas con alcance "todas" crea la serie hasta la ultima clase del feed', async (t) => {
  const m = await montar();
  t.after(m.cerrar);
  // Cache con dos clases (la ultima el 2027-05-28) y una entrega posterior que
  // no cuenta: el limite es el fin de curso, no cualquier evento del feed.
  fs.writeFileSync(
    path.join(m.dirCache, 'eventos.json'),
    JSON.stringify({
      generado: new Date().toISOString(),
      fuentes: {},
      eventos: [
        { uid: 'c1', titulo: 'Clase 1', inicio: Date.UTC(2026, 9, 12, 7, 0), fin: Date.UTC(2026, 9, 12, 9, 0), tipo: 'clase' },
        { uid: 'c2', titulo: 'Clase 2', inicio: Date.UTC(2027, 4, 28, 6, 0), fin: Date.UTC(2027, 4, 28, 8, 0), tipo: 'clase' },
        { uid: 'e1', titulo: 'Entrega', inicio: Date.UTC(2027, 8, 1, 7, 0), fin: Date.UTC(2027, 8, 1, 9, 0), tipo: 'entrega' },
      ],
    }),
  );

  const r = await m.pedir('/api/tareas', {
    method: 'POST',
    cuerpo: { titulo: 'Tema semanal', tipo: 'lectura', fecha: '2026-10-05', alcance: 'todas' },
  });
  assert.strictEqual(r.estado, 201);
  assert.strictEqual(r.datos.serie, true);
  assert.strictEqual(r.datos.hasta, '2027-05-28', 'el limite es la ultima clase, no la entrega de septiembre');

  const tareas = r.datos.tareas;
  assert.strictEqual(tareas.length, 34, 'lunes desde 2026-10-05 hasta 2027-05-24');
  assert.strictEqual(tareas[0].fecha, '2026-10-05');
  assert.strictEqual(tareas[tareas.length - 1].fecha, '2027-05-24');
  assert.ok(tareas.every((x) => x.serieId && x.serieId === tareas[0].serieId), 'comparten serieId');

  const estado = await m.pedir('/api/estado');
  assert.strictEqual(estado.datos.tareas.filter((x) => x.serieId === tareas[0].serieId).length, 34, 'las 34 quedan guardadas');
});

test('POST /api/tareas "todas" sin feed acaba a los 6 meses y crea 27 copias', async (t) => {
  const m = await montar();
  t.after(m.cerrar);
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const d = new Date(`${hoy}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 182);
  const hasta = d.toISOString().slice(0, 10);

  const r = await m.pedir('/api/tareas', { method: 'POST', cuerpo: { titulo: 'Repaso', tipo: 'repaso', fecha: hoy, alcance: 'todas' } });
  assert.strictEqual(r.estado, 201);
  assert.strictEqual(r.datos.hasta, hasta, '182 dias = 26 semanas exactas');
  assert.strictEqual(r.datos.tareas.length, 27, 'la primera + 26 semanas');
  assert.strictEqual(r.datos.tareas[26].fecha, hasta, 'la ultima cae justo en el limite');
});

test('POST /api/tareas sin alcance crea una sola tarea (el comportamiento viejo sigue)', async (t) => {
  const m = await montar();
  t.after(m.cerrar);
  const r = await m.pedir('/api/tareas', { method: 'POST', cuerpo: { titulo: 'Una suelta', tipo: 'personal', fecha: '2026-10-05' } });
  assert.strictEqual(r.estado, 201);
  assert.strictEqual(r.datos.serieId, null, 'sin alcance no es serie');
  const estado = await m.pedir('/api/estado');
  assert.strictEqual(estado.datos.tareas.length, 1);
});

test('POST /api/tareas/quitar-serie borra las posteriores y responde cuanto ha quitado', async (t) => {
  const m = await montar();
  t.after(m.cerrar);
  fs.writeFileSync(
    path.join(m.dirCache, 'eventos.json'),
    JSON.stringify({
      generado: new Date().toISOString(),
      fuentes: {},
      eventos: [
        { uid: 'c1', titulo: 'Clase 1', inicio: Date.UTC(2026, 9, 12, 7, 0), fin: Date.UTC(2026, 9, 12, 9, 0), tipo: 'clase' },
        { uid: 'c2', titulo: 'Clase 2', inicio: Date.UTC(2027, 4, 28, 6, 0), fin: Date.UTC(2027, 4, 28, 8, 0), tipo: 'clase' },
      ],
    }),
  );
  const creada = await m.pedir('/api/tareas', { method: 'POST', cuerpo: { titulo: 'Serie', tipo: 'lectura', fecha: '2026-10-05', alcance: 'todas' } });
  const serieId = creada.datos.tareas[0].serieId;

  const q = await m.pedir('/api/tareas/quitar-serie', { method: 'POST', cuerpo: { serieId, desde: '2026-10-19' } });
  assert.strictEqual(q.estado, 200);
  assert.strictEqual(q.datos.borradas, 31, '34 menos las tres primeras');

  const estado = await m.pedir('/api/estado');
  const restantes = estado.datos.tareas.filter((x) => x.serieId === serieId);
  assert.deepStrictEqual(restantes.map((x) => x.fecha), ['2026-10-05', '2026-10-12', '2026-10-19']);

  // Sin serieId el servidor avisa en vez de borrar a ciegas.
  const mal = await m.pedir('/api/tareas/quitar-serie', { method: 'POST', cuerpo: { desde: '2026-10-19' } });
  assert.strictEqual(mal.estado, 400);
  assert.match(mal.datos.error, /serieId/);
});

test('POST /api/gimnasio/mover cambia la sesion de dia y lo guarda en disco', async (t) => {
  const m = await montar();
  t.after(m.cerrar);
  const ruta = path.join(m.dirRaiz, 'data', 'gimnasio.json');
  fs.writeFileSync(ruta, JSON.stringify({ ventana: { inicio: '08:30', fin: '20:30', bloqueMin: 90 }, plantilla: { 2: ['17:30'] }, semanas: {} }));

  const r = await m.pedir('/api/gimnasio/mover', {
    method: 'POST',
    cuerpo: { origen: { fecha: '2026-03-03', franja: '17:30' }, destino: { fecha: '2026-03-05', franja: '10:00' } },
  });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.ok, true);

  const guardado = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  assert.deepStrictEqual(guardado.semanas['2026-03-02']['2'], []);
  assert.deepStrictEqual(guardado.semanas['2026-03-02']['4'], ['10:00']);
  assert.deepStrictEqual(guardado.plantilla['2'], ['17:30'], 'la plantilla no se toca');
});

test('POST /api/gimnasio/mover avisa con 400 si el destino ya tiene gimnasio', async (t) => {
  const m = await montar();
  t.after(m.cerrar);
  const ruta = path.join(m.dirRaiz, 'data', 'gimnasio.json');
  fs.writeFileSync(ruta, JSON.stringify({ ventana: { inicio: '08:30', fin: '20:30', bloqueMin: 90 }, plantilla: { 2: ['17:30'], 4: ['17:30'] }, semanas: {} }));

  const r = await m.pedir('/api/gimnasio/mover', {
    method: 'POST',
    cuerpo: { origen: { fecha: '2026-03-03', franja: '17:30' }, destino: { fecha: '2026-03-05', franja: '17:30' } },
  });
  assert.strictEqual(r.estado, 400);
  assert.match(r.datos.error, /ya hay gimnasio/);
});

test('POST /api/gimnasio/quitar borra la sesion de esa fecha y no de la plantilla', async (t) => {
  const m = await montar();
  t.after(m.cerrar);
  const ruta = path.join(m.dirRaiz, 'data', 'gimnasio.json');
  fs.writeFileSync(ruta, JSON.stringify({ ventana: { inicio: '08:30', fin: '20:30', bloqueMin: 90 }, plantilla: { 2: ['17:30'] }, semanas: {} }));

  const r = await m.pedir('/api/gimnasio/quitar', { method: 'POST', cuerpo: { fecha: '2026-03-03', franja: '17:30' } });
  assert.strictEqual(r.estado, 200);
  const guardado = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  assert.deepStrictEqual(guardado.semanas['2026-03-02']['2'], []);
  assert.deepStrictEqual(guardado.plantilla['2'], ['17:30']);

  // Una fecha con formato raro responde 400 con un mensaje utilizable.
  const malo = await m.pedir('/api/gimnasio/quitar', { method: 'POST', cuerpo: { fecha: '03/03/2026', franja: '17:30' } });
  assert.strictEqual(malo.estado, 400);
  assert.match(malo.datos.error, /fecha del gimnasio/i);
});

test('POST /api/gimnasio/alternar con alcance "todas" cambia la plantilla, no solo esa semana', async (t) => {
  const m = await montar();
  t.after(m.cerrar);
  const ruta = path.join(m.dirRaiz, 'data', 'gimnasio.json');
  fs.writeFileSync(ruta, JSON.stringify({ ventana: { inicio: '08:30', fin: '20:30', bloqueMin: 90 }, plantilla: {}, semanas: {} }));

  const puesta = await m.pedir('/api/gimnasio/alternar', {
    method: 'POST',
    cuerpo: { semana: '2026-03-02', dia: 3, franja: '10:00', alcance: 'todas' },
  });
  assert.strictEqual(puesta.estado, 200);
  let guardado = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  assert.deepStrictEqual(guardado.plantilla['3'], ['10:00'], 'entra en la plantilla');
  assert.deepStrictEqual(guardado.semanas, {}, 'sin excepciones de semana');

  // Sin alcance (o "esta") va a la excepcion de esa semana, como siempre.
  const excepcion = await m.pedir('/api/gimnasio/alternar', {
    method: 'POST',
    cuerpo: { semana: '2026-03-02', dia: 4, franja: '17:30' },
  });
  assert.strictEqual(excepcion.estado, 200);
  guardado = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  assert.deepStrictEqual(guardado.semanas['2026-03-02']['4'], ['17:30']);
  assert.deepStrictEqual(guardado.plantilla['3'], ['10:00'], 'la plantilla no cambia al alternar una semana');

  // El mismo gesto con "todas" otra vez la quita de la plantilla.
  const quitada = await m.pedir('/api/gimnasio/alternar', {
    method: 'POST',
    cuerpo: { semana: '2026-03-02', dia: 3, franja: '10:00', alcance: 'todas' },
  });
  assert.strictEqual(quitada.estado, 200);
  guardado = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  assert.strictEqual(guardado.plantilla['3'], undefined);

  // Un dia imposible con "todas" es error de cliente, no del servidor.
  const mal = await m.pedir('/api/gimnasio/alternar', {
    method: 'POST',
    cuerpo: { semana: '2026-03-02', dia: 9, franja: '10:00', alcance: 'todas' },
  });
  assert.strictEqual(mal.estado, 400);
  assert.match(mal.datos.error, /dia/i);
});

test('una ruta de API desconocida da 404 en JSON, no una página en blanco', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  const r = await m.pedir('/api/inventada');
  assert.strictEqual(r.estado, 404);
  assert.match(r.datos.error, /Ruta desconocida/);
});

test('GET /movil pide configurar token si no hay ninguno', async (t) => {
  const m = await montar();
  t.after(m.cerrar);
  const r = await m.pedir('/movil');
  assert.strictEqual(r.estado, 403);
  assert.match(String(r.datos), /token/i);
});

test('GET /movil rechaza sin token o con token incorrecto', async (t) => {
  const m = await montar({ token: 'a'.repeat(64) });
  t.after(m.cerrar);
  assert.strictEqual((await m.pedir('/movil')).estado, 401);
  assert.strictEqual((await m.pedir(`/movil?token=${'b'.repeat(64)}`)).estado, 401);
  assert.strictEqual((await m.pedir('/movil?token=corto')).estado, 401);
});

test('GET /movil con el token correcto sirve la instantánea de solo lectura', async (t) => {
  const token = 'f'.repeat(64);
  const m = await montar({ token });
  t.after(m.cerrar);
  const r = await m.pedir(`/movil?token=${token}`);
  assert.strictEqual(r.estado, 200);
  assert.match(String(r.cabeceras.get('content-type')), /text\/html/);
  assert.match(r.datos, /window\.__MODO_SOLO_LECTURA__ = true/);
  assert.match(r.datos, /id="datos-iniciales"/);
  assert.ok(!r.datos.includes('src="/app.js"'), 'va todo incrustado');
});

test('el token de /movil no cierra la API de localhost ni /api/salud', async (t) => {
  const m = await montar({ token: 'z'.repeat(64) });
  t.after(m.cerrar);
  assert.strictEqual((await m.pedir('/api/salud')).estado, 200);
  assert.strictEqual((await m.pedir('/api/estado')).estado, 200);
});

test('con token, lo que llega por un túnel exige token en toda la API', async (t) => {
  const token = 'k'.repeat(64);
  const m = await montar({ token });
  t.after(m.cerrar);
  // Cabecera típica de proxy/túnel: sin token, 401; con token, 200.
  const tunel = { cabeceras: { 'x-forwarded-for': '203.0.113.9' } };
  assert.strictEqual((await m.pedir('/api/estado', tunel)).estado, 401);
  assert.strictEqual((await m.pedir(`/api/estado?token=${token}`, tunel)).estado, 200);
  assert.strictEqual((await m.pedir(`/movil?token=${token}`, tunel)).estado, 200);
  // /api/salud queda siempre abierta y localhost no pide token.
  assert.strictEqual((await m.pedir('/api/salud', tunel)).estado, 200);
  assert.strictEqual((await m.pedir('/api/estado')).estado, 200);
});

test('enmascararUrl oculta el identificador privado y no revienta con basura', () => {
  const m = enmascararUrl('https://calendar.google.com/calendar/ical/ABCDEF123456/basic.ics');
  assert.doesNotMatch(m, /ABCDEF123456/);
  assert.match(m, /•/);
  assert.strictEqual(enmascararUrl(''), '');
  assert.strictEqual(enmascararUrl('no es una url'), '(url no válida)');
});

/** Fecha de hoy (AAAA-MM-DD) en la zona del calendario. */
function claveHoy() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/**
 * Primer lunes, a partir de la semana que viene, sin ninguna clase en el
 * fixture del horario. Los tests no pueden fijar una fecha en el calendario:
 * en cuanto esa fecha pasa, el planificador la trata como antigua y coloca la
 * tarea en otro dia. Este helper devuelve siempre un lunes libre de verdad.
 */
function primerLunesSinClases() {
  const conClase = new Set();
  for (const m of FIXTURE.matchAll(/DTSTART;TZID=Europe\/Madrid:(\d{8})T/g)) {
    const d = m[1];
    conClase.add(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`);
  }
  const hoy = claveHoy();
  const dow = new Date(`${hoy}T12:00:00Z`).getUTCDay();
  // El lunes de la semana que viene (el de hoy ya puede tener horas pasadas).
  let dia = sumarDias(hoy, 8 - (dow === 0 ? 7 : dow));
  for (let i = 0; i < 60; i++) {
    if (!conClase.has(dia)) return dia;
    dia = sumarDias(dia, 7);
  }
  throw new Error('el fixture no tiene ningun lunes sin clases');
}

function sumarDias(clave, dias) {
  const [a, m, d] = clave.split('-').map(Number);
  const t = new Date(Date.UTC(a, m - 1, d) + dias * 86400000);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

test('POST /api/plan-estudio crea sesiones hasta la fecha y sustituye el plan', async (t) => {
  const fx = await servirFixture();
  t.after(() => fx.servidor.close());
  const m = await montar({ ualUrl: fx.url });
  t.after(m.cerrar);

  const hoy = claveHoy();
  const hasta = sumarDias(hoy, 20);
  const r = await m.pedir('/api/plan-estudio', {
    method: 'POST',
    cuerpo: { metaHorasSemana: 40, hasta, topeHorasDia: 3 },
  });
  assert.strictEqual(r.estado, 200);
  assert.ok(Array.isArray(r.datos.sesiones));
  assert.strictEqual(r.datos.creadas, r.datos.sesiones.length);
  assert.ok(r.datos.creadas > 0, 'deberia colocar alguna sesion de aqui a 20 dias');
  assert.ok(r.datos.sesiones.every((s) => s.fecha >= hoy && s.fecha <= hasta && s.hora));

  const estado = await m.pedir('/api/estado');
  const delPlan = estado.datos.tareas.filter((x) => x.planSemanal);
  assert.strictEqual(delPlan.length, r.datos.creadas);

  // Recalcular sustituye el plan anterior en vez de duplicarlo (y da lo mismo).
  const otra = await m.pedir('/api/plan-estudio', {
    method: 'POST',
    cuerpo: { metaHorasSemana: 40, hasta, topeHorasDia: 3 },
  });
  assert.strictEqual(otra.datos.quitadas, r.datos.creadas);
  assert.strictEqual(otra.datos.creadas, r.datos.creadas);
});

