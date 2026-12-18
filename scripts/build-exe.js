#!/usr/bin/env node
'use strict';

/**
 * Construye UniCalender para Windows:
 *   - dist/UniCalender.Server.exe  (Node SEA, backend local con assets embebidos)
 *   - dist/UniCalender.exe         (host de escritorio WebView2)
 *
 * Requisitos: Node 20+, npx, y .NET 8 SDK (para el host de escritorio).
 *
 * Uso:
 *   node scripts/build-exe.js
 *   node scripts/build-exe.js --solo-servidor
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const raiz = path.resolve(__dirname, '..');
const dist = path.join(raiz, 'dist');
const tmp = path.join(dist, 'tmp-sea');
const soloServidor = process.argv.includes('--solo-servidor');
const serverOut = path.join(dist, 'UniCalender.Server.exe');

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

function dotnetBin() {
  if (process.env.DOTNET_ROOT) {
    const candidato = path.join(process.env.DOTNET_ROOT, process.platform === 'win32' ? 'dotnet.exe' : 'dotnet');
    if (fs.existsSync(candidato)) return candidato;
  }
  return 'dotnet';
}

function buildServidor() {
  fs.mkdirSync(tmp, { recursive: true });
  fs.mkdirSync(dist, { recursive: true });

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
  for (const nombre of [
    'index.html',
    'app.js',
    'styles.css',
    'manifest.webmanifest',
    'sw.js',
    'store-shared.js',
    'cloud.js',
    'cloud-adapter.js',
    'icon-192.png',
    'icon-512.png',
    'icon-maskable-512.png',
    'apple-touch-icon.png',
  ]) {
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
  fs.copyFileSync(process.execPath, serverOut);
  // Quitar la firma para poder inyectar (Windows); si falla, seguimos.
  try {
    run('signtool', ['remove', '/s', serverOut]);
  } catch {
    console.log('(signtool no disponible; se continúa sin quitar firma)');
  }

  const sentinel = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
  run(npx, [
    '--yes',
    'postject@1.0.0-alpha.6',
    serverOut,
    'NODE_SEA_BLOB',
    blob,
    '--sentinel-fuse',
    sentinel,
    '--overwrite',
  ]);

  const tamano = (fs.statSync(serverOut).size / 1024 / 1024).toFixed(1);
  console.log(`\nServidor listo: ${serverOut} (${tamano} MB)`);
}

function buildDesktop() {
  const dotnet = dotnetBin();
  const proyecto = path.join(raiz, 'desktop', 'UniCalender.Desktop.csproj');
  const publishDir = path.join(dist, 'desktop-publish');
  fs.mkdirSync(publishDir, { recursive: true });

  run(dotnet, [
    'publish',
    proyecto,
    '-c', 'Release',
    '-r', 'win-x64',
    '--self-contained', 'true',
    '-p:PublishSingleFile=true',
    '-p:IncludeNativeLibrariesForSelfExtract=true',
    '-p:EnableCompressionInSingleFile=true',
    '-o', publishDir,
  ]);

  const generado = path.join(publishDir, 'UniCalender.exe');
  const destino = path.join(dist, 'UniCalender.exe');
  if (!fs.existsSync(generado)) {
    throw new Error(`No se encontró el ejecutable de escritorio en ${generado}`);
  }
  fs.copyFileSync(generado, destino);

  // Limpiar publicación intermedia para no dejar ruido.
  fs.rmSync(publishDir, { recursive: true, force: true });

  const tamano = (fs.statSync(destino).size / 1024 / 1024).toFixed(1);
  console.log(`\nEscritorio listo: ${destino} (${tamano} MB)`);
}

function main() {
  if (process.platform !== 'win32') {
    console.error('Este script de build genera la app de Windows. Ejecútalo en Windows.');
    process.exit(1);
  }
  if (leerVersionNodeMayor() < 20) {
    console.error(`Se necesita Node 20+ para generar el ejecutable (detectado ${process.version}).`);
    process.exit(1);
  }

  buildServidor();
  if (!soloServidor) {
    buildDesktop();
  }

  console.log('\nListo. Archivos en dist/:');
  for (const nombre of ['UniCalender.exe', 'UniCalender.Server.exe']) {
    const p = path.join(dist, nombre);
    if (fs.existsSync(p)) console.log(` - ${nombre} (${(fs.statSync(p).size / 1024 / 1024).toFixed(1)} MB)`);
  }
  console.log('Datos del usuario: %APPDATA%\\UniCalender (o carpeta data\\ junto al exe para modo portable).');
}

main();
