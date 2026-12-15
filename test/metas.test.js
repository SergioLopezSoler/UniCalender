'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { Store } = require('../server/store');
const { crearServidor } = require('../server/app');
const feeds = require('../server/feeds');

function dirTemporal() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'unical-meta-'));
}

function storeNuevo() {
  return new Store(dirTemporal()).inicializar();
}

/** App completa con su propia carpeta data\, para probar la API de metas. */
async function montarApp() {
  const dirRaiz = fs.mkdtempSync(path.join(os.tmpdir(), 'unical-meta-app-'));
  const dirCache = path.join(dirRaiz, 'data', 'cache');
  fs.mkdirSync(dirCache, { recursive: true });
  fs.writeFileSync(
    path.join(dirRaiz, 'data', 'config.json'),
    JSON.stringify(feeds.configPorDefecto(), null, 2),
  );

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

  return { pedir, cerrar: () => new Promise((r) => app.close(r)) };
}

// --- store ----------------------------------------------------------------

test('crea una meta con sus cifras y una categoria valida', () => {
  const store = storeNuevo();
  const meta = store.crearMeta({
    titulo: 'Press banca',
    categoria: 'salud',
    unidad: 'kg',
    valorInicial: 60,
    valorMeta: 100,
    valorActual: 70,
    fin: '2027-01-31',
    notas: '3 dias por semana',
  });
  assert.ok(meta.id);
  assert.strictEqual(meta.titulo, 'Press banca');
  assert.strictEqual(meta.categoria, 'salud');
  assert.strictEqual(meta.unidad, 'kg');
  assert.strictEqual(meta.valorInicial, 60);
  assert.strictEqual(meta.valorMeta, 100);
  assert.strictEqual(meta.valorActual, 70);
  assert.strictEqual(meta.fin, '2027-01-31');
  assert.strictEqual(meta.conseguida, false);
  assert.strictEqual(store.listarMetas().length, 1);
});

test('una categoria inventada cae en "otro" y el titulo es obligatorio', () => {
  const store = storeNuevo();
  const meta = store.crearMeta({ titulo: 'Leer', categoria: 'deporte' });
  assert.strictEqual(meta.categoria, 'otro', 'una categoria desconocida no se cuela');
  assert.throws(() => store.crearMeta({ titulo: '   ' }), /necesita un t/i);
  assert.throws(() => store.crearMeta({}), /necesita un t/i);
});

test('sin valorActual la meta arranca en su valor inicial', () => {
  const store = storeNuevo();
  const meta = store.crearMeta({ titulo: 'Ahorrar', valorInicial: 500, valorMeta: 2000 });
  assert.strictEqual(meta.valorActual, 500);
});

test('una fecha invalida no se guarda como fin', () => {
  const store = storeNuevo();
  const meta = store.crearMeta({ titulo: 'Viaje', fin: '2027-02-30' });
  assert.strictEqual(meta.fin, null);
});

test('editar cambia solo lo que se envia', () => {
  const store = storeNuevo();
  const meta = store.crearMeta({ titulo: 'Correr', categoria: 'salud', unidad: 'km', valorInicial: 0, valorMeta: 21 });
  const cambiada = store.editarMeta(meta.id, { valorActual: 10, conseguida: true });
  assert.strictEqual(cambiada.valorActual, 10);
  assert.strictEqual(cambiada.conseguida, true);
  assert.strictEqual(cambiada.titulo, 'Correr', 'el titulo no se toca si no viene');
  assert.strictEqual(cambiada.unidad, 'km');
});

test('borrar quita la meta y editar o borrar algo que no existe avisa', () => {
  const store = storeNuevo();
  const meta = store.crearMeta({ titulo: 'Idiomas' });
  assert.deepStrictEqual(store.borrarMeta(meta.id), { borradas: 1 });
  assert.deepStrictEqual(store.listarMetas(), []);
  assert.throws(() => store.borrarMeta('no-existe'), /No existe/);
  assert.throws(() => store.editarMeta('no-existe', { titulo: 'X' }), /No existe/);
});

test('las metas sobreviven a cerrar y reabrir el Store', () => {
  const dir = dirTemporal();
  const a = new Store(dir).inicializar();
  a.crearMeta({ titulo: 'Maraton', categoria: 'salud', unidad: 'km', valorInicial: 0, valorMeta: 42, valorActual: 12 });

  const b = new Store(dir).inicializar();
  const metas = b.listarMetas();
  assert.strictEqual(metas.length, 1);
  assert.strictEqual(metas[0].titulo, 'Maraton');
  assert.strictEqual(metas[0].valorActual, 12);
});

test('exportar e importar conserva las metas', () => {
  const a = storeNuevo();
  a.crearMeta({ titulo: 'Presupuesto', categoria: 'personal', unidad: 'euros', valorInicial: 0, valorMeta: 1000, valorActual: 250 });
  const copia = a.exportar();

  const b = storeNuevo();
  const r = b.importar(copia);
  const metas = b.listarMetas();
  assert.strictEqual(r.metas, 1);
  assert.strictEqual(metas.length, 1);
  assert.strictEqual(metas[0].titulo, 'Presupuesto');
  assert.strictEqual(metas[0].valorActual, 250);
});

// --- API ------------------------------------------------------------------

test('POST /api/metas crea la meta y GET /api/estado la incluye', async (t) => {
  const m = await montarApp();
  t.after(m.cerrar);

  const creada = await m.pedir('/api/metas', {
    method: 'POST',
    cuerpo: { titulo: 'Media maraton', categoria: 'salud', unidad: 'km', valorInicial: 0, valorMeta: 21, valorActual: 5 },
  });
  assert.strictEqual(creada.estado, 201);
  assert.strictEqual(creada.datos.titulo, 'Media maraton');
  assert.strictEqual(creada.datos.valorActual, 5);

  const estado = await m.pedir('/api/estado');
  assert.strictEqual(estado.estado, 200);
  assert.strictEqual(estado.datos.metas.length, 1);
  assert.strictEqual(estado.datos.metas[0].id, creada.datos.id);
});

test('POST /api/metas sin titulo responde 400, no 500', async (t) => {
  const m = await montarApp();
  t.after(m.cerrar);

  const r = await m.pedir('/api/metas', { method: 'POST', cuerpo: { titulo: '   ' } });
  assert.strictEqual(r.estado, 400);
  assert.match(r.datos.error, /necesita un t/i);
});

test('PATCH /api/metas/:id edita y lo deja persistido', async (t) => {
  const m = await montarApp();
  t.after(m.cerrar);

  const creada = await m.pedir('/api/metas', { method: 'POST', cuerpo: { titulo: 'Leer', valorInicial: 0, valorMeta: 12 } });
  const editada = await m.pedir(`/api/metas/${encodeURIComponent(creada.datos.id)}`, {
    method: 'PATCH',
    cuerpo: { valorActual: 4, conseguida: true },
  });
  assert.strictEqual(editada.estado, 200);
  assert.strictEqual(editada.datos.valorActual, 4);
  assert.strictEqual(editada.datos.conseguida, true);

  const estado = await m.pedir('/api/estado');
  assert.strictEqual(estado.datos.metas[0].valorActual, 4);
  assert.strictEqual(estado.datos.metas[0].conseguida, true);
});

test('DELETE /api/metas/:id borra la meta', async (t) => {
  const m = await montarApp();
  t.after(m.cerrar);

  const creada = await m.pedir('/api/metas', { method: 'POST', cuerpo: { titulo: 'Temporal' } });
  const borrada = await m.pedir(`/api/metas/${encodeURIComponent(creada.datos.id)}`, { method: 'DELETE' });
  assert.strictEqual(borrada.estado, 200);
  assert.deepStrictEqual(borrada.datos, { borradas: 1 });

  const estado = await m.pedir('/api/estado');
  assert.deepStrictEqual(estado.datos.metas, []);
});

test('borrar una meta que no existe responde 400', async (t) => {
  const m = await montarApp();
  t.after(m.cerrar);

  const r = await m.pedir('/api/metas/no-existe', { method: 'DELETE' });
  assert.strictEqual(r.estado, 400);
  assert.match(r.datos.error, /No existe/);
});
