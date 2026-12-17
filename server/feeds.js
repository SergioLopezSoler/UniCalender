'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { leerEventos, DIA_MS } = require('./ical');
const { escribirAtomico, leerJson } = require('./store');

const ZONA = 'Europe/Madrid';
const TIMEOUT_MS = 20000;
const VENTANA_ANTES_MS = 45 * DIA_MS;
const VENTANA_DESPUES_MS = 300 * DIA_MS;

// URL publica de horario en formato iCal (opcional). Ejemplo UAL:
// 'https://app.ual.es/api/academico/publico/alumnos/horarios/<ID>?grupos=...'
const UAL_URL = '';

// Lista de ejemplo (asignaturas del Grado en Ingenieria Informatica UAL, Plan 2015).
// Se exporta como referencia para tests/ejemplos, pero NO se carga por defecto.
const ASIGNATURAS_POR_DEFECTO = [
  { id: 'arq', nombre: 'Arquitectura de Computadores', corto: 'Arquitectura', semestre: 1, color: '#7c9cff' },
  { id: 'isw', nombre: 'Ingeniería del Software', corto: 'Ing. Software', semestre: 1, color: '#b388ff' },
  { id: 'si', nombre: 'Sistemas Inteligentes', corto: 'Sist. Inteligentes', semestre: 1, color: '#ff8fb1' },
  { id: 'eda1', nombre: 'Estructura de Datos y Algoritmos I', corto: 'EDA I', semestre: 1, color: '#4dd0e1' },
  { id: 'so', nombre: 'Sistemas Operativos', corto: 'Sistemas Oper.', semestre: 1, color: '#ffb74d' },
  { id: 'fi', nombre: 'Física para Informática', corto: 'Física', semestre: 1, color: '#ffd54f' },
  { id: 'pss', nombre: 'Programación de Servicios Software', corto: 'PSS', semestre: 2, color: '#a78bfa' },
  { id: 'pgp', nombre: 'Planificación y Gestión de Proyectos Informáticos', corto: 'PGPI', semestre: 2, color: '#f472b6' },
  { id: 'mp', nombre: 'Metodología de la Programación', corto: 'Met. Prog.', semestre: 2, color: '#34d399' },
  { id: 'est', nombre: 'Estadística', corto: 'Estadística', semestre: 2, color: '#2dd4bf' },
  { id: 'eda2', nombre: 'Estructura de Datos y Algoritmos II', corto: 'EDA II', semestre: 2, color: '#60a5fa' },
  { id: 'bd', nombre: 'Bases de Datos', corto: 'Bases de Datos', semestre: 2, color: '#fb923c' },
  { id: 'frd', nombre: 'Fundamentos de Redes de Computadores', corto: 'Redes', semestre: 2, color: '#a3e635' },
];

function configPorDefecto() {
  return {
    institucion: '',
    puerto: 4271,
    modoVentana: 'app',
    navegador: '',
    zona: ZONA,
    refrescoMinutos: 30,
    ualUrl: UAL_URL,
    googleIcalUrl: '',
    // Que asignaturas salen en el reparto de horas de Progreso. null = nunca se
    // ha tocado el selector, asi que salen todas las activas. Una lista (aunque
    // este vacia) es una eleccion guardada: [] significa "ninguna".
    horasAsignaturas: null,
    // Meta de horas de estudio a la semana que el usuario se propone.
    metaHorasSemana: 40,
    // Token largo que protege la instantanea de solo lectura servida en /movil.
    // Vacio = no configurado (solo accesible en localhost). Se genera con
    // `node server/index.js --token`.
    tokenAcceso: '',
    // Sin asignaturas por defecto: el usuario las crea desde la app.
    asignaturas: [],
  };
}

function cargarConfig(rutaConfig) {
  let config = null;
  try {
    config = leerJson(rutaConfig);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      // config.json corrupto: no lo pises, déjalo a un lado y arranca con el de por defecto.
      try {
        fs.renameSync(rutaConfig, `${rutaConfig}.roto-${Date.now()}`);
      } catch {
        /* nada que hacer */
      }
    }
    config = null;
  }
  const base = configPorDefecto();
  const mezclado = { ...base, ...(config || {}) };
  if (!Array.isArray(mezclado.asignaturas) || mezclado.asignaturas.length === 0) {
    mezclado.asignaturas = base.asignaturas;
  }
  // Cada asignatura necesita activo el flag aunque el config venga de una versión vieja.
  mezclado.asignaturas = mezclado.asignaturas.map((a) => ({ activa: true, ...a }));
  return mezclado;
}

/** Intenta descargar hasta `intentos` veces. El fallo tipico del refresco
 *  periodico es un socket reutilizado que el servidor ya cerro: ese se va solo
 *  con un intento nuevo. Un 400 no mejora con otro intento y se corta en seco. */
async function descargar(url, intentos = 3) {
  let ultimoError = null;
  for (let i = 0; i < intentos; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 1000 * i));
    try {
      const respuesta = await fetch(url, {
        headers: {
          'User-Agent': 'UniCalendario/1.0 (horario UAL + Google iCal)',
          // Sin esto, undici reutiliza un socket que el servidor ya ha cerrado por
          // su cuenta (el refresco va cada 30 min) y el siguiente falla en seco.
          Connection: 'close',
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!respuesta.ok) {
        const error = new Error(`HTTP ${respuesta.status} ${respuesta.statusText}`);
        // Un 500 transitorio del servidor si merece el segundo intento; un 404 no.
        error.reintentable = respuesta.status === 429 || respuesta.status >= 500;
        error.codigo = 'HTTP_' + respuesta.status;
        throw error;
      }
      return await respuesta.text();
    } catch (error) {
      ultimoError = error;
      const codigo = (error.cause && error.cause.code) || error.codigo || '';
      // Solo cortan sin reintentar los casos que no mejoran con otro intento:
      // un dominio que no existe, una conexion denegada, un DNS caido o un 4xx.
      const esRedPersistente = !codigo || ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(codigo);
      const esHttp = String(codigo).startsWith('HTTP_');
      if (esRedPersistente || (esHttp && !error.reintentable)) break;
    }
  }
  throw ultimoError;
}

/** Convierte el error crudo de Node en algo que el usuario entienda al leerlo. */
function describirError(error) {
  const causa = (error && error.cause) || {};
  if (!causa || !causa.code) return String((error && error.message) || 'error');
  const mapa = {
    ENOTFOUND: 'no se encuentra el servidor (revisa la conexión o la URL)',
    EAI_AGAIN: 'el DNS no responde; la red puede estar caída',
    ECONNREFUSED: 'el servidor rechaza la conexión',
    ECONNRESET: 'el servidor cortó la conexión a mitad de descarga',
    ETIMEDOUT: 'el servidor no responde (se agotó el tiempo de espera)',
    ERR_TLS_CERT_ALTNAME_INVALID: 'el certificado no cuadra con el dominio',
  };
  return mapa[causa.code] || `error de red ${causa.code}`;
}

function guardarIcs(dirCache, nombre, texto) {
  const ruta = path.join(dirCache, nombre);
  escribirAtomico(ruta, texto);
  return ruta;
}

/**
 * Descarga los feeds, filtra y guarda un único eventos.json.
 * Aunque una fuente falle, devuelve lo que haya podido leer: sin internet
 * la app sigue enseñando el último caché.
 */
async function refrescar(config, dirCache, ahora = Date.now()) {
  const ventanaDesde = ahora - VENTANA_ANTES_MS;
  const ventanaHasta = ahora + VENTANA_DESPUES_MS;
  const fuentes = {};
  const eventos = [];

  const ualActivo = config.asignaturas.filter((a) => a.activa);
  const porNombre = new Map(ualActivo.map((a) => [a.nombre, a]));

  const etiquetarUal = (leidos) => {
    const usados = [];
    for (const ev of leidos) {
      const asignatura = porNombre.get(ev.titulo.trim());
      if (!asignatura) continue;
      usados.push({
        ...ev,
        fuente: 'ual',
        asignaturaId: asignatura.id,
        color: asignatura.color,
        etiqueta: asignatura.corto,
        tipo: ev.lugar.toUpperCase().includes('LABORATORIO') ? 'laboratorio' : 'clase',
      });
    }
    return usados;
  };

  const etiquetarGoogle = (leidos) =>
    leidos.map((ev) => ({
      ...ev,
      fuente: 'google',
      asignaturaId: null,
      color: '#8892b0',
      etiqueta: 'Google',
      tipo: 'evento',
    }));

  // --- horario (opcional) ---------------------------------------------------
  if (config.ualUrl) {
    try {
      const texto = await descargar(config.ualUrl);
      guardarIcs(dirCache, 'ual.ics', texto);
      const leidos = leerEventos(texto, { zona: config.zona, desdeMs: ventanaDesde, hastaMs: ventanaHasta });
      const usados = etiquetarUal(leidos);
      eventos.push(...usados);
      fuentes.ual = { ok: true, leidos: leidos.length, usados: usados.length, error: null };
    } catch (error) {
      const usados = etiquetarUal(leerCache(dirCache, 'ual.ics', config, ventanaDesde, ventanaHasta));
      eventos.push(...usados);
      fuentes.ual = {
        ok: false,
        leidos: usados.length,
        usados: usados.length,
        error: `No se pudo descargar el horario: ${describirError(error)}. Se usa la copia en caché.`,
      };
    }
  } else {
    // Sin URL no hay nada que descargar: no es un error, es una fuente opcional.
    fuentes.ual = { ok: true, leidos: 0, usados: 0, error: null, sinConfigurar: true };
  }

  // --- Google Calendar ------------------------------------------------------
  if (config.googleIcalUrl) {
    try {
      const texto = await descargar(config.googleIcalUrl);
      guardarIcs(dirCache, 'google.ics', texto);
      const leidos = leerEventos(texto, { zona: config.zona, desdeMs: ventanaDesde, hastaMs: ventanaHasta });
      const usados = etiquetarGoogle(leidos);
      eventos.push(...usados);
      fuentes.google = { ok: true, leidos: leidos.length, usados: usados.length, error: null };
    } catch (error) {
      const usados = etiquetarGoogle(leerCache(dirCache, 'google.ics', config, ventanaDesde, ventanaHasta));
      eventos.push(...usados);
      // El mensaje de error de fetch puede incluir la URL, y esa URL es el
      // enlace privado del calendario. Aqui solo se dice que ha fallado.
      fuentes.google = {
        ok: false,
        leidos: usados.length,
        usados: usados.length,
        error: `No se pudo leer Google Calendar. Se usa la copia en caché. (${error.name})`,
      };
    }
  } else {
    fuentes.google = { ok: true, leidos: 0, usados: 0, error: null, sinConfigurar: true };
  }

  eventos.sort((a, b) => a.inicio - b.inicio);

  // El feed de la UAL solo devuelve hacia delante: si refrescar sobreescribiese
  // con lo nuevo, las clases de ayer desaparecerian del cache y con ellas su
  // asistencia marcada, que colgaria de un uid que ya no existe. Se fusiona con
  // lo ya guardado: los eventos pasados que la fuente ya no repite se conservan
  // (el futuro, en cambio, se decide siempre con el feed fresco).
  const previos = leerEventosGuardados(dirCache).eventos;
  const porUid = new Set(eventos.map((ev) => ev.uid));
  for (const ev of previos) {
    if (porUid.has(ev.uid)) continue;
    if (ev.inicio >= ahora) continue;
    eventos.push(ev);
    porUid.add(ev.uid);
  }
  eventos.sort((a, b) => a.inicio - b.inicio);

  const resultado = {
    generado: new Date(ahora).toISOString(),
    ventana: { desde: new Date(ventanaDesde).toISOString(), hasta: new Date(ventanaHasta).toISOString() },
    fuentes,
    eventos,
  };

  escribirAtomico(path.join(dirCache, 'eventos.json'), JSON.stringify(resultado));
  return resultado;
}

function leerCache(dirCache, nombre, config, desde, hasta) {
  try {
    return leerEventos(fs.readFileSync(path.join(dirCache, nombre), 'utf8'), {
      zona: config.zona,
      desdeMs: desde,
      hastaMs: hasta,
    });
  } catch {
    return [];
  }
}

function leerEventosGuardados(dirCache) {
  const ruta = path.join(dirCache, 'eventos.json');
  try {
    const datos = JSON.parse(fs.readFileSync(ruta, 'utf8'));
    if (!Array.isArray(datos.eventos)) datos.eventos = [];
    return datos;
  } catch {
    return { generado: null, ventana: null, fuentes: {}, eventos: [] };
  }
}

module.exports = {
  ASIGNATURAS_POR_DEFECTO,
  UAL_URL,
  cargarConfig,
  configPorDefecto,
  refrescar,
  leerEventosGuardados,
};
