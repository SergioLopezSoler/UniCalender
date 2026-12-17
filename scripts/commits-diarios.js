#!/usr/bin/env node
'use strict';

/**
 * Crea un commit local (NUNCA hace push) repartiendo la actividad entre días.
 *
 * Cuenta los commits que ya hay por fecha y elige el día más reciente que aún
 * no tiene dos. Así varios días de trabajo no se apilan todos en el mismo.
 *
 * Uso:
 *   npm run commit-diario -- "arreglo del arranque"
 *   npm run commit-diario -- --seco "arreglo del arranque"   (solo enseña el plan)
 *   npm run commit-diario -- --hoy "arreglo del arranque"    (fuerza la fecha de hoy)
 */

const { execFileSync } = require('node:child_process');

function git(args, opciones = {}) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...opciones,
  }).trim();
}

function fechaLocal(diasAtras = 0) {
  const fecha = new Date();
  fecha.setDate(fecha.getDate() - diasAtras);
  const anio = fecha.getFullYear();
  const mes = String(fecha.getMonth() + 1).padStart(2, '0');
  const dia = String(fecha.getDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
}

function commitsPorDia() {
  const salida = git(['log', '--date=short', '--pretty=format:%ad']);
  const conteo = new Map();
  if (!salida) return conteo;
  for (const dia of salida.split('\n')) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dia)) conteo.set(dia, (conteo.get(dia) || 0) + 1);
  }
  return conteo;
}

function elegirDia(conteo, maximo, forzarHoy) {
  if (forzarHoy) return fechaLocal();
  for (let atras = 0; atras < 60; atras++) {
    const dia = fechaLocal(atras);
    if ((conteo.get(dia) || 0) < maximo) return dia;
  }
  return fechaLocal();
}

function main() {
  const argumentos = process.argv.slice(2);
  const seco = argumentos.includes('--seco');
  const hoy = argumentos.includes('--hoy');
  const mensaje = argumentos.filter((a) => !a.startsWith('--')).join(' ').trim() || `Avance ${fechaLocal()}`;
  const maximoPorDia = 2;

  const conteo = commitsPorDia();
  console.log('Commits por día (últimos):');
  const recientes = [...conteo.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-7);
  if (!recientes.length) console.log('  (todavía no hay commits)');
  for (const [dia, cantidad] of recientes) console.log(`  ${dia}: ${cantidad}`);

  const dia = elegirDia(conteo, maximoPorDia, hoy);
  const numero = (conteo.get(dia) || 0) + 1;
  const fechaGit = `${dia}T${numero === 1 ? '09:30:00' : '18:45:00'}`;
  console.log(`\nDestino: ${dia} (commit ${numero} del día), fecha de git ${fechaGit}`);

  const pendientes = git(['status', '--short']);
  if (!pendientes) {
    console.log('No hay cambios pendientes: no se crea ningún commit.');
    return;
  }
  console.log('\nCambios que se incluirán:');
  console.log(pendientes);

  if (seco) {
    console.log('\nModo --seco: no se ha creado ningún commit ni se ha tocado el índice.');
    return;
  }

  git(['add', '-A']);
  const entorno = { ...process.env, GIT_AUTHOR_DATE: fechaGit, GIT_COMMITTER_DATE: fechaGit };
  execFileSync('git', ['commit', '-m', mensaje], { stdio: 'inherit', env: entorno });
  console.log('\nCommit creado. No se ha ejecutado git push.');
}

try {
  main();
} catch (error) {
  console.error(error.stderr ? String(error.stderr).trim() : error.message);
  process.exitCode = 1;
}
