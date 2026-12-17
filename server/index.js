'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const { crearServidor } = require('./app');
const feeds = require('./feeds');
const avisos = require('./avisos');
const instantanea = require('./instantanea');
const { esSea, dirDatosUsuario } = require('./sea');

const empaquetado = esSea();
const dirRaiz = empaquetado ? dirDatosUsuario() : path.resolve(__dirname, '..');
const dirDatos = empaquetado ? dirRaiz : path.join(dirRaiz, 'data');
const dirCache = path.join(dirDatos, 'cache');
const rutaLog = path.join(dirDatos, 'app.log');
const LIMITE_LOG = 512 * 1024;

const argumentos = new Set(process.argv.slice(2));
// En ejecutable empaquetado (doble clic) se abre la ventana por defecto.
const quiereLanzar = argumentos.has('--launch') || (empaquetado && !argumentos.has('--server') && !argumentos.has('--refrescar') && !argumentos.has('--instantanea') && !argumentos.has('--token'));
const soloRefresco = argumentos.has('--refrescar');
const soloInstantanea = argumentos.has('--instantanea');
const soloToken = argumentos.has('--token');

function registrar(mensaje) {
  const linea = `${new Date().toISOString()} ${mensaje}\n`;
  try {
    fs.mkdirSync(dirDatos, { recursive: true });
    if (fs.existsSync(rutaLog) && fs.statSync(rutaLog).size > LIMITE_LOG) {
      fs.renameSync(rutaLog, `${rutaLog}.1`);
    }
    fs.appendFileSync(rutaLog, linea, 'utf8');
  } catch {
    /* si el log no se puede escribir, la app sigue funcionando */
  }
}

/** ¿Hay ya otra instancia escuchando en este puerto? */
function puertoOcupado(puerto) {
  return new Promise((resolver) => {
    const req = http.get({ host: '127.0.0.1', port: puerto, path: '/api/salud', timeout: 1500 }, (res) => {
      res.resume();
      resolver(res.statusCode === 200);
    });
    req.on('error', () => resolver(false));
    req.on('timeout', () => {
      req.destroy();
      resolver(false);
    });
  });
}

function esperarSalud(puerto, intentos = 40) {
  return new Promise((resolver) => {
    const probar = (quedan) => {
      const req = http.get({ host: '127.0.0.1', port: puerto, path: '/api/salud', timeout: 1000 }, (res) => {
        res.resume();
        if (res.statusCode === 200) resolver(true);
        else if (quedan > 0) setTimeout(() => probar(quedan - 1), 250);
        else resolver(false);
      });
      req.on('error', () => {
        if (quedan > 0) setTimeout(() => probar(quedan - 1), 250);
        else resolver(false);
      });
      req.on('timeout', () => {
        req.destroy();
        if (quedan > 0) setTimeout(() => probar(quedan - 1), 250);
        else resolver(false);
      });
    };
    probar(intentos);
  });
}

/** Abre la ventana de la app. Funciona en Windows, macOS y Linux. */
function abrirVentana(config) {
  const url = `http://localhost:${config.puerto}/`;
  const navegador = config.navegador && fs.existsSync(config.navegador) ? config.navegador : '';
  const opciones = { detached: true, stdio: 'ignore', windowsHide: true };

  function lanzar(comando, args, descripcion) {
    registrar(`${descripcion}: ${comando} ${args.join(' ')}`);
    try {
      const proceso = spawn(comando, args, opciones);
      // En Linux xdg-open puede no estar instalado: un error aquí no debe matar el servidor.
      proceso.on('error', (error) => {
        registrar(`no se pudo abrir la ventana (${error.message}); abre ${url}`);
        console.log(`No se pudo abrir la ventana. Abre manualmente: ${url}`);
      });
      proceso.unref();
    } catch (error) {
      registrar(`no se pudo abrir la ventana (${error.message}); abre ${url}`);
      console.log(`No se pudo abrir la ventana. Abre manualmente: ${url}`);
    }
  }

  if (!navegador || config.modoVentana === 'navegador') {
    registrar(`abriendo en el navegador por defecto: ${url}`);
    if (process.platform === 'win32') {
      lanzar('cmd', ['/c', 'start', '', url], 'abriendo con el navegador de Windows');
    } else if (process.platform === 'darwin') {
      lanzar('open', [url], 'abriendo con el navegador de macOS');
    } else {
      lanzar('xdg-open', [url], 'abriendo con el navegador de Linux');
    }
    return;
  }

  const args = config.modoVentana === 'app' ? [`--app=${url}`, '--window-size=1280,860'] : [url];
  lanzar(navegador, args, 'abriendo ventana de app');
}

async function principal() {
  fs.mkdirSync(dirCache, { recursive: true });
  const configInicial = feeds.cargarConfig(path.join(dirDatos, 'config.json'));
  const puerto = Number(configInicial.puerto) || 4271;

  // Genera (o muestra) el token que protege la instantánea de /movil. Escribe
  // config.json pero no toca un servidor ya arrancado: hay que reiniciarlo.
  if (soloToken) {
    const rutaConfig = path.join(dirDatos, 'config.json');
    const config = feeds.cargarConfig(rutaConfig);
    if (!config.tokenAcceso) {
      config.tokenAcceso = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(rutaConfig, JSON.stringify(config, null, 2), 'utf8');
    }
    // Solo el token por stdout; el aviso por stderr para no ensuciar una
    // posible captura con `--token > fichero`.
    console.error('Token de acceso (guardado en config.json):');
    console.log(config.tokenAcceso);
    process.exit(0);
  }

  // Genera la instantánea (HTML + .ics) para publicarla o pasarla al móvil.
  if (soloInstantanea) {
    const servidorInst = crearServidor({ dirRaiz, dirDatos, dirCache, log: registrar });
    await servidorInst.refrescar('instantanea').catch((error) => registrar(`refresco para la instantánea: ${error.message}`));
    const resultado = instantanea.publicar({
      dirPublic: path.join(dirRaiz, 'public'),
      datos: servidorInst.estadoCompleto(),
      dirSalida: path.join(dirDatos, 'instantanea'),
    });
    registrar(`instantánea generada: ${resultado.rutaHtml} (${resultado.bytesHtml} B) + ${resultado.rutaIcs}`);
    console.log(JSON.stringify(resultado, null, 2));
    process.exit(0);
  }

  if (await puertoOcupado(puerto)) {
    const mensaje = `Ya hay UniCalender escuchando en http://localhost:${puerto}; no se ha iniciado otra instancia.`;
    registrar(mensaje);
    console.log(mensaje);
    if (quiereLanzar) abrirVentana(configInicial);
    process.exit(0);
  }

  const servidor = crearServidor({ dirRaiz, dirDatos, dirCache, log: registrar });
  const config = servidor.configActual();

  servidor.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      registrar(`el puerto ${config.puerto} ya está ocupado por otra cosa; no se puede arrancar`);
      process.exit(1);
    }
    registrar(`error del servidor: ${error.message}`);
  });

  await new Promise((resolver, rechazar) => {
    servidor.once('listening', resolver);
    servidor.once('error', rechazar);
    servidor.listen(config.puerto, '127.0.0.1');
  });
  registrar(`servidor escuchando en http://localhost:${config.puerto} (pid ${process.pid})`);

  if (soloRefresco) {
    const resultado = await servidor.refrescar('cli');
    registrar(`refresco manual: ${resultado.eventos.length} eventos`);
    console.log(JSON.stringify({ eventos: resultado.eventos.length, fuentes: resultado.fuentes }, null, 2));
    process.exit(0);
  }

  // El primer refresco no bloquea: la ventana abre enseguida con lo que haya.
  servidor.refrescar('arranque').catch((error) => registrar(`refresco de arranque: ${error.message}`));

  const periodo = Math.max(5, Number(config.refrescoMinutos) || 30) * 60000;
  const temporizador = setInterval(() => {
    servidor.refrescar('periodico').catch((error) => registrar(`refresco periodico: ${error.message}`));
  }, periodo);
  temporizador.unref();

  // --- avisos por hora ------------------------------------------------------
  // Al encender el ordenador y cada hora, si hay tareas sin hacer o una clase
  // proxima, sale una notificacion de Windows. Nunca mas de una por hora.
  const avisar = (motivo) => {
    const pendientes = servidor.store.listarTareas();
    const guardados = feeds.leerEventosGuardados(dirCache);
    avisos.revisarYNotificar({
      dirDatos,
      zona: config.zona,
      tareas: pendientes,
      eventos: guardados.eventos,
      log: registrar,
    });
  };
  avisar('arranque');

  const horaMs = 60 * 60 * 1000;
  const hastaSiguienteHora = () => {
    const ahora = new Date();
    return (60 - ahora.getMinutes()) * 60000 - ahora.getSeconds() * 1000 - ahora.getMilliseconds() + 1000;
  };
  const temporizadorAvisos = setInterval(() => avisar('hora'), horaMs);
  temporizadorAvisos.unref();
  const primerAviso = setTimeout(() => avisar('hora'), hastaSiguienteHora());
  primerAviso.unref();

  if (quiereLanzar) {
    const lista = await esperarSalud(config.puerto);
    if (lista) {
      abrirVentana(config);
      registrar('ventana abierta');
    } else {
      registrar('el servidor tardó demasiado en responder; no se abre ventana');
    }
  }

  const apagar = (senal) => {
    registrar(`apagando por ${senal}`);
    servidor.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', () => apagar('SIGINT'));
  process.on('SIGTERM', () => apagar('SIGTERM'));
}

principal().catch((error) => {
  registrar(`FALLO GRAVE: ${error.stack || error.message}`);
  console.error(error);
  process.exit(1);
});
