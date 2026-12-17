'use strict';

// Construye una instantánea autocontenida para el móvil: un único HTML con el
// CSS y el JS dentro y los datos incrustados, de modo que se abre sin servidor y
// funciona sin conexión. La parte de solo lectura la activa la bandera
// window.__MODO_SOLO_LECTURA__ que lee public/app.js.

const fs = require('node:fs');
const path = require('node:path');
const { leerAssetTexto } = require('./sea');

const DIA_MS = 24 * 60 * 60 * 1000;

function escaparHtml(texto) {
  return String(texto ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function escaparTextoIcs(texto) {
  return String(texto ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** Fecha UTC en formato iCal: "20261008T140000Z". */
function selloIcs(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

/** Pliega una línea a 75 octetos como pide la RFC 5545, contando bytes UTF-8. */
function plegarIcs(linea) {
  if (Buffer.byteLength(linea, 'utf8') <= 75) return linea;
  const partes = [];
  let actual = '';
  let largo = 0;
  for (const caracter of linea) {
    const bytes = Buffer.byteLength(caracter, 'utf8');
    if (largo + bytes > 75) {
      partes.push(actual);
      actual = ' ';
      largo = 1;
    }
    actual += caracter;
    largo += bytes;
  }
  partes.push(actual);
  return partes.join('\r\n');
}

/**
 * HTML autocontenido a partir de public/index.html. Sustituye el enlace al CSS
 * por el CSS en línea y el <script> de app.js por los datos incrustados + la
 * bandera de solo lectura + el propio JS.
 */
function leerPublico(dirPublic, nombre) {
  try {
    return fs.readFileSync(path.join(dirPublic, nombre), 'utf8');
  } catch (error) {
    const embebido = leerAssetTexto(`public/${nombre}`);
    if (embebido !== null) return embebido;
    throw error;
  }
}

function generarHtml({ dirPublic, datos, titulo }) {
  const index = leerPublico(dirPublic, 'index.html');
  const css = leerPublico(dirPublic, 'styles.css');
  const js = leerPublico(dirPublic, 'app.js');

  // Las plantillas de app.js están llenas de `$`, así que las sustituciones van
  // con función: si no, String.replace interpretaría `$&`, `$1`, etc.
  const marcaEstilo = '<link rel="stylesheet" href="/styles.css">';
  const marcaDatos = '<script id="datos-iniciales" type="application/json"></script>';
  const marcaGuion = '<script src="/app.js"></script>';
  if (!index.includes(marcaEstilo) || !index.includes(marcaDatos) || !index.includes(marcaGuion)) {
    throw new Error('index.html cambió: no encuentro el enlace a styles.css, el hueco de datos o el <script> de app.js');
  }

  // El `<` se escapa para que ningún dato pueda cerrar el <script>.
  const json = JSON.stringify(datos).replace(/</g, '\\u003c');

  const salida = index
    .replace(marcaEstilo, () => `<style>\n${css}\n</style>`)
    .replace(marcaDatos, () => `<script id="datos-iniciales" type="application/json">${json}</script>`)
    .replace(
      marcaGuion,
      () => '<script>window.__MODO_SOLO_LECTURA__ = true;</script>\n' + `<script>\n${js}\n</script>`,
    );

  const tituloFinal = titulo
    ? salida.replace('<title>UniCalendario</title>', () => `<title>${escaparHtml(titulo)}</title>`)
    : salida;
  return tituloFinal;
}

/** Calendario iCal con los eventos de la instantánea (misma ventana que la app). */
function generarIcs(datos, { generado = new Date() } = {}) {
  const lineas = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//UniCalendario//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:UniCalendario',
  ];
  const stamp = selloIcs(generado.getTime());
  for (const ev of datos.eventos || []) {
    if (!ev.inicio) continue;
    lineas.push('BEGIN:VEVENT');
    lineas.push(`UID:${escaparTextoIcs(ev.uid ? `${ev.uid}@unicalendario` : `${ev.inicio}@unicalendario`)}`);
    lineas.push(`DTSTAMP:${stamp}`);
    lineas.push(`DTSTART:${selloIcs(ev.inicio)}`);
    lineas.push(`DTEND:${selloIcs(ev.fin || ev.inicio + 3600000)}`);
    lineas.push(`SUMMARY:${escaparTextoIcs(ev.titulo || '')}`);
    if (ev.lugar) lineas.push(`LOCATION:${escaparTextoIcs(ev.lugar)}`);
    lineas.push('END:VEVENT');
  }
  lineas.push('END:VCALENDAR');
  return lineas.map(plegarIcs).join('\r\n') + '\r\n';
}

/** Escribe la instantánea (index.html + .ics) en `dirSalida`. */
function publicar({ dirPublic, datos, dirSalida, ahora = Date.now() }) {
  fs.mkdirSync(dirSalida, { recursive: true });
  const html = generarHtml({ dirPublic, datos, titulo: 'UniCalendario · solo lectura' });
  const ics = generarIcs(datos, { generado: new Date(ahora) });
  const rutaHtml = path.join(dirSalida, 'index.html');
  const rutaIcs = path.join(dirSalida, 'unicalendario.ics');
  fs.writeFileSync(rutaHtml, html, 'utf8');
  fs.writeFileSync(rutaIcs, ics, 'utf8');
  return { dirSalida, rutaHtml, rutaIcs, bytesHtml: Buffer.byteLength(html), bytesIcs: Buffer.byteLength(ics) };
}

module.exports = { generarHtml, generarIcs, plegarIcs, escaparTextoIcs, selloIcs, publicar, DIA_MS };
