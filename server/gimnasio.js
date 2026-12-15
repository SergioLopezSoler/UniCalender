'use strict';

/**
 * Horario de gimnasio.
 *
 * Vive en dos niveles, que es lo que permite "cambiarlo por semana":
 *
 *  - `plantilla`: lo que se repite todas las semanas, guardado por dia de la
 *    semana (1 = lunes ... 7 = domingo). Es lo que se cambia con el boton
 *    "aplicar a los dias seleccionados".
 *  - `semanas`: excepciones concretas, indexadas por la fecha del lunes de esa
 *    semana. Si un dia tiene aqui una lista, manda esa y se ignora la
 *    plantilla para ese dia. Es lo que pasa al pinchar una celda sin pulsar el
 *    boton: cambia solo esa semana.
 *
 * La rejilla son franjas fijas de 90 minutos desde las 08:30 hasta las 20:30
 * (ocho franjas). Solo se generan eventos de las franjas que el usuario ha
 * marcado, asi que el calendario no se llena de franjas vacias.
 */

const fs = require('fs');
const path = require('path');
const { zonificadaAUtc } = require('./ical');
const { escribirAtomico } = require('./store');

const NOMBRES_DIA = ['', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const INICIALES_DIA = ['', 'L', 'M', 'X', 'J', 'V', 'S', 'D'];
/* Magenta. Es el unico tono que no usa ninguna asignatura ni los estados de
 * asistencia (verde/rojo/ambar), asi que el bloque de gimnasio no se confunde
 * con ninguna clase ni con el verde de "asistida". */
const COLOR = '#e879f9';

/** Ventana por defecto: 08:30 -> 20:30 en franjas de 1 hora y media. */
const VENTANA_POR_DEFECTO = { inicio: '08:30', fin: '20:30', bloqueMin: 90 };

/** Cuanto hacia atras y hacia delante se generan eventos de gimnasio. El
 *  calendario necesita ver el presente y el curso que viene; mas alla de seis
 *  meses la plantilla ya dice lo mismo que cualquier semana. Hacia atras se
 *  cubren las 14 semanas de las estadisticas de constancia. */
const DIAS_ATRAS = 98;
const DIAS_ADELANTE = 182;

function aMinutos(hora) {
  const [h, m] = String(hora).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function aHora(minutos) {
  return `${String(Math.floor(minutos / 60)).padStart(2, '0')}:${String(minutos % 60).padStart(2, '0')}`;
}

function claveFecha(ms, zona) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

function partesDe(clave) {
  const [a, m, d] = clave.split('-').map(Number);
  return { anio: a, mes: m, dia: d };
}

/** 1 = lunes ... 7 = domingo, para que cuadre con la rejilla del cliente. */
function diaSemanaDe(clave) {
  const { anio, mes, dia } = partesDe(clave);
  const dow = new Date(Date.UTC(anio, mes - 1, dia)).getUTCDay();
  return dow === 0 ? 7 : dow;
}

function sumarDias(clave, dias) {
  const { anio, mes, dia } = partesDe(clave);
  const t = new Date(Date.UTC(anio, mes - 1, dia) + dias * 86400000);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

/** Clave de semana: la fecha del lunes. Cualquier dia de la semana cae en la
 *  misma clave, que es justo lo que hace falta para agrupar. */
function lunesDe(clave) {
  const dia = diaSemanaDe(clave);
  return sumarDias(clave, -(dia - 1));
}

/** Las franjas de la rejilla, ordenadas. Siempre empieza en `inicio` y la
 *  ultima tiene que caber antes que `fin`; si no cabe, no se inventa. */
function franjas(ventana = VENTANA_POR_DEFECTO) {
  const inicio = aMinutos(ventana.inicio);
  const fin = aMinutos(ventana.fin);
  const paso = Math.max(15, Math.min(240, Math.round(Number(ventana.bloqueMin) || 90)));
  const lista = [];
  for (let m = inicio; m + paso <= fin; m += paso) lista.push(aHora(m));
  return lista;
}

function normalizar(entrada) {
  const ventana = { ...VENTANA_POR_DEFECTO, ...(entrada && entrada.ventana) };
  const validas = new Set(franjas(ventana));
  const limpiar = (lista) =>
    [...new Set((Array.isArray(lista) ? lista : []).map(String))]
      .filter((h) => validas.has(h))
      .sort((a, b) => aMinutos(a) - aMinutos(b));

  const plantilla = {};
  for (const [dia, lista] of Object.entries((entrada && entrada.plantilla) || {})) {
    if (/^[1-7]$/.test(dia)) plantilla[dia] = limpiar(lista);
  }

  const semanas = {};
  for (const [semana, dias] of Object.entries((entrada && entrada.semanas) || {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(semana)) continue;
    const limpios = {};
    for (const [dia, lista] of Object.entries(dias || {})) {
      if (/^[1-7]$/.test(dia)) limpios[dia] = limpiar(lista);
    }
    if (Object.keys(limpios).length) semanas[semana] = limpios;
  }

  return { ventana, plantilla, semanas };
}

function leer(dirDatos) {
  const ruta = path.join(dirDatos, 'gimnasio.json');
  try {
    return normalizar(JSON.parse(fs.readFileSync(ruta, 'utf8')));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return normalizar(null);
    throw error;
  }
}

function guardar(dirDatos, config) {
  const limpio = normalizar(config);
  escribirAtomico(path.join(dirDatos, 'gimnasio.json'), JSON.stringify(limpio, null, 2));
  return limpio;
}

/** Franjas activas para un dia, teniendo en cuenta la plantilla y la semana. */
function patronDe(config, semana, dia) {
  const override = config.semanas[semana];
  if (override && Object.prototype.hasOwnProperty.call(override, String(dia))) return override[String(dia)];
  return config.plantilla[String(dia)] || [];
}

/** Las franjas que se muestran en la rejilla, marcadas y sin marcar. */
function rejilla(config, semana) {
  const lista = franjas(config.ventana);
  const dias = [];
  for (let dia = 1; dia <= 7; dia++) {
    const activas = new Set(patronDe(config, semana, dia));
    dias.push({
      dia,
      nombre: NOMBRES_DIA[dia],
      inicial: INICIALES_DIA[dia],
      fecha: sumarDias(semana, dia - 1),
      franjas: lista.map((h) => ({ hora: h, activa: activas.has(h) })),
    });
  }
  return { semana, franjas: lista, dias };
}

/** Alterna una franja en una semana concreta. No toca la plantilla. */
function alternar(config, semana, dia, franja) {
  const validas = franjas(config.ventana);
  if (!validas.includes(franja)) throw new Error(`La franja ${franja} no existe en la rejilla`);
  if (!/^[1-7]$/.test(String(dia))) throw new Error('Dia de la semana no valido');

  const siguiente = { ...config, semanas: { ...config.semanas } };
  const diasSemana = { ...(siguiente.semanas[semana] || {}) };
  const actual = new Set(patronDe(config, semana, dia));
  if (actual.has(franja)) actual.delete(franja);
  else actual.add(franja);
  const lista = [...actual].sort((a, b) => aMinutos(a) - aMinutos(b));

  // Si al final coincide con la plantilla, la excepcion sobra: se borra para
  // no dejar semanas "vacías de cambio" por ahi.
  const base = config.plantilla[String(dia)] || [];
  if (lista.length === base.length && lista.every((h, i) => h === base[i])) delete diasSemana[String(dia)];
  else diasSemana[String(dia)] = lista;

  if (Object.keys(diasSemana).length) siguiente.semanas[semana] = diasSemana;
  else delete siguiente.semanas[semana];
  return normalizar(siguiente);
}

/**
 * Quita una franja de gimnasio de una fecha concreta, sin tocar la plantilla: es
 * la excepcion opuesta a `alternar` pero explicita, para que el calendario
 * pueda ofrecer "quitar esta sesion".
 */
function quitar(config, fecha, franja) {
  const f = validarFranja(config, fecha, franja);
  return alternar(config, f.semana, f.dia, f.franja);
}

/** Resuelve una fecha a su semana y dia de la semana, y comprueba la franja. */
function validarFranja(config, fecha, franja) {
  const clave = String(fecha || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clave)) throw new Error('La fecha del gimnasio no es valida');
  const h = String(franja || '');
  if (!franjas(config.ventana).includes(h)) throw new Error(`La franja ${h} no existe en la rejilla`);
  return { clave, franja: h, semana: lunesDe(clave), dia: diaSemanaDe(clave) };
}

/**
 * Alterna una franja en la plantilla (todas las semanas). Si la franja estaba
 * en la plantilla, la quita; si no, la pone. No toca las excepciones semanales.
 */
function alternarPlantilla(config, dia, franja) {
  const validas = franjas(config.ventana);
  if (!validas.includes(franja)) throw new Error(`La franja ${franja} no existe en la rejilla`);
  if (!/^[1-7]$/.test(String(dia))) throw new Error('Dia de la semana no valido');

  const siguiente = { ...config, plantilla: { ...config.plantilla } };
  const actual = new Set(config.plantilla[String(dia)] || []);
  if (actual.has(franja)) actual.delete(franja);
  else actual.add(franja);
  const lista = [...actual].sort((a, b) => aMinutos(a) - aMinutos(b));
  if (lista.length) siguiente.plantilla[String(dia)] = lista;
  else delete siguiente.plantilla[String(dia)];
  return normalizar(siguiente);
}

/**
 * Mueve una sesion de gimnasio de una fecha a otra. Quita del origen y
 * pone en el destino, en las semanas que toque (pueden ser la misma).
 *
 * Si en el destino ya hay gimnasio a esa hora no hace nada y avisa: mover encima
 * seria tirar una sesion sin querer, y el calendario tiene que poder decirlo.
 */
function mover(config, origen, destino) {
  const a = validarFranja(config, origen && origen.fecha, origen && origen.franja);
  const b = validarFranja(config, destino && destino.fecha, destino && destino.franja);
  if (a.clave === b.clave && a.franja === b.franja) throw new Error('No se puede mover: el gimnasio ya esta ahi');
  if (patronDe(config, b.semana, b.dia).includes(b.franja)) {
    throw new Error(`No se puede mover: ya hay gimnasio el ${b.clave} a las ${b.franja}`);
  }
  // Se quita primero por si origen y destino caen en la misma semana y dia.
  return alternar(alternar(config, a.semana, a.dia, a.franja), b.semana, b.dia, b.franja);
}

/**
 * Convierte lo que has montado en la plantilla, para que se repita todas las
 * semanas. Los dias destino dejan de tener excepcion en esa semana.
 */
function aplicarADias(config, semana, diaOrigen, diasDestino) {
  const objetivo = [...new Set((diasDestino || []).map(String))].filter((d) => /^[1-7]$/.test(d));
  if (!objetivo.length) throw new Error('Selecciona al menos un dia');
  const patron = [...patronDe(config, semana, diaOrigen)];

  const siguiente = { ...config, plantilla: { ...config.plantilla }, semanas: { ...config.semanas } };
  for (const dia of objetivo) siguiente.plantilla[dia] = [...patron];

  const diasSemana = { ...(siguiente.semanas[semana] || {}) };
  for (const dia of objetivo) delete diasSemana[dia];
  if (Object.keys(diasSemana).length) siguiente.semanas[semana] = diasSemana;
  else delete siguiente.semanas[semana];
  return normalizar(siguiente);
}

/**
 * Eventos de gimnasio de una ventana de fechas, con la misma forma que los del
 * feed para que el cliente los pinte sin saber de donde vienen.
 */
function eventos(config, ahora, zona, diasAdelante = DIAS_ADELANTE) {
  const lista = [];
  const paso = Math.max(15, Math.round(Number(config.ventana.bloqueMin) || 90));
  const inicio = new Date(ahora - DIAS_ATRAS * 86400000);
  const fin = new Date(ahora + diasAdelante * 86400000);
  const hoyClave = claveFecha(ahora, zona);

  for (let clave = claveFecha(inicio, zona), guardia = 0; clave <= claveFecha(fin, zona) && guardia < 800; guardia++) {
    const semana = lunesDe(clave);
    const dia = diaSemanaDe(clave);
    for (const franja of patronDe(config, semana, dia)) {
      const { anio, mes, dia: d } = partesDe(clave);
      const [h, m] = franja.split(':').map(Number);
      const desde = zonificadaAUtc({ anio, mes, dia: d, hora: h, minuto: m }, zona);
      lista.push({
        uid: `gym-${clave}-${franja}`,
        titulo: 'Gimnasio',
        lugar: '',
        descripcion: '',
        inicio: desde,
        fin: desde + paso * 60000,
        todoElDia: false,
        recurrente: true,
        fuente: 'gimnasio',
        asignaturaId: null,
        color: COLOR,
        etiqueta: 'Gimnasio',
        tipo: 'gimnasio',
      });
    }
    clave = sumarDias(clave, 1);
  }
  lista.sort((a, b) => a.inicio - b.inicio);
  return { eventos: lista, hoy: hoyClave };
}

module.exports = {
  NOMBRES_DIA,
  INICIALES_DIA,
  COLOR,
  VENTANA_POR_DEFECTO,
  DIAS_ATRAS,
  DIAS_ADELANTE,
  aMinutos,
  aHora,
  claveFecha,
  diaSemanaDe,
  sumarDias,
  lunesDe,
  franjas,
  normalizar,
  leer,
  guardar,
  patronDe,
  rejilla,
  alternar,
  alternarPlantilla,
  quitar,
  mover,
  aplicarADias,
  eventos,
};
