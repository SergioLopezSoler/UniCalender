'use strict';

// API del bloc de "pequeños objetivos" (mini-objetivos): pendientes con fecha
// opcional que viven en state.json y se sirven dentro de /api/estado.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { crearServidor } = require('../server/app');
const feeds = require('../server/feeds');

const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures', 'ual-real.ics'), 'utf8');

/** Sirve el ICS real por HTTP local, como en servidor.test.js. */
function servirFixture() {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      if (req.url.startsWith('/horario')) {
        res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8' });
        res.end(FIXTURE);
        return;
      }
      res.writeHead(404).end();
    });
    s.listen(0, '127.0.0.1', () => resolve({ servidor: s, url: `http://127.0.0.1:${s.address().port}` }));
  });
}

async function montar() {
  const dirRaiz = fs.mkdtempSync(path.join(os.tmpdir(), 'unical-bloc-'));
  const dirCache = path.join(dirRaiz, 'data', 'cache');
  fs.mkdirSync(dirCache, { recursive: true });
  fs.cpSync(path.join(__dirname, '..', 'public'), path.join(dirRaiz, 'public'), { recursive: true });

  const config = feeds.configPorDefecto();
  config.ualUrl = 'http://127.0.0.1:1/horario'; // el fixture no hace falta: sin eventos que chocar
  fs.writeFileSync(path.join(dirRaiz, 'data', 'config.json'), JSON.stringify(config, null, 2));

  const app = crearServidor({ dirRaiz, dirCache, log: () => {} });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.address().port}`;

  const pedir = async (ruta, opciones = {}) => {
    const respuesta = await fetch(base + ruta, {
      method: opciones.method || 'GET',
      headers: opciones.cuerpo ? { 'Content-Type': 'application/json' } : undefined,
      body: opciones.cuerpo ? JSON.stringify(opciones.cuerpo) : undefined,
    });
    const texto = await respuesta.text();
    let datos = null;
    try {
      datos = JSON.parse(texto);
    } catch {
      datos = texto;
    }
    return { estado: respuesta.status, datos };
  };

  return { dirRaiz, app, base, pedir, cerrar: () => new Promise((r) => app.close(r)) };
}

test('mini objetivos: /api/estado los trae vacios al principio', async (t) => {
  const m = await montar();
  t.after(m.cerrar);

  const r = await m.pedir('/api/estado');
  assert.strictEqual(r.estado, 200);
  assert.deepStrictEqual(r.datos.miniObjetivos, []);
});

test('mini objetivos: POST crea uno y aparece en /api/estado', async (t) => {
  const m = await montar();
  t.after(m.cerrar);

  const r = await m.pedir('/api/mini-objetivos', { method: 'POST', cuerpo: { titulo: '  Repasar el tema 3  ' } });
  assert.strictEqual(r.estado, 201);
  assert.ok(r.datos.id);
  assert.strictEqual(r.datos.titulo, 'Repasar el tema 3');
  assert.strictEqual(r.datos.hecha, false);
  assert.strictEqual(r.datos.fecha, null);

  const estado = await m.pedir('/api/estado');
  assert.strictEqual(estado.datos.miniObjetivos.length, 1);
  assert.strictEqual(estado.datos.miniObjetivos[0].id, r.datos.id);
});

test('mini objetivos: POST guarda la fecha opcional', async (t) => {
  const m = await montar();
  t.after(m.cerrar);

  const r = await m.pedir('/api/mini-objetivos', { method: 'POST', cuerpo: { titulo: 'Entregar práctica', fecha: '2026-11-05' } });
  assert.strictEqual(r.estado, 201);
  assert.strictEqual(r.datos.fecha, '2026-11-05');
});

test('mini objetivos: POST sin titulo da 400', async (t) => {
  const m = await montar();
  t.after(m.cerrar);

  const r = await m.pedir('/api/mini-objetivos', { method: 'POST', cuerpo: { titulo: '   ' } });
  assert.strictEqual(r.estado, 400);
});

test('mini objetivos: PATCH cambia titulo, fecha y hecha', async (t) => {
  const m = await montar();
  t.after(m.cerrar);

  const creado = await m.pedir('/api/mini-objetivos', { method: 'POST', cuerpo: { titulo: 'Algo' } });
  const id = creado.datos.id;

  const r = await m.pedir(`/api/mini-objetivos/${id}`, { method: 'PATCH', cuerpo: { titulo: 'Algo más', fecha: '2026-12-01', hecha: true } });
  assert.strictEqual(r.estado, 200);
  assert.deepStrictEqual(
    { titulo: r.datos.titulo, fecha: r.datos.fecha, hecha: r.datos.hecha },
    { titulo: 'Algo más', fecha: '2026-12-01', hecha: true },
  );

  const estado = await m.pedir('/api/estado');
  assert.deepStrictEqual(estado.datos.miniObjetivos[0], r.datos);
});

test('mini objetivos: una fecha imposible se guarda como null, sin romper', async (t) => {
  const m = await montar();
  t.after(m.cerrar);

  const creado = await m.pedir('/api/mini-objetivos', { method: 'POST', cuerpo: { titulo: 'Algo', fecha: '2026-02-30' } });
  assert.strictEqual(creado.datos.fecha, null);

  const r = await m.pedir(`/api/mini-objetivos/${creado.datos.id}`, { method: 'PATCH', cuerpo: { fecha: 'no-es-una-fecha' } });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.fecha, null);
});

test('mini objetivos: PATCH a un id que no existe da 400', async (t) => {
  const m = await montar();
  t.after(m.cerrar);

  const r = await m.pedir('/api/mini-objetivos/inexistente', { method: 'PATCH', cuerpo: { hecha: true } });
  assert.strictEqual(r.estado, 400);
});

test('mini objetivos: DELETE borra y el siguiente DELETE falla', async (t) => {
  const m = await montar();
  t.after(m.cerrar);

  const creado = await m.pedir('/api/mini-objetivos', { method: 'POST', cuerpo: { titulo: 'Algo' } });
  const id = creado.datos.id;

  const r = await m.pedir(`/api/mini-objetivos/${id}`, { method: 'DELETE' });
  assert.strictEqual(r.estado, 200);
  assert.strictEqual(r.datos.borradas, 1);

  const estado = await m.pedir('/api/estado');
  assert.deepStrictEqual(estado.datos.miniObjetivos, []);

  const otra = await m.pedir(`/api/mini-objetivos/${id}`, { method: 'DELETE' });
  assert.strictEqual(otra.estado, 400);
});

test('mini objetivos: un DELETE al mismo id que una tarea no la toca', async (t) => {
  const m = await montar();
  t.after(m.cerrar);

  const tarea = await m.pedir('/api/tareas', { method: 'POST', cuerpo: { titulo: 'Tarea normal', tipo: 'lectura' } });
  assert.strictEqual(tarea.estado, 201);

  const mini = await m.pedir('/api/mini-objetivos', { method: 'POST', cuerpo: { titulo: 'Objetivo suelto' } });
  const borrado = await m.pedir(`/api/mini-objetivos/${mini.datos.id}`, { method: 'DELETE' });
  assert.strictEqual(borrado.datos.borradas, 1);

  const estado = await m.pedir('/api/estado');
  assert.strictEqual(estado.datos.tareas.length, 1);
  assert.strictEqual(estado.datos.tareas[0].id, tarea.datos.id);
  assert.deepStrictEqual(estado.datos.miniObjetivos, []);
});