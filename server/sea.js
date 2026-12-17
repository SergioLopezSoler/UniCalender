'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function moduloSea() {
  try {
    return require('node:sea');
  } catch {
    return null;
  }
}

function esSea() {
  const sea = moduloSea();
  return Boolean(sea && typeof sea.isSea === 'function' && sea.isSea());
}

function leerAsset(nombre, encoding) {
  const sea = moduloSea();
  if (!sea || !esSea()) return null;
  try {
    return sea.getAsset(nombre, encoding);
  } catch {
    return null;
  }
}

function leerAssetTexto(nombre) {
  const valor = leerAsset(nombre, 'utf8');
  return typeof valor === 'string' ? valor : null;
}

function leerAssetBuffer(nombre) {
  const valor = leerAsset(nombre);
  if (valor instanceof ArrayBuffer) return Buffer.from(valor);
  if (Buffer.isBuffer(valor)) return valor;
  return null;
}

/** Carpeta donde se guardan datos/config cuando corre como ejecutable. */
function dirDatosUsuario(nombreApp = 'UniCalender') {
  if (process.env.UNICALENDER_DATA_DIR) return path.resolve(process.env.UNICALENDER_DATA_DIR);

  // Modo portable: si existe una carpeta "data" junto al ejecutable, úsala.
  const juntoAlExe = path.join(path.dirname(process.execPath), 'data');
  try {
    if (fs.existsSync(juntoAlExe) && fs.statSync(juntoAlExe).isDirectory()) return juntoAlExe;
  } catch {
    /* ignorar y usar la ruta estándar */
  }

  if (process.platform === 'win32') {
    const base = process.env.APPDATA || path.join(process.env.USERPROFILE || os.homedir(), 'AppData', 'Roaming');
    return path.join(base, nombreApp);
  }
  if (process.platform === 'darwin') {
    return path.join(process.env.HOME || os.homedir(), 'Library', 'Application Support', nombreApp);
  }
  const base = process.env.XDG_DATA_HOME || path.join(process.env.HOME || os.homedir(), '.local', 'share');
  return path.join(base, 'unicalender');
}

module.exports = { esSea, leerAssetTexto, leerAssetBuffer, dirDatosUsuario };
