'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const RUTA_TOAST = path.join(__dirname, 'toast.ps1');
const RUTA_MARCA = 'ultimo-aviso.json';

/** 'YYYY-MM-DD' en la zona de la app. */
function claveFecha(ms, zona) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

/**
 * 'YYYY-MM-DDTHH' en la zona de la app: sirve para avisar una vez por hora.
 * "en-CA" deja un espacio cuando la hora tiene un solo digito ("2026-09-28T 09"):
 * lo quitamos. Tambien acepta "2026-09-28, 09" segun el runtime; se normaliza.
 */
function claveHora(ms, zona) {
  const crudo = new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
  return crudo.replace(',', 'T').replace(/\s/g, '');
}

function horaYMinuto(ms, zona) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: zona, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
}

/**
 * Redacta el mensaje de la notificacion: que hay pendiente y donde pinchar.
 * Devuelve null si no hay nada que decir: sin tareas pendientes y sin clase
 * proxima no tiene sentido despertar al usuario.
 */
function textoPendientes({ tareas, eventos = [], zona, ahora = Date.now() }) {
  const hoy = claveFecha(ahora, zona);
  const pendientes = tareas
    .filter((t) => !t.hecha && t.fecha)
    .map((t) => (t.fecha < hoy ? 'atrasada' : t.fecha === hoy ? 'hoy' : null))
    .filter(Boolean);
  const paraHoy = pendientes.filter((x) => x === 'hoy').length;
  const atrasadas = pendientes.length - paraHoy;

  const marcoInicio = 30 * 60000;
  const marcoFin = 60 * 60000;
  const proximas = (eventos || [])
    .filter((e) => e.inicio >= ahora - marcoInicio && e.inicio <= ahora + marcoFin)
    .sort((a, b) => a.inicio - b.inicio);

  if (pendientes.length === 0 && proximas.length === 0) return null;

  const frases = [];
  const total = pendientes.length;
  if (total > 0) {
    const detalle = [paraHoy > 0 ? `${paraHoy} para hoy` : null, atrasadas > 0 ? `${atrasadas} atrasadas` : null].filter(Boolean).join(', ');
    frases.push(`Tienes ${total} tarea${total === 1 ? '' : 's'} sin hacer (${detalle}).`);
  }
  if (proximas.length > 0) {
    const siguiente = proximas[0];
    frases.push(`Clase a las ${horaYMinuto(siguiente.inicio, zona)}: ${siguiente.etiqueta || siguiente.titulo}.`);
  }
  frases.push('Hazlas o marcalas como hechas en la app.');
  return frases.join(' ');
}

/** Muestra el toast sin bloquear: no esperamos a que PowerShell termine. */
function mostrarToast(titulo, cuerpo, log = () => {}) {
  try {
    const hijo = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', RUTA_TOAST, '-Titulo', titulo, '-Cuerpo', cuerpo],
      { windowsHide: true, stdio: 'ignore' },
    );
    hijo.on('error', (error) => log(`aviso toast: no se pudo lanzar: ${error.message}`));
  } catch (error) {
    log(`aviso toast: ${error.message}`);
  }
}

/**
 * Comprueba si toca avisar ahora y, si hay algo pendiente, lo notifica.
 * Normalmente el servidor llama una vez por hora: no repetimos el mensaje en la
 * misma hora ni sacamos aviso vacio.
 *
 * @returns {string|null} el texto notificado, o null si no habia nada que decir.
 */
function revisarYNotificar({ dirDatos, zona, tareas, eventos, log = () => {}, ahora = Date.now() }) {
  const texto = textoPendientes({ tareas, eventos, zona, ahora });
  if (texto === null) return null;

  const rutaMarca = path.join(dirDatos, RUTA_MARCA);
  let ultimo = null;
  try {
    ultimo = JSON.parse(fs.readFileSync(rutaMarca, 'utf8')).hora;
  } catch {
    /* primer arranque o marca aun sin escribir */
  }
  const horaActual = claveHora(ahora, zona);
  if (ultimo === horaActual) return null;

  mostrarToast('UniCalendario', texto, log);
  try {
    fs.mkdirSync(dirDatos, { recursive: true });
    fs.writeFileSync(rutaMarca, JSON.stringify({ hora: horaActual }), 'utf8');
  } catch (error) {
    log(`aviso: no pude guardar la marca de hora: ${error.message}`);
  }
  log(`aviso (${horaActual}): ${texto}`);
  return texto;
}

module.exports = { claveFecha, claveHora, textoPendientes, revisarYNotificar, RUTA_MARCA };