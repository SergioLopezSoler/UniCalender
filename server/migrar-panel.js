'use strict';

// Migración única: pasa las tareas pendientes del domingo 29 de noviembre al
// panel de asignaturas. Se ejecuta con el servidor parado para que no haya otra
// copia en memoria que sobrescriba state.json:
//   node server/migrar-panel.js

const path = require('node:path');
const { Store } = require('./store');

const dia = '2026-11-29';
const store = new Store(path.join(__dirname, '..', 'data')).inicializar();

const grupos = new Map();
for (const t of store.estado.tareas) {
  if (t.fecha !== dia || t.hecha) continue;
  const id = t.asignaturaId || '';
  if (!grupos.has(id)) grupos.set(id, []);
  grupos.get(id).push(t);
}

const resumen = {};
let total = 0;
for (const [id, ts] of grupos) {
  ts.sort((a, b) =>
    (Number(b.prioridad) || 3) - (Number(a.prioridad) || 3) ||
    (b.duracionMin || 90) - (a.duracionMin || 90) ||
    String(a.titulo || '').localeCompare(String(b.titulo || '')),
  );
  const corte = Math.ceil(ts.length / 2);
  ts.forEach((t, i) => {
    t.enPanel = true;
    t.panelFila = i < corte ? 1 : 2;
    t.fecha = null;
    t.hora = null;
  });
  resumen[id || 'sin asignatura'] = { fila1: corte, fila2: ts.length - corte };
  total += ts.length;
}

store.guardar();
console.log(JSON.stringify({ movidas: total, porAsignatura: resumen }, null, 2));
