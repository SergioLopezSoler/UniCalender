#!/usr/bin/env node
'use strict';

/**
 * Asistente de configuración inicial.
 *
 * Crea data/config.json a partir de las respuestas del usuario o de un fichero
 * de configuración existente. No sobrescribe nada sin preguntar.
 */

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const raiz = path.resolve(__dirname, '..');
const rutaConfig = path.join(raiz, 'data', 'config.json');
const rutaEjemplo = path.join(raiz, 'config.example.json');

function leer(prompt) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolver) => rl.question(prompt, (respuesta) => {
    rl.close();
    resolver(respuesta.trim());
  }));
}

async function main() {
  fs.mkdirSync(path.dirname(rutaConfig), { recursive: true });

  if (process.argv.includes('--yes')) {
    const config = JSON.parse(fs.readFileSync(rutaEjemplo, 'utf8'));
    fs.writeFileSync(rutaConfig, JSON.stringify(config, null, 2), 'utf8');
    console.log('Configuracion por defecto guardada en data/config.json');
    return;
  }

  if (fs.existsSync(rutaConfig)) {
    const respuesta = await leer(`Ya existe ${path.relative(raiz, rutaConfig)}. ¿Sobrescribir? [s/N] `);
    if (!/^s/i.test(respuesta)) {
      console.log('No se ha cambiado nada.');
      return;
    }
  }

  const base = JSON.parse(fs.readFileSync(rutaEjemplo, 'utf8'));
  const nombre = await leer('Nombre de la institución (ENTER para dejarlo genérico): ');
  const puerto = await leer(`Puerto [${base.puerto}]: `);
  const zona = await leer(`Zona horaria [${base.zona}]: `);
  const horas = await leer(`Meta de horas de estudio por semana [${base.metaHorasSemana}]: `);
  const ualUrl = await leer('URL pública de horario iCal (ENTER para no usarla): ');
  const googleUrl = await leer('URL de Google Calendar iCal (ENTER para no usarla): ');

  const config = {
    ...base,
    ...(nombre ? { institucion: nombre } : {}),
    puerto: Number(puerto) || base.puerto,
    zona: zona || base.zona,
    metaHorasSemana: Number(horas) || base.metaHorasSemana,
    ualUrl,
    googleIcalUrl: googleUrl,
  };

  fs.writeFileSync(rutaConfig, JSON.stringify(config, null, 2), 'utf8');
  console.log('');
  console.log('Configuración guardada. Ahora puedes arrancar con: npm start');
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
