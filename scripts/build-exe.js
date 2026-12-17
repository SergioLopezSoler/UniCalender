#!/usr/bin/env node
'use strict';

/**
 * Construye UniCalender.exe para Windows (Node SEA + assets embebidos).
 *
 * Requisitos de build: Node 20+ y npx disponible (descarga esbuild/postject).
 * No añade dependencias de runtime: el ejecutable lleva Node embebido.
 *
 * Uso:
 *   node scripts/build-exe.js
 *   node scripts/build-exe.js --out dist/UniCalender.exe
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const raiz = path.resolve(__dirname, '..');
const dist = path.join(raiz, 'dist');
const tmp = path.join(dist, 'tmp-sea');
const out = (() => {
  const i = process.argv.indexOf('--out');
  return i >= 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : path.join(dist, 'UniCalender.exe');
})();

function run(cmd, args, opts = {}) {
  console.log('>', [cmd, ...args].join(' '));
  const usarShell = opts.shell ?? (process.platform === 'win32' && /\.(cmd|bat)$/i.test(String(cmd)));
  if (usarShell) {
    const quoted = args.map((a) => `"${String(a).replace(/"/g, '""')}"`);
    execFileSync([cmd, ...quoted].join(' '), { stdio: 'inherit', cwd: raiz, ...opts, shell: true });
  } else {
    execFileSync(cmd, args, { stdio: 'inherit', cwd: raiz, ...opts, shell: false });
  }
}

function leerVersionNodeMayor() {
  const m = process.version.match(/^v(\d+)/);
  return m ? Number(m[1]) : 0;
}

function main() {
  if (process.platform !== 'win32') {
    console.error('Este script de build genera el .exe de Windows. Ejecútalo en Windows.');
    process.exit(1);
  }
  if (leerVersionNodeMayor() < 20) {
    console.error(`Se necesita Node 20+ para generar el ejecutable (detectado ${process.version}).`);
    process.exit(1);
  }

  fs.mkdirSync(tmp, { recursive: true });
  fs.mkdirSync(path.dirname(out), { recursive: true });

  const entrada = path.join(raiz, 'server', 'index.js');
  const bundle = path.join(tmp, 'bundle.cjs');
  const blob = path.join(tmp, 'sea-prep.blob');
  const configSea = path.join(tmp, 'sea-config.json');

  // 1) Empaquetar todo el servidor en un único CommonJS (sin dependencias externas).
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  run(npx, [
    '--yes',
    'esbuild@0.25.0',
    'server/index.js',
    '--bundle',
    '--platform=node',
    '--format=cjs',
    `--outfile=${bundle}`,
    '--log-level=warning',
  ]);

  // 2) Configuración SEA con los assets de la interfaz.
  const assets = {};
  for (const nombre of ['index.html', 'app.js', 'styles.css']) {
    assets[`public/${nombre}`] = path.join('public', nombre).replace(/\\/g, '/');
  }
  const config = {
    main: path.relative(raiz, bundle).replace(/\\/g, '/'),
    output: path.relative(raiz, blob).replace(/\\/g, '/'),
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false,
    assets,
  };
  fs.writeFileSync(configSea, JSON.stringify(config, null, 2), 'utf8');

  // 3) Generar el blob SEA.
  run(process.execPath, ['--experimental-sea-config', path.relative(raiz, configSea)]);

  // 4) Copiar el binario de Node y inyectar el blob.
  fs.copyFileSync(process.execPath, out);
  // Quitar la firma para poder inyectar (Windows); si falla, seguimos.
  try {
    run('signtool', ['remove', '/s', out]);
  } catch {
    console.log('(signtool no disponible; se continúa sin quitar firma)');
  }

  const sentinel = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
  run(npx, [
    '--yes',
    'postject@1.0.0-alpha.6',
    out,
    'NODE_SEA_BLOB',
    blob,
    '--sentinel-fuse',
    sentinel,
    '--overwrite',
  ]);

  const tamano = (fs.statSync(out).size / 1024 / 1024).toFixed(1);
  console.log(`\nListo: ${out} (${tamano} MB)`);
  console.log('Datos del usuario: %APPDATA%\\UniCalender (o carpeta data\\ junto al exe para modo portable).');
}

main();
