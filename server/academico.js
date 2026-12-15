'use strict';

// Lo academico que no cabe en state.json: asistencia a las clases, notas con
// criterios de evaluacion y la lista de eventos que el usuario ha escondido.
//
// Todo se guarda en ficheros sueltos al lado de state.json, igual que el
// gimnasio, para que importar o borrar el estado de tareas no se lleve por
// delante las notas de la carrera.

const fs = require('node:fs');
const path = require('node:path');

const { escribirAtomico, idAleatorio, prioridadValida } = require('./store');

const VERSION = 1;

/* ----------------------------------------------------------------- lectura */

function leerJson(ruta, porDefecto) {
  try {
    const datos = JSON.parse(fs.readFileSync(ruta, 'utf8'));
    return datos && typeof datos === 'object' ? datos : porDefecto;
  } catch {
    // Un fichero corrupto no puede dejar la app sin arrancar: se empieza de cero
    // y el original se aparta para poder mirarlo.
    try {
      if (fs.existsSync(ruta)) fs.renameSync(ruta, `${ruta}.roto-${Date.now()}`);
    } catch {
      /* nada que hacer */
    }
    return porDefecto;
  }
}

function escribirJson(ruta, datos) {
  escribirAtomico(ruta, JSON.stringify(datos, null, 2));
}

/* -------------------------------------------------------------- asistencia */

// Una clase a la que has ido esta en verde, a la que no has ido en rojo, y a la
// que no has ido pero ya has recuperado en amarillo. Sin marcar no cuenta.
const ESTADOS = ['si', 'no', 'recuperada'];

function rutaAsistencia(dirDatos) {
  return path.join(dirDatos, 'asistencia.json');
}

function asistenciaVacia() {
  return { version: VERSION, clases: {} };
}

/** Asistencias por uid de evento. Cada clase puede tener ademas una prioridad
 *  propia (las estrellas del bloque), que es independiente de la asistencia. */
function leerAsistencia(dirDatos) {
  const datos = leerJson(rutaAsistencia(dirDatos), asistenciaVacia());
  if (!datos.clases || typeof datos.clases !== 'object') datos.clases = {};
  return datos;
}

function guardarAsistencia(dirDatos, datos) {
  escribirJson(rutaAsistencia(dirDatos), datos);
  return datos;
}

function estadoDe(datos, uid) {
  const registro = datos.clases[uid];
  if (!registro) return { estado: null, prioridad: 3, nota: '' };
  return {
    estado: ESTADOS.includes(registro.estado) ? registro.estado : null,
    prioridad: prioridadValida(registro.prioridad, 3),
    nota: typeof registro.nota === 'string' ? registro.nota : '',
  };
}

/** Marca la asistencia de una clase. Volver a marcar lo mismo quita la marca:
 *  si te equivocas al pinchar, el segundo toque lo deja como estaba. */
function marcarAsistencia(datos, uid, estado) {
  const limpio = estado === 'si' || estado === 'no' || estado === 'recuperada' ? estado : null;
  const antes = datos.clases[uid] || null;
  if (limpio === null) {
    delete datos.clases[uid];
    return { uid, estado: null, quitada: antes !== null };
  }
  if (antes && antes.estado === limpio) {
    delete datos.clases[uid];
    return { uid, estado: null, quitada: true };
  }
  datos.clases[uid] = {
    estado: limpio,
    prioridad: antes ? prioridadValida(antes.prioridad, 3) : 3,
    nota: antes && typeof antes.nota === 'string' ? antes.nota : '',
    actualizado: new Date().toISOString(),
  };
  return { uid, estado: limpio, quitada: false };
}

function ponerPrioridad(datos, uid, prioridad) {
  const antes = datos.clases[uid] || {};
  datos.clases[uid] = {
    estado: ESTADOS.includes(antes.estado) ? antes.estado : null,
    prioridad: prioridadValida(prioridad, 3),
    nota: typeof antes.nota === 'string' ? antes.nota : '',
    actualizado: new Date().toISOString(),
  };
  return datos.clases[uid];
}

function ponerNota(datos, uid, nota) {
  const antes = datos.clases[uid] || {};
  datos.clases[uid] = {
    estado: ESTADOS.includes(antes.estado) ? antes.estado : null,
    prioridad: prioridadValida(antes.prioridad, 3),
    nota: String(nota ?? '').slice(0, 500),
    actualizado: new Date().toISOString(),
  };
  return datos.clases[uid];
}

/** Cuantas clases van de cada color. Se usa en la cabecera de Progreso. */
function resumenAsistencia(asistencia, eventos) {
  const cuentas = { total: 0, asistidas: 0, perdidas: 0, recuperadas: 0, sinMarcar: 0 };
  for (const ev of eventos) {
    if (ev.fuente === 'gimnasio') continue;
    const { estado } = estadoDe(asistencia, ev.uid);
    if (estado === 'si') {
      cuentas.total++;
      cuentas.asistidas++;
    } else if (estado === 'no') {
      cuentas.total++;
      cuentas.perdidas++;
    } else if (estado === 'recuperada') {
      cuentas.total++;
      cuentas.recuperadas++;
    } else {
      cuentas.sinMarcar++;
    }
  }
  const cerradas = cuentas.asistidas + cuentas.perdidas + cuentas.recuperadas;
  // Solo cuentan las clases en verde (asistidas). Las recuperadas ya tienen su
  // propia cifra aparte: no se mezclan en ese porcentaje.
  cuentas.porcentaje = cuentas.total === 0 ? 0 : Math.round((cuentas.asistidas / cuentas.total) * 100);
  return { ...cuentas, marcadas: cerradas };
}

/* --------------------------------------------------------------- ignorados */

/**
 * Eventos escondidos. El feed de Google es de solo lectura: no se puede borrar
 * un evento de verdad en Google desde aqui, asi que "borrar" quiere decir
 * "no me lo enseñes". Hay dos alcances:
 *
 *   - 'siempre': no sale nunca mas.
 *   - 'semana': no sale el lunes de esa semana, pero la siguiente ya aparece.
 *
 * Se guarda por semana (la fecha del lunes) y no por fecha suelta para que
 * "ocultar el martes de esta semana" siga valiendo al cambiar de vista.
 */
function rutaIgnorados(dirDatos) {
  return path.join(dirDatos, 'ignorados.json');
}

function ignoradosVacios() {
  return { version: VERSION, permanentes: [], semanas: {} };
}

function leerIgnorados(dirDatos) {
  const datos = leerJson(rutaIgnorados(dirDatos), ignoradosVacios());
  if (!Array.isArray(datos.permanentes)) datos.permanentes = [];
  if (!datos.semanas || typeof datos.semanas !== 'object') datos.semanas = {};
  return datos;
}

function guardarIgnorados(dirDatos, datos) {
  escribirJson(rutaIgnorados(dirDatos), datos);
  return datos;
}

/** Quita un uid de las listas de esa semana. Devuelve si estaba. */
function quitarDeSemana(datos, semana, uid) {
  const lista = datos.semanas[semana];
  if (!Array.isArray(lista)) return false;
  const antes = lista.length;
  const filtrada = lista.filter((u) => u !== uid);
  if (filtrada.length === antes) return false;
  if (filtrada.length === 0) delete datos.semanas[semana];
  else datos.semanas[semana] = filtrada;
  return true;
}

function ignorar(datos, uid, semana, alcance = 'siempre') {
  if (!uid) throw new Error('Ese evento no tiene identificador');
  quitarDeSemana(datos, semana, uid);
  datos.permanentes = datos.permanentes.filter((u) => u !== uid);
  if (alcance === 'semana') {
    if (!datos.semanas[semana]) datos.semanas[semana] = [];
    datos.semanas[semana].push(uid);
    return { uid, alcance: 'semana', semana };
  }
  datos.permanentes.push(uid);
  return { uid, alcance: 'siempre', semana };
}

function restaurar(datos, uid, semana) {
  quitarDeSemana(datos, semana, uid);
  const antes = datos.permanentes.length;
  datos.permanentes = datos.permanentes.filter((u) => u !== uid);
  return { uid, quitado: antes !== datos.permanentes.length };
}

/** Esta escondido este evento en la semana `semana` (un lunes, YYYY-MM-DD). */
function estaIgnorado(datos, uid, semana) {
  if (datos.permanentes.includes(uid)) return true;
  const lista = datos.semanas[semana];
  return Array.isArray(lista) && lista.includes(uid);
}

/**
 * Quita de la lista los eventos escondidos. Los de alcance semanal solo se
 * quitan de la semana en la que se escondieron: el mismo evento vuelve a
 * aparecer la semana siguiente, que es justo lo que se pidió.
 */
function quitarIgnorados(datos, eventos) {
  return eventos.filter((ev) => !estaIgnorado(datos, ev.uid, semanaDe(ev)));
}

/** Lunes de la semana a la que pertenece un evento. */
function semanaDe(ev) {
  const p = formateadorFecha(ev.zona || 'Europe/Madrid').format(new Date(ev.inicio));
  const [a, m, d] = p.split('-').map(Number);
  const dow = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  return fechaDe(new Date(Date.UTC(a, m - 1, d) - ((dow === 0 ? 7 : dow) - 1) * 86400000));
}

function fechaDe(t) {
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

/** Construir un Intl.DateTimeFormat es caro y esto se llama una vez por evento
 *  en cada peticion de /api/estado, asi que se guarda por zona. */
const formateadores = new Map();
function formateadorFecha(zona) {
  if (!formateadores.has(zona)) {
    formateadores.set(
      zona,
      new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' }),
    );
  }
  return formateadores.get(zona);
}

/* -------------------------------------------------------------------- notas */

/**
 * Notas por asignatura. Cada asignatura tiene sus criterios de evaluacion
 * (teoria, practicas, parciales...) con un peso, y cada criterio guarda las
 * notas que te hayan puesto. La media sale sola.
 */
function rutaNotas(dirDatos) {
  return path.join(dirDatos, 'notas.json');
}

function notasVacias() {
  return { version: VERSION, asignaturas: {} };
}

function leerNotas(dirDatos) {
  const datos = leerJson(rutaNotas(dirDatos), notasVacias());
  if (!datos.asignaturas || typeof datos.asignaturas !== 'object') datos.asignaturas = {};
  return datos;
}

function guardarNotas(dirDatos, datos) {
  escribirJson(rutaNotas(dirDatos), datos);
  return datos;
}

/** Una nota va de 0 a 10. Lo que venga raro se recorta.
 *  Se admite coma decimal: en los formularios se escribe 7,5 en español y
 *  Number('7,5') es NaN, asi que sin esto la nota se perderia en silencio. */
function notaValida(valor) {
  if (typeof valor === 'string') valor = valor.trim().replace(',', '.');
  const n = Number(valor);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(10, Math.round(n * 100) / 100));
}

/** Un peso va de 0 a 100. */
function pesoValido(valor) {
  const n = Number(valor);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n * 100) / 100));
}

/**
 * Evalua una asignatura y devuelve la media ponderada, el veredicto y el
 * detalle por criterio.
 *
 * La media ponderada reparte cada parte por su peso: un criterio al 70% tira
 * mas de la nota final que uno al 30%. Los criterios sin nota no cuentan.
 *
 * `exigirTodas` (por defecto true) es lo que evita el "aprobado" que no es: si
 * has suspendido Practicas aunque la media salga por encima de 5, la app no lo
 * da por bueno y te ensena que parte se te quedo.
 */
function evaluar(ficha) {
  const criterios = normalizarCriterios(ficha && ficha.criterios);
  const conNota = criterios.filter((c) => c.notas.length > 0);
  const pesos = conNota.reduce((s, c) => s + c.peso, 0);

  let media = null;
  if (pesos > 0) {
    const suma = conNota.reduce((s, c) => s + c.media * c.peso, 0);
    media = Math.round((suma / pesos) * 100) / 100;
  }

  const suspensos = conNota.filter((c) => c.media < 5);
  const exigeTodas = ficha ? ficha.exigirTodas !== false : true;

  let aprobado = null;
  let motivo = '';
  if (media === null) {
    motivo = 'Todavía no hay notas';
  } else if (suspensos.length && exigeTodas) {
    // Aquí el nombre de la parte es lo importante: la media puede pasar por
    // encima de 5 y aun asi no estar aprobado, y hay que decir CUAL es la que
    // se ha quedado, no solo que hay un problema.
    aprobado = false;
    const donde = suspensos.map((c) => c.nombre).join(', ');
    motivo = `Media ${formatea(media)}, pero ${donde} ${suspensos.length === 1 ? 'está' : 'están'} por debajo de 5`;
  } else {
    aprobado = media >= 5;
    motivo = aprobado ? `Media ${formatea(media)}` : `Media ${formatea(media)}, te falta ${formatea(5 - media)}`;
  }

  return {
    media,
    aprobado,
    motivo,
    exigirTodas: exigeTodas,
    pesosUsados: pesos,
    criterios: criterios.map((c) => ({
      id: c.id,
      nombre: c.nombre,
      peso: c.peso,
      media: c.notas.length ? c.media : null,
      cuenta: c.notas.length,
      aprobadas: c.notas.length > 0 && c.media >= 5,
      notas: c.notas,
    })),
  };
}

function normalizarCriterios(lista) {
  if (!Array.isArray(lista)) return [];
  const usados = new Set();
  return lista
    .map((c) => {
      const nombre = String((c && c.nombre) || '').trim();
      if (!nombre) return null;
      let id = c.id ? String(c.id) : idAleatorio();
      while (usados.has(id)) id = idAleatorio();
      usados.add(id);
      const notas = (Array.isArray(c.notas) ? c.notas : [])
        .map((n) => {
          const valor = notaValida(n && n.valor);
          if (valor === null) return null;
          return {
            id: n.id ? String(n.id) : idAleatorio(),
            nombre: String(n.nombre || '').trim() || 'Nota',
            fecha: n.fecha || null,
            valor,
          };
        })
        .filter(Boolean);
      const media = notas.length
        ? Math.round((notas.reduce((s, n) => s + n.valor, 0) / notas.length) * 100) / 100
        : null;
      return { id, nombre, peso: pesoValido(c.peso), notas, media };
    })
    .filter(Boolean);
}

function guardarAsignatura(datos, asignaturaId, cuerpo) {
  const ficha = datos.asignaturas[asignaturaId] || { criterios: [], exigirTodas: true };
  ficha.criterios = normalizarCriterios(cuerpo.criterios);
  // Por defecto hay que aprobar cada parte: es lo que evita decir "aprobado"
  // cuando hay un 4 escondido. Se puede aflojar por asignatura.
  ficha.exigirTodas = cuerpo.exigirTodas !== false;
  datos.asignaturas[asignaturaId] = ficha;
  return { asignaturaId, ...evaluar(ficha) };
}

function borrarAsignatura(datos, asignaturaId) {
  if (!datos.asignaturas[asignaturaId]) throw new Error('Esa asignatura no tiene notas guardadas');
  delete datos.asignaturas[asignaturaId];
  return { asignaturaId, borrada: true };
}

/** Las notas de todas las asignaturas, ya evaluadas, para pintar Progreso. */
function evaluarTodas(datos, asignaturas) {
  return asignaturas.map((a) => ({
    asignaturaId: a.id,
    nombre: a.nombre,
    corto: a.corto,
    color: a.color,
    ...evaluar(datos.asignaturas[a.id] || { criterios: [] }),
  }));
}

function formatea(n) {
  return Number(n).toFixed(2).replace('.', ',');
}

/** Cuenta las clases con ese mismo nombre, para ofrecerlo en el modal. */
function contarPorTitulo(datos, eventos, titulo, excluirUid = null) {
  const limpio = String(titulo ?? '').trim();
  if (!limpio) return 0;
  return eventos.filter((e) => (e.etiqueta || e.titulo) === limpio && e.uid !== excluirUid).length;
}

/**
 * Pone la misma prioridad a todas las clases que se llamen igual.
 *
 * "Teoría 2" aparece todas las semanas del cuatrimestre: si esa clase te importa,
 * te importa cada una, y bajarlas una a una no tiene sentido. Solo toca la
 * prioridad: la asistencia de cada clase va por separado, que eso sí se marca
 * clase a clase.
 */
function prioridadPorTitulo(datos, eventos, titulo, prioridad, excluirUid = null) {
  const limpio = String(titulo ?? '').trim();
  if (!limpio) throw new Error('Necesito el nombre de las clases a las que aplicar la prioridad');
  const nuevos = eventos.filter((e) => (e.etiqueta || e.titulo) === limpio && e.uid !== excluirUid);
  for (const ev of nuevos) ponerPrioridad(datos, ev.uid, prioridad);
  return { titulo: limpio, prioridad: prioridadValida(prioridad, 3), cambiadas: nuevos.length, eventos: nuevos.map((e) => e.uid) };
}

module.exports = {
  ESTADOS,
  VERSION,
  estadoDe,
  marcarAsistencia,
  ponerNota,
  ponerPrioridad,
  contarPorTitulo,
  prioridadPorTitulo,
  resumenAsistencia,
  leerAsistencia,
  guardarAsistencia,
  leerIgnorados,
  guardarIgnorados,
  ignorar,
  restaurar,
  estaIgnorado,
  quitarIgnorados,
  semanaDe,
  leerNotas,
  guardarNotas,
  guardarAsignatura,
  borrarAsignatura,
  evaluar,
  evaluarTodas,
  notaValida,
  pesoValido,
  formatea,
};
