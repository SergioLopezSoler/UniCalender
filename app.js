'use strict';

const ZONA = 'Europe/Madrid';
const VERSION_APP = '1.3.1';

const estado = {
  datos: null,
  vista: 'calendario',
  modoCalendario: 'semana',
  semana: null,
  anio: null,
  mes: null,
  diaSel: null,
  filtros: { texto: '', asignatura: '', tipo: '', estado: 'pendientes', periodo: 'todo' },
  modal: null,
  gim: { semana: null, diasSeleccionados: [], rejilla: null },
  // El bloc de pequeños objetivos: desplegable del calendario que se puede
  // convertir en un icono flotante fijo en la esquina.
  bloc: { visible: false, flotante: false },
  // Panel de asignaturas: bandeja de tareas sin fecha que se coloca a mano.
  panel: { visible: false },
  // Pestaña activa dentro de Metas: 'grandes' (progreso numérico) o 'estudio'
  // (el planificador de objetivos de asignatura).
  pestanaMetas: 'grandes',
  // Asignatura elegida en el desglose de horas por parte. Solo dura la sesión.
  parteHorasAsignatura: null,
  // Semanas hacia atras que se estan mirando en las graficas de Progreso. 0 es
  // la semana actual; se mantiene al cambiar de vista para no perder el punto
  // de comparacion.
  semanasAtras: 0,
  // Temporizador de concentracion. `restante` va en segundos y `fin` es el
  // instante (ms) en el que deberia sonar si sigue corriendo.
  enfoque: {
    visible: false,
    corriendo: false,
    minutos: 25,
    restante: 25 * 60,
    fin: 0,
    intervalo: null,
    tareaId: '',
    completadas: 0,
    alTerminarHecha: true,
  },
  // Paleta de comandos: resultados ya filtrados e indice seleccionado.
  paleta: { abierta: false, indice: 0, resultados: [] },
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

/* ------------------------------------------------------------------ utils */

function esc(texto) {
  return String(texto ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtFecha(ms) {
  return new Intl.DateTimeFormat('es-ES', { timeZone: ZONA, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(ms));
}

function fmtFechaCorta(ms) {
  return new Intl.DateTimeFormat('es-ES', { timeZone: ZONA, day: 'numeric', month: 'short' }).format(new Date(ms));
}

function fmtHora(ms) {
  return new Intl.DateTimeFormat('es-ES', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
}

function claveFecha(ms) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  return p;
}

function hoyClave() {
  return claveFecha(Date.now());
}

function sumarDias(clave, dias) {
  const [a, m, d] = clave.split('-').map(Number);
  const t = new Date(Date.UTC(a, m - 1, d) + dias * 86400000);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

function capitalizar(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** Fecha corta a partir de una clave 'YYYY-MM-DD' (sin sustos de zona horaria). */
function fmtClaveCorta(clave) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(clave || ''))) return '';
  const [a, m, d] = clave.split('-').map(Number);
  return new Intl.DateTimeFormat('es-ES', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(Date.UTC(a, m - 1, d, 12)));
}

/** Compara texto sin tildes ni mayusculas, para que "fisica" encuentre "Física". */
function normalizarTexto(texto) {
  return String(texto ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function dosCifras(n) {
  return String(Math.max(0, Math.floor(Number(n) || 0))).padStart(2, '0');
}

function formatearCronometro(segundos) {
  const total = Math.max(0, Math.round(Number(segundos) || 0));
  return `${dosCifras(Math.floor(total / 60))}:${dosCifras(total % 60)}`;
}

/** Dias enteros entre una clave y hoy. Negativo si la fecha ya paso. */
function diasHasta(fecha, hoy = hoyClave()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha || ''))) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(hoy || ''))) return null;
  const [a, m, d] = fecha.split('-').map(Number);
  const [ha, hm, hd] = hoy.split('-').map(Number);
  return Math.round((Date.UTC(a, m - 1, d) - Date.UTC(ha, hm - 1, hd)) / 86400000);
}

function textoCuentaAtras(dias) {
  if (dias === null || dias === undefined) return 'Sin fecha';
  if (dias === 0) return '¡Hoy!';
  if (dias === 1) return 'Mañana';
  if (dias < 0) return `Hace ${Math.abs(dias)} ${Math.abs(dias) === 1 ? 'día' : 'días'}`;
  return `Faltan ${dias} días`;
}

/**
 * Examenes y entregas que vienen, de lo mas urgente a lo mas lejano. Se
 * alimenta solo de tareas pendientes con fecha de hoy en adelante, asi que no
 * inventa hitos que no hayas apuntado. Devuelve como mucho `limite`.
 */
function radarExamenes(tareas, hoy = hoyClave(), limite = 4) {
  return (tareas || [])
    .filter((t) => !t.hecha && t.fecha && (t.tipo === 'examen' || t.tipo === 'entrega'))
    .map((t) => ({ ...t, dias: diasHasta(t.fecha, hoy) }))
    .filter((t) => t.dias !== null && t.dias >= 0)
    .sort((a, b) => a.dias - b.dias || String(a.titulo).localeCompare(String(b.titulo)))
    .slice(0, Math.max(0, limite));
}

function claveEnfoqueHoy() {
  return `uni-enfoque-${hoyClave()}`;
}

/** Minutos de concentracion acumulados hoy en este dispositivo. */
function leerEnfoqueHoy() {
  try {
    return Math.max(0, Math.round(Number(localStorage.getItem(claveEnfoqueHoy())) || 0));
  } catch {
    return 0;
  }
}

function sumarEnfoqueHoy(minutos) {
  const suma = Math.max(0, Math.round(Number(minutos) || 0));
  if (!suma) return;
  try {
    localStorage.setItem(claveEnfoqueHoy(), String(leerEnfoqueHoy() + suma));
  } catch {
    /* sin almacenamiento el temporizador sigue funcionando, solo no persiste */
  }
}

const CLAVE_SESIONES_ENFOQUE = 'uni-enfoque-sesiones';
const MAX_SESIONES_ENFOQUE = 1000;

/** Historial de sesiones de enfoque guardado en este dispositivo. */
function leerSesionesEnfoque() {
  try {
    const crudo = localStorage.getItem(CLAVE_SESIONES_ENFOQUE);
    if (!crudo) return [];
    const lista = JSON.parse(crudo);
    if (!Array.isArray(lista)) return [];
    return lista
      .filter((s) => s && /^\d{4}-\d{2}-\d{2}$/.test(String(s.fecha || '')) && Number(s.minutos) > 0)
      .map((s) => ({
        fecha: String(s.fecha),
        minutos: Math.max(1, Math.round(Number(s.minutos) || 0)),
        tareaId: s.tareaId ? String(s.tareaId) : null,
        titulo: String(s.titulo || 'Enfoque libre'),
        asignaturaId: s.asignaturaId ? String(s.asignaturaId) : null,
        creada: s.creada ? String(s.creada) : null,
      }));
  } catch {
    return [];
  }
}

function guardarSesionesEnfoque(sesiones) {
  try {
    localStorage.setItem(CLAVE_SESIONES_ENFOQUE, JSON.stringify(sesiones.slice(-MAX_SESIONES_ENFOQUE)));
  } catch {
    /* sin almacenamiento no se puede conservar el historial */
  }
}

/** Guarda una sesion terminada; se llama justo al acabar el temporizador. */
function registrarSesionEnfoque(sesion) {
  const minutos = Math.max(1, Math.round(Number(sesion && sesion.minutos) || 0));
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(sesion && sesion.fecha)) ? String(sesion.fecha) : hoyClave();
  const lista = leerSesionesEnfoque();
  lista.push({
    fecha,
    minutos,
    tareaId: sesion.tareaId ? String(sesion.tareaId) : null,
    titulo: String(sesion.titulo || 'Enfoque libre'),
    asignaturaId: sesion.asignaturaId ? String(sesion.asignaturaId) : null,
    creada: new Date().toISOString(),
  });
  guardarSesionesEnfoque(lista);
}

/**
 * Resumen de la semana actual (lunes a domingo) a partir del historial. Es
 * puro para poder probarlo sin depender del almacenamiento del navegador.
 */
function resumenEnfoqueSemanal(sesiones, hoy = hoyClave()) {
  const lunes = lunesDe(hoy);
  const letras = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
  const dias = letras.map((letra, i) => {
    const fecha = sumarDias(lunes, i);
    return { fecha, letra, minutos: 0, nivel: 0 };
  });
  const porDia = new Map(dias.map((d) => [d.fecha, d]));
  const porAsignatura = new Map();
  let total = 0;
  let cuenta = 0;
  let hoyMinutos = 0;

  for (const s of sesiones || []) {
    if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(String(s.fecha || ''))) continue;
    const minutos = Math.max(0, Math.round(Number(s.minutos) || 0));
    if (!minutos) continue;
    const dia = porDia.get(s.fecha);
    if (!dia) continue;
    dia.minutos += minutos;
    total += minutos;
    cuenta += 1;
    if (s.fecha === hoy) hoyMinutos += minutos;
    const clave = s.asignaturaId || '';
    const fila = porAsignatura.get(clave) || { asignaturaId: s.asignaturaId || null, minutos: 0, sesiones: 0 };
    fila.minutos += minutos;
    fila.sesiones += 1;
    porAsignatura.set(clave, fila);
  }

  for (const d of dias) d.nivel = d.minutos <= 0 ? 0 : d.minutos < 25 ? 1 : d.minutos < 50 ? 2 : d.minutos < 90 ? 3 : 4;
  return {
    desde: lunes,
    hasta: sumarDias(lunes, 6),
    dias,
    total,
    sesiones: cuenta,
    hoy: hoyMinutos,
    porAsignatura: [...porAsignatura.values()].sort((a, b) => b.minutos - a.minutos),
  };
}

function aviso(mensaje, tipo = '', accion = null) {
  const caja = document.createElement('div');
  caja.className = `aviso ${tipo}`;
  const texto = document.createElement('span');
  texto.textContent = mensaje;
  caja.appendChild(texto);
  if (accion && accion.etiqueta && typeof accion.alPulsar === 'function') {
    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'aviso-accion';
    boton.textContent = accion.etiqueta;
    boton.onclick = () => {
      caja.remove();
      accion.alPulsar();
    };
    caja.appendChild(boton);
  }
  $('#avisos').appendChild(caja);
  setTimeout(() => {
    caja.style.opacity = '0';
    caja.style.transition = 'opacity .3s';
    setTimeout(() => caja.remove(), 320);
  }, accion ? 10000 : tipo === 'error' ? 6500 : 3400);
}

function modoNubeActivo() {
  try {
    return typeof window !== 'undefined' && window.UniCloud && window.UniCloud.signedIn();
  } catch { return false; }
}

async function api(ruta, opciones = {}) {
  if (modoNubeActivo() && window.UniCloudAdapter) {
    return window.UniCloudAdapter.handle(ruta, opciones || {});
  }
  const respuesta = await fetch(ruta, {
    headers: { 'Content-Type': 'application/json' },
    ...opciones,
    body: opciones.cuerpo ? JSON.stringify(opciones.cuerpo) : undefined,
  });
  const texto = await respuesta.text();
  const datos = texto ? JSON.parse(texto) : {};
  if (!respuesta.ok) throw new Error(datos.error || `Error ${respuesta.status}`);
  return datos;
}

window.__uniAplicarEstado = (datos) => {
  try {
    estado.datos = datos;
    estado.normalizado = false;
    normalizarEstado();
    pintar();
  } catch (e) { console.error('sync render', e); }
};

/* --------------------------------------------------------------- selectores */

function asignaturas() {
  return estado.datos ? estado.datos.config.asignaturas : [];
}

function asignaturasActivas() {
  return asignaturas().filter((a) => a.activa);
}

function porIdAsignatura(id) {
  return asignaturas().find((a) => a.id === id) || null;
}

/** Partes (subtemas) de una asignatura, con su tema, en orden de prioridad. */
function partesDeAsignatura(asignaturaId) {
  const a = porIdAsignatura(asignaturaId);
  if (!a) return [];
  const partes = [];
  for (const tema of a.temas || []) {
    for (const parte of tema.partes || []) {
      partes.push({ ...parte, temaId: tema.id, tema: tema.nombre, asignaturaId: a.id });
    }
  }
  return partes.sort((x, y) => (Number(x.orden) || 0) - (Number(y.orden) || 0) || x.nombre.localeCompare(y.nombre));
}

/** Todas las partes de todas las asignaturas en la cola global de prioridad. */
function todasLasPartes() {
  const partes = [];
  for (const a of asignaturas()) {
    for (const parte of partesDeAsignatura(a.id)) {
      partes.push({ ...parte, asignatura: a.nombre, corto: a.corto || a.nombre, color: a.color });
    }
  }
  return partes.sort(
    (x, y) =>
      (Number(x.orden) || 0) - (Number(y.orden) || 0) ||
      String(x.asignatura).localeCompare(String(y.asignatura)) ||
      x.nombre.localeCompare(y.nombre),
  );
}

function porIdParte(parteId) {
  return todasLasPartes().find((p) => p.id === parteId) || null;
}

function tipoDef(id) {
  return (estado.datos?.tipos || []).find((t) => t.id === id) || { id, nombre: id, icono: '•' };
}

function objetivosDeTarea(tarea) {
  return (estado.datos?.objetivos || []).find((o) => o.id === tarea.objetivoId) || null;
}

/* ------------------------------------------------------- asistencia y notas */

// Una clase se pinta de un color según si has ido: verde si fuiste, rojo si no,
// amarillo si la recuperaste después. Sin marcar se queda neutra.
const COLORES_ASISTENCIA = {
  si: { clase: 'asistida', texto: 'Asistida', icono: '✓' },
  no: { clase: 'perdida', texto: 'No asistida', icono: '✗' },
  recuperada: { clase: 'recuperada', texto: 'Recuperada', icono: '↻' },
};

function asistenciaDe(ev) {
  return (ev && ev.asistencia && ev.asistencia.estado) || null;
}

function descripcionAsistencia(ev) {
  const a = COLORES_ASISTENCIA[asistenciaDe(ev)];
  return a ? `${a.icono} ${a.texto}` : 'Sin marcar';
}

/** Las notas de una asignatura, ya con la media calculada por el servidor. */
function notasDe(asignaturaId) {
  return (estado.datos?.notas || []).find((n) => n.asignaturaId === asignaturaId) || null;
}

function formateaNota(n) {
  return n === null || n === undefined ? '—' : Number(n).toFixed(2).replace('.', ',');
}

/** Id para lo que todavia no existe en el servidor (una parte de notas nueva).
 *  El servidor lo sustituye por el suyo al guardar, asi que aqui solo tiene que
 *  ser unico dentro del formulario. */
function idAleatorioJs() {
  return Math.random().toString(36).slice(2, 10);
}

/* ------------------------------------------------------------------ datos */

async function cargar(silencioso = false) {
  try {
    if (modoNubeActivo() && window.UniCloudAdapter) {
      await window.UniCloudAdapter.init();
    }
    aplicarDatos(await api('/api/estado'));
  } catch (error) {
    if (!silencioso) {
      const c = window.UniCloud;
      if (c && c.configured() && !c.signedIn()) {
        aviso('Nube configurada: inicia sesión en "☁ Nube" para sincronizar tus datos.', 'info');
      } else {
        aviso(`No se pudo cargar: ${error.message}`, 'error');
      }
    }
  }
}

/** Vuelca los datos descargados en el estado y repinta la pantalla. */
async function cargarSiVale(silencioso = false) {
  await cargar(silencioso);
}

function aplicarDatos(datos) {
  estado.datos = datos;
  if (!estado.mes) {
    const ahora = new Date();
    estado.mes = { anio: ahora.getFullYear(), mes: ahora.getMonth() };
  }
  pintar();
}

/** Firma barata de "lo que importa": si no cambia, no merece la pena repintar. */
function firmaDe(datos) {
  const p = datos.progreso.global;
  const metas = datos.metas || [];
  return [
    datos.eventosActualizados,
    datos.tareas.length,
    datos.tareas.filter((t) => !t.hecha).length,
    datos.eventos.length,
    p.porcentaje,
    p.cuatrimestre ? p.cuatrimestre.porcentaje : '',
    p.total - p.hechas,
    metas.length,
    metas.reduce((s, m) => s + (Number(m.valorActual) || 0), 0),
    datos.objetivos.length,
  ].join('|');
}

async function mutar(ruta, metodo, cuerpo, mensajeOk) {
  try {
    const resultado = await api(ruta, { method: metodo, cuerpo });
    await cargar(true);
    if (mensajeOk) aviso(mensajeOk, 'bien');
    return resultado;
  } catch (error) {
    aviso(error.message, 'error');
    throw error;
  }
}

/* ------------------------------------------------------------------ pintado */

function pintar() {
  if (!estado.datos) return;
  const { progreso, tareas, metas } = estado.datos;

  $('#mini-valor').textContent = `${progreso.global.porcentaje}%`;
  $('#mini-barra').style.width = `${progreso.global.porcentaje}%`;
  $('#mini-detalle').textContent = `${progreso.global.hechas} de ${progreso.global.total} tareas`;

  const hoy = hoyClave();
  const pendientesHoy = tareas.filter((t) => !t.hecha && t.fecha === hoy).length;
  const contadores = {
    hoy: pendientesHoy,
    tareas: tareas.filter((t) => !t.hecha).length,
    metas: (metas || []).filter((m) => !m.conseguida).length,
  };
  $$('.menu-item').forEach((b) => {
    const n = contadores[b.dataset.vista];
    b.querySelector('.contador')?.remove();
    if (n) {
      const marca = document.createElement('span');
      marca.className = 'contador';
      marca.textContent = String(n);
      b.appendChild(marca);
    }
  });

  const fuente = estado.datos.fuentes || {};
  const ual = fuente.ual || {};
  const et = $('#estado-fuente');
  if (ual.ok === false && ual.error) {
    et.className = 'estado-fuente error';
    et.textContent = `⚠ Horario: ${ual.error}`;
  } else {
    et.className = 'estado-fuente';
    const cuando = estado.datos.eventosActualizados
      ? new Date(estado.datos.eventosActualizados).toLocaleString('es-ES', { timeZone: ZONA, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
      : 'sin datos';
    const g = fuente.google;
    const extra = g && g.sinConfigurar ? ' · Google sin conectar' : g && g.ok === false ? ' · Google con error' : '';
    et.textContent = `Universidad: ${ual.usados ?? 0} eventos · ${cuando}${extra}`;
  }

  $$('.vista').forEach((v) => v.classList.remove('activa'));
  $(`#vista-${estado.vista}`).classList.add('activa');
  $$('.menu-item').forEach((b) => b.classList.toggle('activo', b.dataset.vista === estado.vista));

  const pintadores = {
    hoy: pintarHoy,
    calendario: pintarCalendario,
    metas: pintarMetas,
    tareas: pintarTareas,
    progreso: pintarProgreso,
    ajustes: pintarAjustes,
  };
  pintadores[estado.vista]();
  // En Calendario ya la repinta el propio pintor al cambiar de semana; en el
  // resto de vistas hace falta actualizarla por si cambiaron las horas.
  if (estado.vista !== 'calendario') pintarBarritaAsignaturas();
  pintarCabecera();
  pintarBloc();
  pintarBotonPanel();
  actualizarBotonEnfoque();
}

const TITULOS = {
  hoy: ['Hoy', ''],
  calendario: ['Calendario', 'Semana, mes o año. Pincha un hueco para crear una tarea a esa hora'],
  metas: ['Metas', 'Grandes metas personales y objetivos de estudio'],
  tareas: ['Asignaturas', 'Entra en una asignatura para ver y organizar sus tareas'],
  progreso: ['Progreso', 'Tareas, asistencia y notas de cada asignatura'],
  ajustes: ['Ajustes', 'Fuentes de datos, asignaturas y mantenimiento'],
};

function pintarCabecera() {
  const [titulo, sub] = TITULOS[estado.vista];
  const marcaSub = $('#marca-sub');
  if (marcaSub) {
    const nombre = estado.datos?.config?.institucion;
    marcaSub.textContent = nombre ? String(nombre) : 'Tu calendario';
  }
  $('#titulo-vista').textContent = titulo;
  $('#subtitulo-vista').textContent = estado.vista === 'hoy' ? capitalizar(fmtFecha(Date.now())) : sub;

  const acciones = $('#cabecera-acciones');
  if (estado.vista === 'tareas' || estado.vista === 'hoy' || estado.vista === 'calendario') {
    // El CTA de sembrar solo aparece cuando aun no hay nada: despues, el
    // acceso al horario vive en Ajustes ("Regenerar desde el horario").
    const f = estado.datos.fuentes || {};
    const sinEmpezar = (f.ual && f.ual.usados === 0) || !estado.datos.eventos.length;
    acciones.innerHTML = `
      <div class="grupo">
        ${sinEmpezar ? '<button class="btn btn-primario" id="sembrar">Generar mis tareas desde el horario</button>' : ''}
        <button class="btn ${sinEmpezar ? '' : 'btn-primario'}" id="btn-anadir">+ Añadir</button>
        <button class="btn btn-mini" id="btn-anadir-menu" aria-label="Más opciones">▼</button>
      </div>
    `;
    if (sinEmpezar) $('#sembrar').onclick = () => sembrar();
    $('#btn-anadir').onclick = () => abrirAnadir();
    $('#btn-anadir-menu').onclick = (ev) => {
      ev.stopPropagation();
      abrirAnadirMenu(ev.target);
    };
  } else if (estado.vista === 'metas') {
    if (estado.pestanaMetas === 'estudio') {
      acciones.innerHTML = '<button class="btn btn-primario" id="nuevo-objetivo">+ Objetivo de estudio</button>';
      $('#nuevo-objetivo').onclick = () => abrirModalObjetivo(null);
    } else {
      acciones.innerHTML = '<button class="btn btn-primario" id="nueva-meta">+ Nueva meta</button>';
      $('#nueva-meta').onclick = () => abrirModalMeta(null);
    }
  } else {
    acciones.innerHTML = '';
  }
}

/* ------------------------------------------------------------------- HOY */

/**
 * Tarjeta de cuenta atras para examenes y entregas. Va en Hoy porque es lo
 * unico de la app que mira hacia delante con urgencia: una tarea atrasada se
 * ve en su seccion, pero un examen a nueve dias se pierde entre el calendario.
 */
function tarjetaRadarHtml() {
  const todos = radarExamenes(estado.datos.tareas, hoyClave(), Number.MAX_SAFE_INTEGER);
  const items = todos.slice(0, 4);
  const resto = todos.slice(4);
  const fila = (t) => {
    const a = porIdAsignatura(t.asignaturaId);
    const tipo = tipoDef(t.tipo);
    const urgencia = t.dias <= 2 ? 'urgente' : t.dias <= 7 ? 'cerca' : '';
    return `<button type="button" class="radar-item ${urgencia}" data-radar="${esc(t.id)}" style="--asig:${esc(a ? a.color : '#8892b0')}">
      <span class="radar-cuenta"><strong>${t.dias}</strong><small>${t.dias === 1 ? 'día' : 'días'}</small></span>
      <span class="radar-texto">
        <strong>${tipo.icono} ${esc(t.titulo)}</strong>
        <small>${esc(fmtClaveCorta(t.fecha))}${a ? ` · ${esc(a.corto || a.nombre)}` : ''}</small>
      </span>
      <span class="radar-etiqueta">${esc(textoCuentaAtras(t.dias))}</span>
    </button>`;
  };
  return `
    <div class="tarjeta tarjeta-radar">
      <h3>✦ Radar de exámenes <small>${todos.length ? `${todos.length} a la vista` : 'despejado'}</small></h3>
      ${
        todos.length
          ? `<div class="radar-lista">${items.map(fila).join('')}</div>
          ${resto.length ? `<div class="radar-lista" id="radar-resto" hidden>${resto.map(fila).join('')}</div>
          <button type="button" class="btn btn-mini radar-mas" data-radar-mas data-resto="${resto.length}">Ver ${resto.length} más</button>` : ''}`
          : '<div class="vacio"><span>✦</span>No hay exámenes ni entregas próximos</div>'
      }
      <p class="pista">Se llena con tus tareas de tipo Examen o Entrega. Pincha una para abrirla.</p>
    </div>`;
}

function pintarHoy() {
  const { tareas, eventos, progreso } = estado.datos;
  const hoy = hoyClave();
  const ahora = Date.now();

  const agendaHoy = eventos.filter((e) => claveFecha(e.inicio) === hoy).sort((a, b) => a.inicio - b.inicio);
  const enCurso = eventos.find((e) => e.inicio <= ahora && e.fin > ahora);
  const siguiente = eventos.find((e) => e.inicio > ahora);

  const tareasHoy = tareas
    .filter((t) => t.fecha === hoy)
    .sort((a, b) => Number(a.hecha) - Number(b.hecha));
  const atrasadas = tareas
    .filter((t) => !t.hecha && t.fecha && t.fecha < hoy)
    .sort((a, b) => a.fecha.localeCompare(b.fecha));
  const proximas = tareas
    .filter((t) => !t.hecha && t.fecha && t.fecha > hoy)
    .sort((a, b) => a.fecha.localeCompare(b.fecha))
    .slice(0, 8);

  const anillo = `conic-gradient(var(--acento) ${progreso.global.porcentaje * 3.6}deg, #222a3d 0deg)`;

  $('#vista-hoy').innerHTML = `
    <div class="rejilla dos">
      <div class="tarjeta">
        <h3>Tu semestre en números</h3>
        <div style="display:flex;gap:22px;align-items:center;flex-wrap:wrap">
          <div class="anillo" style="background:${anillo}">
            <div class="anillo-texto">
              <strong>${progreso.global.porcentaje}%</strong>
              <small>completado</small>
            </div>
          </div>
          <div style="flex:1;min-width:170px;display:flex;flex-direction:column;gap:11px">
            <div class="fila-progreso">
              <span style="min-width:96px;font-size:13px">Hechas</span>
              <div class="barra"><div class="barra-relleno" style="width:${progreso.global.porcentaje}%"></div></div>
              <span class="cifra">${progreso.global.hechas}</span>
            </div>
            <div class="fila-progreso">
              <span style="min-width:96px;font-size:13px">Pendientes</span>
              <div class="barra"><div class="barra-relleno" style="width:${100 - progreso.global.porcentaje}%;background:linear-gradient(90deg,#fbbf24,#f87171)"></div></div>
              <span class="cifra">${progreso.global.total - progreso.global.hechas}</span>
            </div>
            <div class="fila-progreso">
              <span style="min-width:96px;font-size:13px">Asignaturas</span>
              <div class="barra"><div class="barra-relleno" style="width:${asignaturasActivas().length ? 100 : 0}%;background:linear-gradient(90deg,var(--bien),#2dd4bf)"></div></div>
              <span class="cifra">${asignaturasActivas().length}</span>
            </div>
          </div>
        </div>
        <div class="rejilla tres" style="margin-top:20px;display:grid">
          ${[
            ['Hoy', tareasHoy.filter((t) => !t.hecha).length, 'var(--aviso)'],
            ['Atrasadas', atrasadas.length, 'var(--mal)'],
            ['Próximos 7 días', eventos.filter((e) => e.inicio >= ahora && e.inicio <= ahora + 7 * 86400000).length, 'var(--acento)'],
          ]
            .map(([etq, val, col]) => `<div class="estadistica"><div class="cifra" style="color:${col}">${val}</div><div class="etiqueta">${etq}</div></div>`)
            .join('')}
        </div>
      </div>

      <div class="tarjeta">
        <h3>Ahora y siguiente</h3>
        ${enCurso ? tarjetaEvento(enCurso, 'En curso ahora') : siguiente ? tarjetaEvento(siguiente, 'Siguiente clase') : '<div class="vacio"><span>◔</span>Nada más en el calendario</div>'}
        <h3 style="margin-top:22px">Hoy, ${agendaHoy.length} ${agendaHoy.length === 1 ? 'evento' : 'eventos'}</h3>
        <div class="lista-tareas">
          ${agendaHoy.length ? agendaHoy.map((e) => filaEvento(e, ahora)).join('') : '<div class="vacio"><span>☀</span>No tienes nada programado hoy</div>'}
        </div>
      </div>
    </div>

    <div style="margin-top:24px">
      ${tarjetaRadarHtml()}
    </div>

    <div class="seccion" style="margin-top:24px">
      <h2>✎ Tareas de hoy <small>${tareasHoy.length}</small> <button type="button" class="btn btn-mini" data-cierre-dia>☾ Cerrar el día</button></h2>
      <div class="lista-tareas">${tareasHoy.length ? tareasHoy.map(filaTarea).join('') : '<div class="vacio"><span>✓</span>Sin tareas para hoy. Añade una con el botón de arriba.</div>'}</div>
    </div>

    ${atrasadas.length ? `<div class="seccion"><h2 style="color:var(--mal)">⚠ Se te han pasado <small>${atrasadas.length}</small></h2><div class="lista-tareas">${atrasadas.map(filaTarea).join('')}</div></div>` : ''}

    ${proximas.length ? `<div class="seccion"><h2>Próximas <small>${estado.datos.tareas.filter((t) => !t.hecha && t.fecha && t.fecha > hoy).length} en total</small></h2><div class="lista-tareas">${proximas.map(filaTarea).join('')}</div></div>` : ''}
  `;
  engancharTareas();
  $$('#vista-hoy [data-evento]').forEach((f) => {
    f.onclick = () => {
      const e = estado.datos.eventos.find((x) => x.uid === f.dataset.evento);
      if (e) abrirModalClase(e);
    };
  });
  $$('#vista-hoy [data-radar]').forEach((b) => {
    b.onclick = () => {
      const t = estado.datos.tareas.find((x) => x.id === b.dataset.radar);
      if (t) abrirModalTarea(t);
    };
  });
  $$('#vista-hoy [data-radar-mas]').forEach((b) => {
    b.onclick = () => {
      const resto = $('#radar-resto');
      if (!resto) return;
      const oculto = resto.hidden;
      resto.hidden = !oculto;
      b.textContent = oculto ? 'Ver menos' : `Ver ${b.dataset.resto} más`;
    };
  });
  $$('#vista-hoy [data-cierre-dia]').forEach((b) => {
    b.onclick = abrirCierreDia;
  });
}

function tarjetaEvento(ev, etiqueta) {
  return `
    <div class="evento en-curso" style="border-left-color:${esc(ev.color)}">
      <div class="hora">${esc(fmtHora(ev.inicio))}<br><small>${esc(fmtHora(ev.fin))}</small></div>
      <div class="que">
        <strong>${esc(ev.titulo)}</strong>
        <small>${esc(ev.lugar || 'sin aula')}</small>
      </div>
    </div>
    <small style="color:var(--texto-3);font-size:11.5px;margin-top:7px;display:block">${esc(etiqueta)} · ${esc(fmtFechaCorta(ev.inicio))}</small>`;
}

function filaEvento(ev, ahora) {
  const enCurso = ev.inicio <= ahora && ev.fin > ahora;
  const col = COLORES_ASISTENCIA[asistenciaDe(ev)];
  return `
    <div class="evento ${enCurso ? 'en-curso' : ''} ${col ? `asist-${col.clase}` : ''}" style="border-left-color:${col ? `var(--${col.clase === 'asistida' ? 'bien' : col.clase === 'perdida' ? 'mal' : 'aviso'})` : esc(ev.color)}" data-evento="${esc(ev.uid)}" role="button" tabindex="0" title="Pincha para marcar si has ido">
      <div class="hora">${esc(fmtHora(ev.inicio))}–${esc(fmtHora(ev.fin))}</div>
      <div class="que">
        <strong>${esc(ev.titulo)}</strong>
        <small>${esc(ev.lugar || 'sin aula asignada')}</small>
        ${col ? `<small class="marca-asistencia">${col.icono} ${esc(col.texto)}</small>` : ''}
      </div>
    </div>`;
}

/* -------------------------------------------------------------- calendario */

const DIAS_CORTOS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
const DIAS_LARGOS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

/* Rejilla semanal: de 08:00 a 21:00. Cubre las clases (09:00-18:00) y el
   gimnasio (08:30-20:30) sin dejar franjas muertas arriba ni abajo. */
const HORA_INICIO = 8 * 60;
const HORA_FIN = 21 * 60;
const PX_POR_MIN = 0.9;

function minutosDeHora(hora) {
  const [h, m] = String(hora).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function horaDeMinutos(min) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(Math.round(min) % 60).padStart(2, '0')}`;
}

/** Minutos desde medianoche de un instante, en la zona del calendario. */
function minutosDe(ms) {
  return minutosDeHora(new Intl.DateTimeFormat('en-GB', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms)));
}

/** Clave del lunes de la semana a la que pertenece una fecha. */
function lunesDe(clave) {
  const [a, m, d] = clave.split('-').map(Number);
  const dow = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  return sumarDias(clave, -((dow === 0 ? 7 : dow) - 1));
}

function indiceDiaSemana(clave) {
  const [a, m, d] = clave.split('-').map(Number);
  const dow = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  return dow === 0 ? 6 : dow - 1;
}

/* Prioridad de 1 a 5. Se pinta de dos formas: las estrellas rellenas cuando hay
   sitio (modal, lista) y solo el numero cuando va apretado (bloque del dia). */
const NOMBRES_PRIORIDAD = ['', 'Puede esperar', 'Cuando puedas', 'Normal', 'Importante', 'Urgente'];

/* Paleta de colores para asignaturas. Tiene que coincidir con COLORES_ASIGNATURA
 * de server/store.js, que es quien la usa para dar color a las nuevas. El test
 * "la paleta del cliente es la misma que la del servidor" lo avisa si divergent. */
const COLORES_ASIGNATURA = [
  '#7c9cff',
  '#34d399',
  '#fbbf24',
  '#f87171',
  '#a78bfa',
  '#22d3ee',
  '#fb923c',
  '#f472b6',
  '#4ade80',
  '#c084fc',
];

function estrellas(prioridad, conNombre = false) {
  const n = Math.max(1, Math.min(5, Number(prioridad) || 3));
  const forma = '★'.repeat(n) + '☆'.repeat(5 - n);
  return `<span class="estrellas p${n}">${forma}${conNombre ? `<em>${NOMBRES_PRIORIDAD[n]}</em>` : ''}</span>`;
}

/**
 * Un repaso semanal que aún no está colocado en el horario no enseña su
 * prioridad desde fuera (en el panel y la lista); las estrellas aparecen al
 * arrastrarlo a una franja, cuando se convierte en bloque con hora.
 */
function esRepasoSemanalSuelto(t) {
  return Boolean(t && t.tipo === 'repaso' && !t.hora && /^Repaso semanal de /.test(t.titulo));
}

/** Elige el color del borde de un bloque segun lo urgente que sea. */
function colorPrioridad(prioridad) {
  const n = Math.max(1, Math.min(5, Number(prioridad) || 3));
  if (n >= 5) return 'var(--mal)';
  if (n === 4) return 'var(--aviso)';
  if (n <= 2) return 'var(--texto-3)';
  return 'var(--acento)';
}

function conmutadorCalendario() {
  const modos = [['semana', 'Semana'], ['mes', 'Mes'], ['anio', 'Año']];
  return `<div class="conmutador">
    ${modos.map(([id, txt]) => `<button class="conmutador-btn ${estado.modoCalendario === id ? 'activo' : ''}" data-modo="${id}">${txt}</button>`).join('')}
    <button class="btn btn-mini" id="panel-toggle" title="Panel de asignaturas: arrastra tareas a una asignatura o al calendario">▦ Asignaturas<b class="panel-pend"></b></button>
    <button class="btn btn-mini bloc-btn" id="bloc-btn" onclick="toggleBloc()" title="Pequeños objetivos: el bloc de lo que quieres conseguir">☑ Objetivos<b class="bloc-pend"></b></button>
  </div>`;
}

/* ------------------------------------------------------- bloc de objetivos */
// El panel vive en document.body (fuera de la vista), porque cambiar de semana
// o de vista repinta #vista-calendario entero y tiraria el desplegable. Puede
// estar como desplegable del calendario o como icono flotante en la esquina.

function pendientesBloc() {
  return (estado.datos?.miniObjetivos || []).filter((m) => !m.hecha).length;
}

function bloqueItem(m) {
  return `<li class="${m.hecha ? 'hecha' : ''}">
    <input type="checkbox" class="bloc-caja" data-bloc-marcar="${esc(m.id)}"${m.hecha ? ' checked' : ''} title="Marca cuando lo consigas">
    <span class="bloc-titulo">${esc(m.titulo)}</span>
    <input type="date" class="bloc-fecha-item" value="${esc(m.fecha || '')}" data-bloc-fecha="${esc(m.id)}" title="Fecha opcional">
    <button class="bloc-boton" data-bloc-editar="${esc(m.id)}" title="Editar el texto">✎</button>
    <button class="bloc-boton" data-bloc-borrar="${esc(m.id)}" title="Borrar este objetivo">✕</button>
  </li>`;
}

function htmlBloc() {
  const items = estado.datos?.miniObjetivos || [];
  const pend = pendientesBloc();
  const partes = todasLasPartes();
  const pendientesPartes = partes.filter((p) => !p.hecha).length;
  return `<div class="bloc-cabecera">
    <strong>☑ Pequeños objetivos</strong>
    <span class="bloc-cuenta">${pend ? `${pend} pendiente${pend === 1 ? '' : 's'}` : items.length ? 'Todo conseguido' : 'Nada por ahora'}</span>
    <span class="bloc-acciones">
      <button class="bloc-boton" data-bloc-flotar title="Convertir en icono flotante">⇱</button>
      ${estado.bloc.flotante ? '<button class="bloc-boton" data-bloc-anclar title="Volver al desplegable del calendario">↩</button>' : ''}
      <button class="bloc-boton" data-bloc-cerrar title="Cerrar el bloc">✕</button>
    </span>
  </div>
  <ul class="bloc-lista">${items.map(bloqueItem).join('')}</ul>
  <form class="bloc-nuevo">
    <input type="text" id="bloc-texto" placeholder="Algo que quieres conseguir…" maxlength="120" autocomplete="off">
    <input type="date" id="bloc-fecha" title="Fecha opcional">
    <button class="btn btn-mini" type="submit">＋</button>
  </form>
  <div class="bloc-cola">
    <div class="bloc-cola-cabecera">
      <strong>Cola de prioridad</strong>
      <span>${pendientesPartes} pendiente${pendientesPartes === 1 ? '' : 's'} · ${partes.length} subapartado${partes.length === 1 ? '' : 's'}</span>
    </div>
    ${htmlColaPartes(true)}
  </div>`;
}

function engancharBloc() {
  if (!$('#bloc-panel')) return;
  $$('#bloc-panel [data-bloc-flotar]').forEach((b) => { b.onclick = flotarBloc; });
  $$('#bloc-panel [data-bloc-anclar]').forEach((b) => { b.onclick = anclarBloc; });
  $$('#bloc-panel [data-bloc-cerrar]').forEach((b) => { b.onclick = cerrarBloc; });
  $$('#bloc-panel [data-bloc-marcar]').forEach((caja) => {
    caja.onchange = () => marcarMiniObjetivo(caja.dataset.blocMarcar, caja.checked);
  });
  $$('#bloc-panel [data-bloc-fecha]').forEach((inp) => {
    inp.onchange = () => cambiarFechaMiniObjetivo(inp.dataset.blocFecha, inp.value);
  });
  $$('#bloc-panel [data-bloc-editar]').forEach((b) => {
    b.onclick = () => {
      const titulo = prompt('Edita el objetivo:');
      if (titulo !== null) editarTituloMiniObjetivo(b.dataset.blocEditar, titulo);
    };
  });
  $$('#bloc-panel [data-bloc-borrar]').forEach((b) => {
    b.onclick = () => borrarMiniObjetivo(b.dataset.blocBorrar);
  });
  const formulario = $('#bloc-panel .bloc-nuevo');
  if (formulario) {
    formulario.onsubmit = (ev) => {
      ev.preventDefault();
      const texto = $('#bloc-texto');
      const fecha = $('#bloc-fecha');
      crearMiniObjetivo(texto ? texto.value : '', fecha ? fecha.value : '');
    };
  }
  const icono = $('#bloc-icono');
  if (icono) icono.onclick = toggleBloc;
}

function renderBloc() {
  const panel = $('#bloc-panel');
  if (panel) {
    panel.innerHTML = htmlBloc();
    panel.classList.toggle('flotante', estado.bloc.flotante);
    panel.hidden = !estado.bloc.visible;
  }
  const icono = $('#bloc-icono');
  if (icono) {
    icono.hidden = !estado.bloc.flotante;
    icono.textContent = String(pendientesBloc());
  }
  const boton = $('#bloc-btn');
  const pend = boton ? boton.querySelector('.bloc-pend') : null;
  if (pend) pend.textContent = String(pendientesBloc());
  engancharBloc();
  engancharColaPartes();
}

/** Refresca el contador del botón y re-renderiza el panel si está en pantalla. */
function pintarBloc() {
  const boton = $('#bloc-btn');
  const pend = boton ? boton.querySelector('.bloc-pend') : null;
  if (pend) pend.textContent = String(pendientesBloc());
  if (estado.bloc.visible || estado.bloc.flotante) renderBloc();
}

/** Crea los nodos del bloc en el body si no estaban (primera carga). */
function crearBlocDom() {
  if (!document.body) return;
  if (!$('#bloc-panel')) {
    const panel = document.createElement('div');
    panel.id = 'bloc-panel';
    panel.className = 'bloc-panel';
    panel.hidden = true;
    document.body.appendChild(panel);
  }
  if (!$('#bloc-icono')) {
    const icono = document.createElement('div');
    icono.id = 'bloc-icono';
    icono.className = 'bloc-icono';
    icono.hidden = true;
    document.body.appendChild(icono);
  }
  pintarBloc();
}

function toggleBloc() {
  estado.bloc.visible = !estado.bloc.visible;
  renderBloc();
}

function flotarBloc() {
  estado.bloc.flotante = true;
  estado.bloc.visible = false;
  renderBloc();
}

function anclarBloc() {
  estado.bloc.flotante = false;
  estado.bloc.visible = true;
  renderBloc();
}

function cerrarBloc() {
  estado.bloc.visible = false;
  renderBloc();
}

/* ----------------------------------------------- modo enfoque (temporizador) */

function crearEnfoqueDom() {
  if (typeof document === 'undefined' || !document.body) return null;
  const existente = $('#enfoque-panel');
  if (existente) return existente;
  const panel = document.createElement('div');
  panel.id = 'enfoque-panel';
  panel.className = 'enfoque-panel';
  panel.hidden = true;
  document.body.appendChild(panel);
  return panel;
}

function abrirEnfoque() {
  const e = estado.enfoque;
  e.visible = true;
  if (!e.corriendo && e.restante <= 0) e.restante = e.minutos * 60;
  crearEnfoqueDom();
  pintarEnfoque();
}

function cerrarEnfoque() {
  estado.enfoque.visible = false;
  const panel = $('#enfoque-panel');
  if (panel) panel.hidden = true;
}

function alternarEnfoquePanel() {
  if (estado.enfoque.visible) cerrarEnfoque();
  else abrirEnfoque();
}

function opcionesTareaEnfoque() {
  const tareas = (estado.datos?.tareas || [])
    .filter((t) => !t.hecha)
    .slice()
    .sort((a, b) => String(a.fecha || '9999').localeCompare(String(b.fecha || '9999')) || String(a.titulo).localeCompare(String(b.titulo)))
    .slice(0, 200);
  const actual = estado.enfoque.tareaId;
  return [
    `<option value="">Sin tarea concreta</option>`,
    ...tareas.map(
      (t) => `<option value="${esc(t.id)}" ${t.id === actual ? 'selected' : ''}>${esc(t.titulo)}${t.fecha ? ` · ${esc(fmtClaveCorta(t.fecha))}` : ''}</option>`,
    ),
  ].join('');
}

function pintarEnfoque() {
  const panel = $('#enfoque-panel');
  if (!panel) return;
  const e = estado.enfoque;
  panel.hidden = !e.visible;
  if (!e.visible) {
    actualizarBotonEnfoque();
    return;
  }

  const boton = e.corriendo ? 'Pausar' : e.restante > 0 && e.restante < e.minutos * 60 ? 'Seguir' : 'Empezar';
  panel.innerHTML = `
    <div class="enfoque-cabecera">
      <strong>◷ Modo enfoque</strong>
      <button type="button" class="bloc-boton" data-enfoque-cerrar title="Cerrar el temporizador">✕</button>
    </div>
    <div class="enfoque-reloj">
      <div class="enfoque-anillo" id="enfoque-anillo">
        <span id="enfoque-tiempo">${formatearCronometro(e.restante)}</span>
        <small id="enfoque-estado">${e.corriendo ? 'en marcha' : e.restante <= 0 ? 'completada' : e.restante < e.minutos * 60 ? 'en pausa' : 'lista'}</small>
      </div>
    </div>
    <div class="enfoque-duraciones">
      ${[15, 25, 50]
        .map((m) => `<button type="button" class="chip ${e.minutos === m ? 'activo' : ''}" data-enfoque-min="${m}">${m} min</button>`)
        .join('')}
    </div>
    <label class="enfoque-campo" for="enfoque-tarea">¿En qué te concentras?</label>
    <select id="enfoque-tarea">${opcionesTareaEnfoque()}</select>
    <div class="enfoque-acciones">
      <button type="button" class="btn btn-primario" id="enfoque-toggle" data-enfoque-toggle>${boton}</button>
      <button type="button" class="btn" data-enfoque-reiniciar>Reiniciar</button>
    </div>
    <label class="enfoque-check"><input type="checkbox" id="enfoque-hecha" ${e.alTerminarHecha ? 'checked' : ''}> Marcar la tarea elegida al terminar</label>
    <small class="pista">Hoy llevas ${leerEnfoqueHoy()} min de concentración · ${e.completadas} ${e.completadas === 1 ? 'sesión' : 'sesiones'} en esta ventana.</small>
  `;

  $$('#enfoque-panel [data-enfoque-cerrar]').forEach((b) => {
    b.onclick = cerrarEnfoque;
  });
  $$('#enfoque-panel [data-enfoque-min]').forEach((b) => {
    b.onclick = () => cambiarMinutosEnfoque(Number(b.dataset.enfoqueMin));
  });
  $$('#enfoque-panel [data-enfoque-toggle]').forEach((b) => {
    b.onclick = alternarEnfoque;
  });
  $$('#enfoque-panel [data-enfoque-reiniciar]').forEach((b) => {
    b.onclick = reiniciarEnfoque;
  });
  const select = $('#enfoque-tarea');
  if (select) {
    select.onchange = () => {
      estado.enfoque.tareaId = select.value;
    };
  }
  const check = $('#enfoque-hecha');
  if (check) {
    check.onchange = () => {
      estado.enfoque.alTerminarHecha = Boolean(check.checked);
    };
  }
  actualizarEnfoque();
}

function actualizarEnfoque() {
  const e = estado.enfoque;
  const tiempo = $('#enfoque-tiempo');
  if (tiempo) tiempo.textContent = formatearCronometro(e.restante);
  const texto = $('#enfoque-estado');
  if (texto) {
    texto.textContent = e.corriendo ? 'en marcha' : e.restante <= 0 ? 'completada' : e.restante < e.minutos * 60 ? 'en pausa' : 'lista';
  }
  const anillo = $('#enfoque-anillo');
  if (anillo) {
    const total = Math.max(1, e.minutos * 60);
    const avance = Math.min(100, Math.max(0, ((total - e.restante) / total) * 100));
    anillo.style.background = `conic-gradient(var(--acento) ${avance * 3.6}deg, rgba(148,163,184,.22) 0deg)`;
  }
  const toggle = $('#enfoque-toggle');
  if (toggle) {
    toggle.textContent = e.corriendo ? 'Pausar' : e.restante > 0 && e.restante < e.minutos * 60 ? 'Seguir' : 'Empezar';
  }
  actualizarBotonEnfoque();
}

function actualizarBotonEnfoque() {
  const boton = $('#btn-enfoque');
  if (!boton) return;
  const e = estado.enfoque;
  const activo = e.corriendo || (e.restante > 0 && e.restante < e.minutos * 60);
  boton.textContent = activo ? `◷ ${formatearCronometro(e.restante)}` : '◷ Enfoque';
  boton.classList.toggle('activo', activo);
  boton.title = activo ? 'Abrir el temporizador de concentración' : 'Empezar una sesión de concentración';
}

function iniciarEnfoque() {
  const e = estado.enfoque;
  if (e.corriendo) return;
  if (e.restante <= 0) e.restante = e.minutos * 60;
  e.corriendo = true;
  e.fin = Date.now() + e.restante * 1000;
  e.intervalo = setInterval(latidoEnfoque, 250);
  actualizarEnfoque();
}

function pausarEnfoque() {
  const e = estado.enfoque;
  if (!e.corriendo) return;
  e.restante = Math.max(0, Math.round((e.fin - Date.now()) / 1000));
  e.corriendo = false;
  if (e.intervalo !== null) clearInterval(e.intervalo);
  e.intervalo = null;
  actualizarEnfoque();
}

function alternarEnfoque() {
  if (estado.enfoque.corriendo) pausarEnfoque();
  else iniciarEnfoque();
}

function reiniciarEnfoque() {
  const e = estado.enfoque;
  if (e.intervalo !== null) clearInterval(e.intervalo);
  e.intervalo = null;
  e.corriendo = false;
  e.restante = e.minutos * 60;
  e.fin = 0;
  actualizarEnfoque();
}

function cambiarMinutosEnfoque(minutos) {
  const e = estado.enfoque;
  const valor = [15, 25, 50].includes(Number(minutos)) ? Number(minutos) : 25;
  if (e.corriendo) {
    aviso('Pausa la sesión antes de cambiar la duración', 'error');
    return;
  }
  e.minutos = valor;
  e.restante = valor * 60;
  pintarEnfoque();
}

function latidoEnfoque() {
  const e = estado.enfoque;
  if (!e.corriendo) return;
  e.restante = Math.max(0, Math.round((e.fin - Date.now()) / 1000));
  if (e.restante > 0) {
    actualizarEnfoque();
    return;
  }
  if (e.intervalo !== null) clearInterval(e.intervalo);
  e.intervalo = null;
  e.corriendo = false;
  e.completadas += 1;
  const tareaEnfoque = (estado.datos?.tareas || []).find((x) => x.id === e.tareaId);
  registrarSesionEnfoque({
    minutos: e.minutos,
    tareaId: e.tareaId || null,
    titulo: tareaEnfoque ? tareaEnfoque.titulo : 'Enfoque libre',
    asignaturaId: tareaEnfoque ? tareaEnfoque.asignaturaId : null,
  });
  sumarEnfoqueHoy(e.minutos);
  if (e.visible) pintarEnfoque();
  else actualizarBotonEnfoque();
  celebrar('¡Sesión de enfoque completada!');
  if (e.alTerminarHecha && e.tareaId) marcarTareaEnfoqueHecha();
}

async function marcarTareaEnfoqueHecha() {
  const t = (estado.datos?.tareas || []).find((x) => x.id === estado.enfoque.tareaId);
  if (!t || t.hecha) return;
  try {
    await mutar(`/api/tareas/${encodeURIComponent(t.id)}`, 'PATCH', { hecha: true }, `«${t.titulo}» marcada como hecha`);
  } catch {
    /* el aviso de error ya lo pone mutar */
  }
}

/** Lluvia breve de chispas para celebrar un logro sin librerias externas. */
function celebrar(mensaje = '') {
  if (mensaje) aviso(mensaje, 'bien');
  if (typeof document === 'undefined' || !document.body) return;
  const capa = document.createElement('div');
  capa.className = 'festejo';
  const colores = ['#7c9cff', '#34d399', '#fbbf24', '#f472b6', '#a78bfa', '#22d3ee'];
  for (let i = 0; i < 26; i++) {
    const chispa = document.createElement('i');
    chispa.className = 'festejo-chispa';
    if (typeof chispa.style?.setProperty === 'function') {
      chispa.style.setProperty('--x', `${Math.round((Math.random() - 0.5) * 560)}px`);
      chispa.style.setProperty('--y', `${Math.round(-90 - Math.random() * 240)}px`);
      chispa.style.setProperty('--g', `${Math.round(Math.random() * 360)}deg`);
      chispa.style.setProperty('--c', colores[i % colores.length]);
    }
    capa.appendChild(chispa);
  }
  document.body.appendChild(capa);
  setTimeout(() => capa.remove(), 1500);
}

/* --------------------------------------------------- mini objetivos: acciones */

async function crearMiniObjetivo(titulo, fecha = '') {
  const limpio = String(titulo || '').trim();
  if (!limpio) return;
  await mutar('/api/mini-objetivos', 'POST', { titulo: limpio, fecha: fecha || null }, `Objetivo «${limpio}» añadido`);
}

async function marcarMiniObjetivo(id, hecha) {
  await mutar(`/api/mini-objetivos/${encodeURIComponent(id)}`, 'PATCH', { hecha: Boolean(hecha) }, hecha ? 'Objetivo conseguido' : 'Objetivo de nuevo pendiente');
}

async function cambiarFechaMiniObjetivo(id, fecha) {
  await mutar(`/api/mini-objetivos/${encodeURIComponent(id)}`, 'PATCH', { fecha: fecha || null });
}

async function editarTituloMiniObjetivo(id, titulo) {
  const limpio = String(titulo || '').trim();
  if (!limpio) return;
  await mutar(`/api/mini-objetivos/${encodeURIComponent(id)}`, 'PATCH', { titulo: limpio });
}

async function borrarMiniObjetivo(id) {
  if (!confirm('¿Borrar este objetivo del bloc?')) return;
  await mutar(`/api/mini-objetivos/${encodeURIComponent(id)}`, 'DELETE', undefined, 'Objetivo borrado');
}

/* -------------------------------------------- panel de asignaturas (bandeja) */

function tareasDelPanel() {
  return (estado.datos ? estado.datos.tareas : []).filter((t) => t.enPanel);
}

function pintarBotonPanel() {
  const b = $('.panel-pend');
  if (b) b.textContent = String(tareasDelPanel().length || '');
}

/**
 * Las seis asignaturas del cuatri: las elegidas en horasAsignaturas. Si una
 * tarea del panel es de otra asignatura, se añade su columna para que no quede
 * escondida.
 */
function columnasPanel() {
  const seleccion = estado.datos.config.horasAsignaturas;
  const ids = Array.isArray(seleccion) ? seleccion : asignaturas().map((a) => a.id);
  const visibles = idsHorasVisibles(asignaturas(), seleccion);
  const elegidas = [...new Set(ids)]
    .filter((id) => visibles.has(id))
    .map((id) => porIdAsignatura(id))
    .filter(Boolean);
  const otras = [...new Set(tareasDelPanel().map((t) => t.asignaturaId || ''))]
    .filter((id) => !elegidas.some((a) => a.id === id))
    .map((id) => (id ? porIdAsignatura(id) : { id: '', nombre: 'Sin asignatura', corto: 'Sin asig.', color: '#94a3b8' }))
    .filter(Boolean);
  return [...elegidas, ...otras];
}

/**
 * Bandeja de tareas sin fecha, con una columna por asignatura y una sola fila.
 * Se pone debajo del calendario solo cuando se abre con el boton. Cada columna
 * muestra sus tareas ordenadas de menos a mas tiempo.
 */
function pintarPanelAsignaturas() {
  if (!estado.panel.visible) return;
  const columnas = columnasPanel();
  const tareas = tareasDelPanel().slice().sort((a, b) =>
    (a.duracionMin || 90) - (b.duracionMin || 90) ||
    (Number(b.prioridad) || 3) - (Number(a.prioridad) || 3) ||
    String(a.titulo || '').localeCompare(String(b.titulo || '')),
  );
  const deCelda = (id) => tareas.filter((t) => (t.asignaturaId || '') === id);

  const tarjeta = (t) => {
    const asig = porIdAsignatura(t.asignaturaId);
    const p = Number(t.prioridad) || 3;
    const color = asig ? esc(asig.color) : colorPrioridad(p);
    return `<div class="bloque bloque-tarea bloque-panel" style="border-left-color:${color}" data-tarea="${esc(t.id)}" draggable="true" role="button" tabindex="0" title="${esc(`${t.titulo} · ${t.duracionMin || 90} min · ${NOMBRES_PRIORIDAD[p]} · arrástrala al calendario o a otra asignatura`)}">
      <span class="b-titulo">${esc(t.titulo)}</span>
      <span class="b-hora">${t.duracionMin || 90} min · ${NOMBRES_PRIORIDAD[p]}</span>
    </div>`;
  };
  const celda = (a) => {
    const ts = deCelda(a.id);
    return `<div class="bandeja-celda" data-asignatura="${esc(a.id)}">
      ${ts.length ? ts.map(tarjeta).join('') : '<span class="bandeja-vacio">Sin tareas</span>'}
    </div>`;
  };

  const nodo = document.createElement('section');
  nodo.id = 'panel-asignaturas';
  nodo.className = 'bandeja';
  nodo.innerHTML = `
    <div class="bandeja-cabecera">
      <h2>Asignaturas <small>${tareas.length}</small></h2>
      <span>Arrastra cada tarea al calendario; están ordenadas de menos a más tiempo.</span>
    </div>
    <div class="bandeja-rejilla">
      ${columnas.map((a) => `<div class="bandeja-asig" style="border-top-color:${esc(a.color)}" title="${esc(a.nombre)}"><strong>${esc(a.corto || a.nombre)}</strong><span>${deCelda(a.id).length}</span></div>`).join('')}
      ${columnas.map((a) => celda(a)).join('')}
    </div>`;
  $('#vista-calendario').appendChild(nodo);

  $$('.bloque-panel').forEach((b) => {
    b.onclick = () => {
      const t = estado.datos.tareas.find((x) => x.id === b.dataset.tarea);
      if (t) abrirModalTarea(t);
    };
  });
}

function pintarCalendario() {
  const barra = conmutadorCalendario();
  if (estado.modoCalendario === 'semana') pintarSemanal(barra);
  else if (estado.modoCalendario === 'anio') pintarAnual(barra);
  else pintarMensual(barra);
  $$('.conmutador-btn').forEach((b) => {
    b.onclick = () => {
      estado.modoCalendario = b.dataset.modo;
      pintar();
    };
  });
  const botonPanel = $('#panel-toggle');
  if (botonPanel) botonPanel.onclick = () => { estado.panel.visible = !estado.panel.visible; pintar(); };
  pintarPanelAsignaturas();
  pintarBotonPanel();
  engancharArrastre();
  pintarBarritaAsignaturas();
}

/* ------------------------------------------------------------- vista mensual */

function pintarMensual(barra) {
  const { anio, mes } = estado.mes;
  const primerDia = new Date(Date.UTC(anio, mes, 1));
  const desplaz = (primerDia.getUTCDay() + 6) % 7;
  const inicio = new Date(Date.UTC(anio, mes, 1 - desplaz));
  const total = new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate();

  const porDia = new Map();
  for (const ev of estado.datos.eventos) {
    const k = claveFecha(ev.inicio);
    if (!porDia.has(k)) porDia.set(k, []);
    porDia.get(k).push(ev);
  }
  const tareasPorDia = new Map();
  for (const t of estado.datos.tareas) {
    if (!t.fecha) continue;
    if (!tareasPorDia.has(t.fecha)) tareasPorDia.set(t.fecha, []);
    tareasPorDia.get(t.fecha).push(t);
  }

  const celdas = [];
  for (let i = 0; i < desplaz; i++) celdas.push({ fecha: null });
  for (let d = 1; d <= total; d++) {
    const clave = `${anio}-${String(mes + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    celdas.push({ fecha: clave, dia: d, otroMes: false });
  }
  while (celdas.length % 7 !== 0) celdas.push({ fecha: null });

  const hoy = hoyClave();
  const eventosHoy = porDia.get(hoy) || [];

  // Los examenes se rotulan aqui mismo, sin tener que pinchar el dia: es la
  // informacion que se mira al entrar en el mes.
  const examenesPorDia = new Map();
  for (const t of estado.datos.tareas) {
    if (t.tipo !== 'examen' || !t.fecha) continue;
    if (!examenesPorDia.has(t.fecha)) examenesPorDia.set(t.fecha, []);
    examenesPorDia.get(t.fecha).push(t);
  }
  const rotuloExamen = (t) => {
    const a = porIdAsignatura(t.asignaturaId);
    return a ? `Examen de ${a.corto}` : 'Examen';
  };

  $('#vista-calendario').innerHTML = `
    ${barra}
    <div class="cal-cabecera">
      <h2>${esc(capitalizar(new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' }).format(new Date(Date.UTC(anio, mes, 15)))))}</h2>
      <div class="grupo">
        <button class="btn btn-mini" id="mes-anterior">‹ Anterior</button>
        <button class="btn btn-mini" id="mes-siguiente">Siguiente ›</button>
        <button class="btn btn-mini hoy-btn" id="mes-hoy">Hoy</button>
      </div>
    </div>
    <div class="cal-rejilla">
      <div class="cal-dow cal-dow-sem">Sem</div>
      ${DIAS_CORTOS.map((d) => `<div class="cal-dow">${d}</div>`).join('')}
      ${Array.from({ length: celdas.length / 7 }, (_, fila) => {
        const lunes = sumarDias(claveFecha(inicio.getTime()), fila * 7);
        const etiqueta = `${lunes.slice(8, 10)}/${lunes.slice(5, 7)}`;
        return `<button type="button" class="cal-semana" data-semana="${lunes}" title="Ir a la semana del ${etiqueta}"><span>Sem</span><small>${etiqueta}</small></button>
          ${celdas
            .slice(fila * 7, fila * 7 + 7)
            .map((c) => {
              if (!c.fecha) return '<div></div>';
              const evs = porDia.get(c.fecha) || [];
              const ts = (tareasPorDia.get(c.fecha) || []).filter((t) => !t.hecha);
              const examenes = (examenesPorDia.get(c.fecha) || []).filter((t) => !t.hecha);
              const colores = [...new Set(evs.map((e) => e.color))].slice(0, 6);
              const tintesClase = evs.filter((e) => e.tipo === 'clase' || e.tipo === 'laboratorio').map((e) => e.color);
              const tintesTarea = ts.map((t) => porIdAsignatura(t.asignaturaId)?.color);
              const tintes = [...new Set([...tintesClase, ...tintesTarea].filter(Boolean))].slice(0, 3);
              const estiloTinte = tintes.length
                ? ` style="--tinte-a:${esc(tintes[0])};--tinte-b:${esc(tintes[1] || tintes[0])};--tinte-c:${esc(tintes[2] || tintes[0])}"`
                : '';
              const urgente = ts.filter((t) => Number(t.prioridad) >= 4).length;
              const hayExamen = examenes.length > 0;
              return `<button class="cal-dia ${c.fecha === hoy ? 'hoy' : ''} ${estado.diaSel === c.fecha ? 'sel' : ''} ${hayExamen ? 'con-examen' : ''} ${tintes.length ? 'con-tinte' : ''}" data-dia="${c.fecha}"${estiloTinte}>
                <span class="num">${c.dia}</span>
                <span class="marca">${colores.map((col) => `<i style="background:${esc(col)}"></i>`).join('')}</span>
                ${hayExamen ? `<span class="rotulo-examen">✎ ${esc(examenes.map(rotuloExamen).join(' · '))}</span>` : ''}
                ${urgente ? `<span class="cuenta urgente">${urgente} urgente${urgente === 1 ? '' : 's'}</span>` : ''}
                ${evs.length ? `<span class="cuenta">${evs.length} ev</span>` : ''}
                ${ts.length ? `<span class="cuenta pend">${ts.length} tarea${ts.length === 1 ? '' : 's'}</span>` : ''}
              </button>`;
            })
            .join('')}`;
      }).join('')}
    </div>

    <div class="seccion" style="margin-top:22px">
      <h2>Leyenda <small>${asignaturasActivas().length} asignaturas · pincha una para cambiarla</small></h2>
      <div class="chips">${asignaturasActivas().map((a) => `<button class="chip chip-asig" data-asig-abrir="${esc(a.id)}" title="Modificar o borrar ${esc(a.nombre)}"><i class="punto" style="background:${esc(a.color)}"></i>${esc(a.nombre)}</button>`).join('')}
      ${estado.datos.fuentes?.google && !estado.datos.fuentes.google.sinConfigurar ? '<span class="chip"><i class="punto" style="background:#8892b0"></i>Google Calendar</span>' : ''}</div>
    </div>

    <div id="detalle-dia" class="seccion"></div>
  `;

  $('#mes-anterior').onclick = () => {
    estado.mes = mes === 0 ? { anio: anio - 1, mes: 11 } : { anio, mes: mes - 1 };
    pintarCalendario();
  };
  $('#mes-siguiente').onclick = () => {
    estado.mes = mes === 11 ? { anio: anio + 1, mes: 0 } : { anio, mes: mes + 1 };
    pintarCalendario();
  };
  $('#mes-hoy').onclick = () => {
    const a = new Date();
    estado.mes = { anio: a.getFullYear(), mes: a.getMonth() };
    estado.diaSel = hoyClave();
    pintarCalendario();
  };
  $$('.cal-dia').forEach((b) => {
    b.onclick = () => {
      estado.diaSel = estado.diaSel === b.dataset.dia ? null : b.dataset.dia;
      pintarCalendario();
    };
  });
  $$('.cal-semana').forEach((b) => {
    b.onclick = () => {
      estado.modoCalendario = 'semana';
      estado.semana = b.dataset.semana;
      estado.diaSel = null;
      pintarCalendario();
    };
  });
  enlazarAsignaturas();
  pintarDetalleDia(estado.diaSel || (eventosHoy.length ? hoy : null));
}

/* ------------------------------------------------------------ vista semanal */

// Reparte en carriles los bloques que se pisan en la misma franja. Sin esto un
// bloque tapa al siguiente y parece que falta una clase. `piezas` son objetos
// {inicio, fin} en minutos ya acotados a la rejilla; se les anade lane/ancho/
// izquierda y se devuelven.
function repartirEnLanes(piezas) {
  const grupos = [];
  let grupo = null;
  for (const p of piezas) {
    if (p.fin <= p.inicio) continue;
    // Un grupo abierto se cierra cuando ya no hay nada que lo solape.
    if (!grupo || p.inicio >= grupo.fin) {
      grupo = { piezas: [], fin: 0 };
      grupos.push(grupo);
    }
    grupo.piezas.push(p);
    grupo.fin = Math.max(grupo.fin, p.fin);
  }
  for (const g of grupos) {
    const finCarril = [];
    for (const p of g.piezas) {
      let carril = 0;
      while (carril < finCarril.length && finCarril[carril] > p.inicio) carril++;
      if (carril === finCarril.length) finCarril.push(p.fin);
      else finCarril[carril] = p.fin;
      p.lane = carril;
    }
    const n = finCarril.length;
    for (const p of g.piezas) {
      p.ancho = 1 / n;
      p.izquierda = p.lane / n;
    }
  }
  for (const p of piezas) {
    if (p.ancho === undefined) {
      p.ancho = 1;
      p.izquierda = 0;
    }
  }
  return piezas;
}

// Parte de un bloque: posicion vertical, alto y carril horizontal. El margen de
// 2px reproduce el aspecto de antes cuando el bloque va solo a ancho completo.
function cajaBloque(inicio, alto, colocacion = {}) {
  const ancho = colocacion.ancho || 1;
  const izquierda = colocacion.izquierda || 0;
  return `top:${(inicio - HORA_INICIO) * PX_POR_MIN}px;height:${alto}px;left:calc(${izquierda * 100}% + 2px);width:calc(${ancho * 100}% - 4px);right:auto;`;
}

function pintarSemanal(barra) {
  const hoy = hoyClave();
  const lunes = estado.semana || lunesDe(hoy);
  estado.semana = lunes;
  const dias = Array.from({ length: 7 }, (_, i) => sumarDias(lunes, i));
  const altoTotal = (HORA_FIN - HORA_INICIO) * PX_POR_MIN;

  const eventosPorDia = new Map();
  for (const ev of estado.datos.eventos) {
    const k = claveFecha(ev.inicio);
    if (k < dias[0] || k > dias[6]) continue;
    if (!eventosPorDia.has(k)) eventosPorDia.set(k, []);
    eventosPorDia.get(k).push(ev);
  }
  const tareasPorDia = new Map();
  for (const t of estado.datos.tareas) {
    if (!t.fecha || t.fecha < dias[0] || t.fecha > dias[6]) continue;
    if (!tareasPorDia.has(t.fecha)) tareasPorDia.set(t.fecha, []);
    tareasPorDia.get(t.fecha).push(t);
  }

  const franjas = [];
  for (let m = HORA_INICIO; m < HORA_FIN; m += 60) franjas.push(m);

  const bloqueEvento = (ev, colocacion = {}) => {
    const a = Math.max(HORA_INICIO, minutosDe(ev.inicio));
    const b = Math.min(HORA_FIN, minutosDe(ev.fin));
    if (b <= a) return '';
    const alto = Math.max(16, (b - a) * PX_POR_MIN - 2);
    const titulo = `${ev.etiqueta || ev.titulo} · ${horaDeMinutos(a)}`;
    // El gimnasio se puede mover arrastrandolo a otra franja y quitar con la
    // cruz. Las dos cosas van por fecha: el bloque es una sesion suelta, no la
    // plantilla del dia.
    if (ev.fuente === 'gimnasio') {
      const fecha = claveFecha(ev.inicio);
      // La franja real del evento, no la recortada a la rejilla: si el gimnasio
      // empieza antes de las 8:00 el bloque se pinta igual, y al arrastrarlo hay
      // que saber la hora de verdad.
      const franja = horaDeMinutos(minutosDe(ev.inicio));
      return `<div class="bloque bloque-gim" style="${cajaBloque(a, alto, colocacion)}" draggable="true" data-gim-fecha="${fecha}" data-gim-franja="${franja}" title="${esc(`${titulo} · arrástrala a otra franja para moverla`)}">
        <span class="b-titulo">Gimnasio</span>
        <span class="b-hora">${horaDeMinutos(a)}</span>
        <button class="b-quitar" data-quitar-gim="${fecha}|${franja}" title="Quitar esta sesión de gimnasio" aria-label="Quitar esta sesión de gimnasio">✕</button>
      </div>`;
    }
    const est = asistenciaDe(ev);
    const col = COLORES_ASISTENCIA[est];
    return `<div class="bloque bloque-clase ${col ? `asist-${col.clase}` : ''}" style="${cajaBloque(a, alto, colocacion)}border-left-color:${esc(ev.color)}" data-evento="${esc(ev.uid)}" title="${esc(`${titulo} · ${descripcionAsistencia(ev)}`)}">
      <span class="b-titulo">${esc(ev.etiqueta || ev.titulo)}</span>
      <span class="b-hora">${horaDeMinutos(a)}</span>
    </div>`;
  };

  const bloqueTarea = (t, colocacion = {}) => {
    if (!t.hora) return '';
    const a = Math.max(HORA_INICIO, minutosDeHora(t.hora));
    const b = Math.min(HORA_FIN, minutosDeHora(t.hora) + (t.duracionMin || 90));
    if (b <= a) return '';
    const alto = Math.max(16, (b - a) * PX_POR_MIN - 2);
    const esExamen = t.tipo === 'examen';
    const asig = porIdAsignatura(t.asignaturaId);
    // El examen se rotula con la asignatura: "Examen de EDA II". Si no tiene, es aparte.
    const titulo = esExamen ? `Examen ${asig ? `de ${asig.corto}` : 'aparte'}` : (asig ? `${asig.corto} · ${t.titulo}` : t.titulo);
    const borde = esExamen ? 'var(--mal)' : colorPrioridad(t.prioridad);
    const p = Number(t.prioridad) || 3;
    return `<div class="bloque bloque-tarea ${t.hecha ? 'hecha' : ''} ${esExamen ? 'es-examen' : ''}" style="${cajaBloque(minutosDeHora(t.hora), alto, colocacion)}border-left-color:${borde}" data-tarea="${esc(t.id)}" role="button" tabindex="0" draggable="true" title="${esc(`${titulo} · ${t.hora} · ${NOMBRES_PRIORIDAD[p]} · arrástrala a otro hueco para moverla`)}">
      <span class="b-titulo">${esc(titulo)}</span>
      <span class="b-hora">${esc(t.hora)}</span>
      ${!t.hecha ? `<button class="b-mas" data-mover-mas-tarea="${esc(t.id)}" title="Pasar al día siguiente" aria-label="Pasar al día siguiente">→</button>` : ''}
    </div>`;
  };

  const columna = (fecha) => {
    const evs = (eventosPorDia.get(fecha) || []).slice().sort((a, b) => a.inicio - b.inicio);
    // Lo mas urgente primero; a igual hora, lo mas largo antes. Asi el bloque que
    // se ve arriba es el que hay que atacar primero.
    const ts = (tareasPorDia.get(fecha) || []).slice().sort((a, b) => {
      if (Boolean(a.hora) !== Boolean(b.hora)) return a.hora ? -1 : 1;
      if (a.hora !== b.hora) return (a.hora || '').localeCompare(b.hora || '');
      const prioridad = (Number(b.prioridad) || 3) - (Number(a.prioridad) || 3);
      return prioridad !== 0 ? prioridad : (b.duracionMin || 90) - (a.duracionMin || 90);
    });
    const sueltas = ts.filter((t) => !t.hora);
    // Clases y tareas con hora compiten por el mismo hueco: se reparten juntas
    // en carriles para que ninguna tape a la otra.
    const piezas = repartirEnLanes(
      [
        ...evs.map((ev) => {
          const a = Math.max(HORA_INICIO, minutosDe(ev.inicio));
          const b = Math.min(HORA_FIN, minutosDe(ev.fin));
          return { clase: 'evento', ref: ev, inicio: a, fin: b };
        }),
        ...ts.filter((t) => t.hora).map((t) => {
          const a = Math.max(HORA_INICIO, minutosDeHora(t.hora));
          const b = Math.min(HORA_FIN, minutosDeHora(t.hora) + (t.duracionMin || 90));
          return { clase: 'tarea', ref: t, inicio: a, fin: b };
        }),
      ].sort((x, y) => x.inicio - y.inicio),
    );
    const celdas = franjas
      .map(
        (m) =>
          `<div class="celda-hora" data-fecha="${fecha}" data-hora="${horaDeMinutos(m)}" style="top:${(m - HORA_INICIO) * PX_POR_MIN}px;height:${60 * PX_POR_MIN}px" title="Añadir a las ${horaDeMinutos(m)}"></div>`,
      )
      .join('');
    const chip = (t) => {
      const asig = porIdAsignatura(t.asignaturaId);
      const p = Number(t.prioridad) || 3;
      const texto = t.tipo === 'examen' ? `✎ Examen ${asig ? `de ${asig.corto}` : 'aparte'}` : t.titulo;
      // Arrastrable: los repasos y el estudio de exámenes nacen sin hora, y se
      // colocan donde te cuadre soltándolos en la franja. Al caer se pone a una
      // hora, y si luego quieres otro momento se cambia desde su modal.
      const flecha = !t.hecha ? `<button class="b-mas-chip" data-mover-mas="${esc(t.id)}" title="Pasar al día siguiente" aria-label="Pasar al día siguiente">→</button>` : '';
      return `<button class="chip-dia ${t.tipo === 'examen' ? 'es-examen' : ''}" data-tarea="${esc(t.id)}" draggable="true" title="${esc(`${texto} · ${NOMBRES_PRIORIDAD[p]} · arrástrala a una hora`)}">${esc(texto)}</button>${flecha}`;
    };
    return `<div class="sem-col ${fecha === hoy ? 'hoy' : ''}">
      <div class="sem-rejilla" style="height:${altoTotal}px">${celdas}${piezas.map((p) => (p.clase === 'evento' ? bloqueEvento(p.ref, p) : bloqueTarea(p.ref, p))).join('')}</div>
      ${sueltas.length ? `<div class="sem-todo">${sueltas.map(chip).join('')}</div>` : ''}
    </div>`;
  };

  const rotulo = `${dias[0].split('-').reverse().join('/')} – ${dias[6].split('-').reverse().join('/')}`;

  $('#vista-calendario').innerHTML = `
    ${barra}
    <div class="cal-cabecera">
      <h2>Semana del ${rotulo}</h2>
      <div class="grupo">
        <button class="btn btn-mini" id="sem-anterior">‹ Anterior</button>
        <button class="btn btn-mini" id="sem-siguiente">Siguiente ›</button>
        <button class="btn btn-mini hoy-btn" id="sem-hoy">Esta semana</button>
        <button class="btn btn-mini" id="colocar-pendientes" title="Coloca las tareas pendientes sin hora en su hueco y rellena hasta 3 h/día con sesiones de estudio">⇥ Colocar pendientes</button>
        <button class="btn btn-mini" id="plan-estudio" title="Genera las sesiones de estudio para que cada semana con clase llegue a la meta de horas; las semanas sin clase, 2 h por la tarde. De hoy hasta los exámenes">▦ Plan 50 h/semana</button>
      </div>
    </div>
    <div class="semana">
      <div class="sem-cabecera">
        <div class="sem-esquina">GMT+${new Date().getTimezoneOffset() / -60 | 0}</div>
        ${dias
          .map((fecha, i) => {
            const dia = fecha.split('-').map(Number)[2];
            const pendientes = (tareasPorDia.get(fecha) || []).filter((t) => !t.hecha && t.tipo !== 'examen').length;
            const alLunes = i === 6 && pendientes ? `<button class="btn-lunes" data-al-lunes="${fecha}" title="Mover las ${pendientes} tareas pendientes al lunes siguiente, respetando la hora y los descansos">→ Lunes</button>` : '';
            return `<div class="sem-dia ${fecha === hoy ? 'hoy' : ''} ${i > 4 ? 'finde' : ''}"><strong>${DIAS_CORTOS[i]}</strong><span>${dia}</span>${pendientes ? `${alLunes}<button class="btn-descanso" data-descanso="${fecha}" title="Día de descanso: pasar las ${pendientes} tareas pendientes a la bandeja de Asignaturas">☾  descanso</button>` : ''}</div>`;
          })
          .join('')}
      </div>
      <div class="sem-cuerpo">
        <div class="sem-horas" style="height:${altoTotal}px">
          ${franjas.map((m) => `<div class="sem-hora" style="height:${60 * PX_POR_MIN}px">${horaDeMinutos(m)}</div>`).join('')}
        </div>
        <div class="sem-columnas">${dias.map(columna).join('')}</div>
      </div>
    </div>
    <p class="pista">Pincha en un hueco para crear una tarea a esa hora. Las de todo el dia, sin hora, salen encima de la columna: <strong>arrástralas</strong> a una franja y se pondrán ahí una hora. Pincha una clase para marcar si has ido o esconderla.</p>
  `;

  $('#sem-anterior').onclick = () => { estado.semana = sumarDias(lunes, -7); pintarCalendario(); };
  $('#sem-siguiente').onclick = () => { estado.semana = sumarDias(lunes, 7); pintarCalendario(); };
  $('#sem-hoy').onclick = () => { estado.semana = lunesDe(hoy); pintarCalendario(); };
  $('#colocar-pendientes').onclick = colocarPendientesCalendario;
  $('#plan-estudio').onclick = planEstudioCalendario;

  $$('.btn-descanso').forEach((b) => {
    b.onclick = () => marcarDiaDescanso(b.dataset.descanso);
  });

  $$('.btn-lunes').forEach((b) => {
    b.onclick = () => moverDiaAlLunes(b.dataset.alLunes);
  });
  $$('.b-mas, .b-mas-chip').forEach((b) => {
    // La flecha vive dentro del bloque (ahora un div) o junto al chip: su click
    // no debe abrir el modal de la tarea, por eso se corta la propagacion.
    b.onclick = (ev) => {
      ev.stopPropagation();
      moverAlDiaSiguiente(b.dataset.moverMas);
    };
  });

  $$('.celda-hora').forEach((celda) => {
    celda.onclick = () => abrirModalTarea(null, { fecha: celda.dataset.fecha, hora: celda.dataset.hora });
  });
  $$('.bloque-tarea, .chip-dia').forEach((b) => {
    b.onclick = () => {
      const t = estado.datos.tareas.find((x) => x.id === b.dataset.tarea);
      if (t) abrirModalTarea(t);
    };
  });
  $$('.bloque-clase').forEach((b) => {
    b.onclick = (ev) => {
  if (ev.target.closest('[data-estrellas]')) return;
      const e = estado.datos.eventos.find((x) => x.uid === b.dataset.evento);
      if (e) abrirModalClase(e);
    };
  });
  $$('.estrellas-rapidas').forEach((s) => {
    s.onclick = (ev) => {
      ev.stopPropagation();
      const e = estado.datos.eventos.find((x) => x.uid === s.dataset.estrellas);
      if (e) abrirModalEstrellasClase(e);
    };
  });
  // La cruz quita la sesion de gimnasio de ese dia. Se pide confirmacion porque
  // es algo que no se puede deshacer desde ahi: la plantilla se queda igual.
  $$('[data-quitar-gim]').forEach((b) => {
    b.onclick = async (ev) => {
      ev.stopPropagation();
      const [fecha, franja] = b.dataset.quitarGim.split('|');
      if (!confirm(`¿Quitar el gimnasio del ${fecha} a las ${franja}?`)) return;
      try {
        await api('/api/gimnasio/quitar', { method: 'POST', cuerpo: { fecha, franja } });
        await cargar(true);
        aviso('Sesión de gimnasio quitada', 'bien');
      } catch (error) {
        aviso(error.message, 'error');
      }
    };
  });
}

/**
 * La franja de gimnasio mas cercana a una hora, para poder soltar en cualquier
 * punto de la rejilla y no tener que caer justo en la marca. Sin franjas
 * definidas no hay nada a lo que moverse.
 */
function franjaGimnasioMasCercana(hora) {
  const franjas = estado.datos.gimnasio?.franjas || [];
  if (!franjas.length) return null;
  const objetivo = minutosDeHora(hora);
  return franjas.reduce((mejor, f) => (Math.abs(minutosDeHora(f) - objetivo) < Math.abs(minutosDeHora(mejor) - objetivo) ? f : mejor));
}

/**
 * Arrastrar una tarjeta a la rejilla. Al soltarla en una franja se le pone esa
 * fecha y esa hora; si no tenía duración se le da una hora de estudio, y si ya
 * estaba colocada (bloque) conserva la que tenía. Sirve tanto para las tarjetas
 * sin hora del panel como para mover de franja una tarea ya colocada.
 *
 * Las sesiones de gimnasio se arrastran igual, pero al destino mas cercano: la
 * rejilla del calendario va por horas en punto y las franjas del gimnasio son de
 * 90 minutos desde las 08:30.
 */
function engancharArrastre() {
  let arrastrando = null;

  const enganchar = (el) => {
    el.addEventListener('dragstart', (ev) => {
      arrastrando = el.dataset.tarea
        ? { tipo: 'tarea', id: el.dataset.tarea }
        : { tipo: 'gimnasio', fecha: el.dataset.gimFecha, franja: el.dataset.gimFranja };
      ev.dataTransfer.effectAllowed = 'move';
      // Sin setData, Firefox no arranca el arrastre. El tipo debe ser texto
      // plano: poner 'text/html' o similar hace que exploradores distintos
      // ignoren el evento.
      ev.dataTransfer.setData('text/plain', arrastrando.tipo === 'tarea' ? arrastrando.id : '');
      el.classList.add('arrastrando');
    });
    el.addEventListener('dragend', () => {
      arrastrando = null;
      el.classList.remove('arrastrando');
    });
  };

  $$('.chip-dia[draggable="true"], .bloque-tarea[draggable="true"], .bloque-gim[draggable="true"]').forEach(enganchar);

  const soltar = async (ev, celda) => {
    celda.classList.remove('soltar-aqui');
    if (!arrastrando) return;
    ev.preventDefault();
    const alPanel = celda.classList.contains('bandeja-celda');
    if (alPanel && arrastrando.tipo !== 'tarea') return;

    if (arrastrando.tipo === 'gimnasio') {
      const destino = franjaGimnasioMasCercana(celda.dataset.hora);
      if (!destino) {
        aviso('Primero define la ventana del gimnasio para poder moverlo', 'error');
        return;
      }
      try {
        await api('/api/gimnasio/mover', {
          method: 'POST',
          cuerpo: {
            origen: { fecha: arrastrando.fecha, franja: arrastrando.franja },
            destino: { fecha: celda.dataset.fecha, franja: destino },
          },
        });
        await cargar(true);
        aviso(`Gimnasio movido a ${celda.dataset.fecha} ${destino}`, 'bien');
      } catch (error) {
        aviso(error.message, 'error');
      }
      return;
    }

    const t = estado.datos.tareas.find((x) => x.id === arrastrando.id);
    if (!t) return;
    const cambios = alPanel
      ? { fecha: null, hora: null, enPanel: true, asignaturaId: celda.dataset.asignatura }
      : { fecha: celda.dataset.fecha, hora: celda.dataset.hora, enPanel: false, duracionMin: t.duracionMin || 60 };
    try {
      await api(`/api/tareas/${encodeURIComponent(arrastrando.id)}`, {
        method: 'PATCH',
        cuerpo: cambios,
      });
      await cargar(true);
      aviso(alPanel
        ? `${t.titulo} · fila ${celda.dataset.fila} de ${porIdAsignatura(celda.dataset.asignatura)?.corto || 'sin asignatura'}`
        : `${t.titulo} · ${celda.dataset.fecha} ${celda.dataset.hora}`, 'bien');
    } catch (error) {
      aviso(error.message, 'error');
    }
  };

  $$('.celda-hora, .bandeja-celda').forEach((celda) => {
    celda.addEventListener('dragover', (ev) => {
      if (!arrastrando) return;
      if (celda.classList.contains('bandeja-celda') && arrastrando.tipo !== 'tarea') return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'move';
      celda.classList.add('soltar-aqui');
    });
    celda.addEventListener('dragleave', () => celda.classList.remove('soltar-aqui'));
    celda.addEventListener('drop', (ev) => soltar(ev, celda));
  });
}

/**
 * Te tomas el día libre: las tareas pendientes de esa fecha vuelven a la
 * bandeja de Asignaturas, sin fecha ni hora, para arrastrarlas al calendario
 * cuando quieras. Solo se pide confirmación: no se pierde nada.
 */
async function marcarDiaDescanso(fecha) {
  const pendientes = estado.datos
    ? estado.datos.tareas.filter((t) => t.fecha === fecha && !t.hecha && t.tipo !== 'examen')
    : [];
  if (!pendientes.length) {
    aviso('Ese día no tiene tareas pendientes que mover', 'error');
    return;
  }
  const [anio, mes, dia] = fecha.split('-').map(Number);
  const texto = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(Date.UTC(anio, mes - 1, dia)));
  const si = await confirmar({
    titulo: 'Día de descanso',
    texto: `Se pasarán ${pendientes.length} tarea(s) pendiente(s) de ${capitalizar(texto)} a la bandeja de Asignaturas, sin fecha. Después puedes arrastrarlas al calendario.`,
    boton: 'Pasar a Asignaturas',
  });
  if (!si) return;
  try {
    await api('/api/dia-descanso', { method: 'POST', cuerpo: { fecha } });
    // Se abre la bandeja para que se vea dónde han ido a parar las tareas.
    estado.panel.visible = true;
    await cargar(true);
    aviso(`${pendientes.length} tarea(s) pasadas a Asignaturas. Arrástralas al calendario cuando quieras.`, 'bien');
  } catch (error) {
    aviso(error.message, 'error');
  }
}

/**
 * Pasa una tarea concreta al día siguiente (un domingo cae al lunes). El
 * servidor conserva la hora si cumple las reglas de reajuste (no pisa la hora
 * previa a la primera clase ni el descanso de comer) y, si no, busca la
 * primera alternativa válida de ese día. Los exámenes se mueven pidiendo
 * confirmación: cambiarlos por accidente es caro.
 */
async function moverAlDiaSiguiente(id) {
  const t = estado.datos.tareas.find((x) => x.id === id);
  if (!t) return;
  if (t.tipo === 'examen') {
    const si = await confirmar({
      titulo: 'Mover examen',
      texto: `El examen "${t.titulo}" (${t.fecha}) pasará al día siguiente. ¿Lo muevo?`,
      boton: 'Mover examen',
    });
    if (!si) return;
  }
  try {
    const r = await api('/api/tareas/mover-dia', { method: 'POST', cuerpo: { id } });
    await cargar(true);
    const m = r.movidas[0];
    if (m) {
      aviso(m.hora ? `Movida a ${m.fecha} a las ${m.hora}` : `Movida a ${m.fecha}`, 'bien');
    } else {
      aviso('No se pudo mover: no hay hueco en los próximos días', 'error');
    }
  } catch (error) {
    aviso(error.message, 'error');
  }
}

/**
 * Pasa al lunes todas las tareas pendientes de un domingo con las reglas de
 * reajuste. Se confirma igual que el descanso: no se pierde nada, solo cambia
 * el día (y a veces la hora si no quedaba libre).
 */
async function moverDiaAlLunes(fecha) {
  const pendientes = estado.datos
    ? estado.datos.tareas.filter((t) => t.fecha === fecha && !t.hecha && t.tipo !== 'examen')
    : [];
  if (!pendientes.length) {
    aviso('Ese día no tiene tareas pendientes que mover', 'error');
    return;
  }
  const [anio, mes, dia] = fecha.split('-').map(Number);
  const texto = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(Date.UTC(anio, mes - 1, dia)));
  const si = await confirmar({
    titulo: 'Pasar al lunes',
    texto: `Se moverán ${pendientes.length} tarea(s) pendiente(s) de ${capitalizar(texto)} a los próximos días, empezando por el lunes; se conserva la hora si es válida y se respetan las reglas de descanso.`,
    boton: 'Mover al lunes',
  });
  if (!si) return;
  try {
    const r = await api('/api/tareas/mover-dia', { method: 'POST', cuerpo: { fecha } });
    await cargar(true);
    const movidas = r.movidas.length;
    const sinHueco = r.sinColocar.length;
    if (movidas && !sinHueco) aviso(`${movidas} tarea(s) pasada(s) a los próximos días`, 'bien');
    else if (movidas && sinHueco) aviso(`${movidas} pasada(s) · ${sinHueco} sin hueco en los próximos días: revísalas`, '');
    else if (sinHueco) aviso(`${sinHueco} tarea(s) sin sitio: revísalas a mano`, 'error');
  } catch (error) {
    aviso(error.message, 'error');
  }
}

/**
 * Coloca de golpe las tareas pendientes sin hora en su hueco y rellena con
 * sesiones de estudio nuevas los días con trabajo hasta el tope de 3 h/día.
 * Todo lo decide el servidor respetando la hora previa a la primera clase y el
 * descanso de comer. Se confirma porque crea tareas nuevas.
 */
async function colocarPendientesCalendario() {
  const pendientes = estado.datos
    ? estado.datos.tareas.filter((t) => !t.hecha && t.tipo !== 'examen' && !t.hora)
    : [];
  const si = await confirmar({
    titulo: 'Colocar tareas pendientes',
    texto: pendientes.length
      ? `Se colocarán ${pendientes.length} tarea(s) sin hora en su hueco y se rellenarán hasta 3 h/día con sesiones de estudio nuevas. Las tareas que ya tienen hora no se tocan.`
      : 'No hay tareas sin hora, pero se rellenarán los días con trabajo hasta 3 h/día con sesiones de estudio nuevas.',
    boton: 'Colocar pendientes',
  });
  if (!si) return;
  try {
    const r = await api('/api/tareas/colocar-pendientes', { method: 'POST', cuerpo: {} });
    await cargar(true);
    const partes = [`${r.colocadas.length} tarea(s) colocada(s)`];
    if (r.generadas.length) partes.push(`${r.generadas.length} sesión(es) nueva(s)`);
    if (r.sinColocar.length) partes.push(`${r.sinColocar.length} sin hueco`);
    aviso(partes.join(' · '), r.sinColocar.length ? '' : 'bien');
  } catch (error) {
    aviso(error.message, 'error');
  }
}

/**
 * Cierra el dia: el servidor propone donde colocar las tareas pendientes de
 * hoy sin tocar examenes. Se ensena el plan antes de aplicarlo y, al terminar,
 * el aviso permite deshacer con las fechas originales.
 */
async function abrirCierreDia() {
  let preview;
  try {
    preview = await api('/api/cierre-dia', { method: 'POST', cuerpo: { fecha: hoyClave(), simular: true } });
  } catch (error) {
    aviso(error.message, 'error');
    return;
  }
  if (!preview.movidas.length && !preview.sinColocar.length) {
    aviso(
      preview.fijas && preview.fijas.length
        ? 'Solo queda algún examen: no se mueve de su fecha'
        : 'No hay tareas pendientes que recolocar hoy',
      'bien',
    );
    return;
  }

  const filas = preview.movidas
    .map((m) => {
      const t = estado.datos.tareas.find((x) => x.id === m.id);
      return `<div class="fila-cierre">
        <span>${t ? tipoDef(t.tipo).icono : '•'} ${esc(m.titulo)}</span>
        <strong>${esc(fmtClaveCorta(m.fecha))}${m.hora ? ` · ${esc(m.hora)}` : ' · todo el día'}</strong>
      </div>`;
    })
    .join('');
  const sinHueco = preview.sinColocar.length
    ? `<p class="pista">Se quedan en su día por falta de hueco: <strong>${preview.sinColocar.map((t) => esc(t.titulo)).join(', ')}</strong>.</p>`
    : '';
  const fijas = preview.fijas && preview.fijas.length
    ? `<p class="pista">Los exámenes no se mueven: ${preview.fijas.map((t) => esc(t.titulo)).join(', ')}.</p>`
    : '';

  abrirModal({
    titulo: 'Cerrar el día',
    sinGuardar: true,
    campos: `
      <p style="margin-top:0">Esto es lo que propone el planificador para lo que sigue pendiente hoy. Nada se mueve hasta que lo confirmes.</p>
      ${filas ? `<div class="lista-cierre">${filas}</div>` : '<p class="pista">No hay ninguna tarea con hueco en los próximos días.</p>'}
      ${sinHueco}
      ${fijas}
      <p class="pista">Se respetan la hora previa a la primera clase, la comida, los días de descanso y la víspera de los exámenes.</p>
      <button type="button" class="btn btn-primario" id="cierre-aplicar" ${preview.movidas.length ? '' : 'disabled'}>
        ${preview.movidas.length ? 'Mover y cerrar el día' : 'No hay hueco para mover'}
      </button>
    `,
    alMontar: (form) => {
      const boton = form.querySelector('#cierre-aplicar');
      if (!boton) return;
      boton.disabled = !preview.movidas.length;
      boton.onclick = async () => {
        boton.disabled = true;
        try {
          const r = await api('/api/cierre-dia', { method: 'POST', cuerpo: { fecha: preview.fecha, simular: false } });
          cerrarModal();
          await cargar(true);
          const extra = r.sinColocar.length ? ` · ${r.sinColocar.length} sin hueco` : '';
          aviso(
            `${r.movidas.length} tarea(s) recolocada(s)${extra}`,
            r.sinColocar.length ? '' : 'bien',
            r.antes.length ? { etiqueta: 'Deshacer', alPulsar: () => deshacerCierre(r.antes) } : null,
          );
        } catch (error) {
          boton.disabled = false;
          aviso(error.message, 'error');
        }
      };
    },
  });
}

async function deshacerCierre(antes) {
  try {
    for (const a of antes) {
      await api(`/api/tareas/${encodeURIComponent(a.id)}`, { method: 'PATCH', cuerpo: { fecha: a.fecha, hora: a.hora } });
    }
    await cargar(true);
    aviso('Cambios deshechos', 'bien');
  } catch (error) {
    aviso(error.message, 'error');
  }
}

/**
 * Genera el plan de estudio semanal: crea las sesiones necesarias para que
 * cada semana llegue a la meta de horas contando las clases, de hoy hasta la
 * semana de los examenes. Se confirma porque crea tareas nuevas (y sustituye el
 * plan anterior).
 */
async function planEstudioCalendario() {
  const tareas = estado.datos ? estado.datos.tareas : [];
  const examenes = tareas.filter((t) => t.tipo === 'examen' && t.fecha).map((t) => t.fecha).sort();
  const hasta = examenes.length ? examenes[examenes.length - 1] : null;
  const meta = Number(estado.datos?.config?.metaHorasSemana) || 50;
  const fin = hasta ? ` hasta la semana del examen (${hasta.split('-').reverse().join('/')})` : '';
  const si = await confirmar({
    titulo: 'Plan de estudio hasta los exámenes',
    texto: `Se crearán las sesiones de estudio necesarias para que cada semana con clase llegue a ${meta} h contando tus clases${fin}. Las semanas sin clase serán 2 h por la tarde y los domingos solo por la tarde. Cada sesión va de una asignatura. Se sustituye el plan anterior; tus tareas propias no se tocan.`,
    boton: 'Generar plan',
  });
  if (!si) return;
  try {
    const r = await api('/api/plan-estudio', { method: 'POST', cuerpo: {} });
    await cargar(true);
    const partes = [`${r.creadas} sesión(es) en ${r.semanas.length} semana(s)`];
    const flojas = r.semanas.filter((s) => !s.alcanzada).length;
    if (flojas) partes.push(`${flojas} sin llegar a la meta`);
    aviso(partes.join(' · '), flojas ? '' : 'bien');
  } catch (error) {
    aviso(error.message, 'error');
  }
}

/* -------------------------------------------------------------- vista anual */

function pintarAnual(barra) {
  const anio = estado.anio || (estado.mes ? estado.mes.anio : new Date().getFullYear());
  estado.anio = anio;
  const hoy = hoyClave();

  const carga = new Map();
  const sumar = (fecha, tipo) => {
    if (!carga.has(fecha)) carga.set(fecha, { eventos: 0, tareas: 0, examen: false });
    if (tipo === 'examen') carga.get(fecha).examen = true;
    else carga.get(fecha)[tipo]++;
  };
  for (const ev of estado.datos.eventos) sumar(claveFecha(ev.inicio), 'eventos');
  for (const t of estado.datos.tareas) {
    if (!t.fecha || t.hecha) continue;
    sumar(t.fecha, t.tipo === 'examen' ? 'examen' : 'tareas');
  }

  const meses = [];
  for (let mes = 0; mes < 12; mes++) {
    const total = new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate();
    const desplaz = (new Date(Date.UTC(anio, mes, 1)).getUTCDay() + 6) % 7;
    const celdas = [];
    for (let i = 0; i < desplaz; i++) celdas.push(null);
    for (let d = 1; d <= total; d++) celdas.push(`${anio}-${String(mes + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    while (celdas.length % 7) celdas.push(null);

    const dias = celdas
      .map((fecha) => {
        if (!fecha) return '<div></div>';
        const c = carga.get(fecha) || { eventos: 0, tareas: 0, examen: false };
        const peso = Math.min(4, c.eventos + c.tareas);
        const titulo = c.examen ? `${fecha} · dia de examen` : fecha;
        return `<div class="an-dia n${peso} ${fecha === hoy ? 'hoy' : ''} ${c.examen ? 'examen' : ''}" title="${esc(titulo)}"><span>${Number(fecha.slice(8))}</span>${c.examen ? '<b>✎</b>' : ''}</div>`;
      })
      .join('');

    meses.push(`<div class="an-mes" data-mes="${mes}">
      <h3>${esc(capitalizar(new Intl.DateTimeFormat('es-ES', { month: 'long' }).format(new Date(Date.UTC(anio, mes, 15)))))}</h3>
      <div class="an-dow">${DIAS_CORTOS.map((d) => `<span>${d}</span>`).join('')}</div>
      <div class="an-rejilla">${dias}</div>
    </div>`);
  }

  const totalExamenes = [...carga.values()].filter((c) => c.examen).length;

  $('#vista-calendario').innerHTML = `
    ${barra}
    <div class="cal-cabecera">
      <h2>${anio}</h2>
      <div class="grupo">
        <button class="btn btn-mini" id="an-anterior">‹ ${anio - 1}</button>
        <button class="btn btn-mini" id="an-siguiente">${anio + 1} ›</button>
        <button class="btn btn-mini hoy-btn" id="an-hoy">Este año</button>
      </div>
    </div>
    <div class="an-rejilla-meses">${meses.join('')}</div>
    <div class="an-leyenda">
      <span class="chip"><i class="punto" style="background:#1a2130;border:1px solid var(--borde)"></i>libre</span>
      <span class="chip"><i class="punto" style="background:rgba(124,156,255,.58)"></i>ocupado</span>
      <span class="chip"><i class="punto" style="background:var(--acento)"></i>muy ocupado</span>
      <span class="chip"><i class="punto" style="background:var(--mal)"></i>día de examen</span>
    </div>
    <p class="pista">Cada día se tinta según lo que tiene: más intenso, más ocupado. Los exámenes salen en rojo con ✎. Pincha un mes para abrirlo.</p>
    <p class="pista">Días de examen este año: <strong>${totalExamenes}</strong></p>
  `;

  $('#an-anterior').onclick = () => { estado.anio = anio - 1; pintarCalendario(); };
  $('#an-siguiente').onclick = () => { estado.anio = anio + 1; pintarCalendario(); };
  $('#an-hoy').onclick = () => { estado.anio = new Date().getFullYear(); pintarCalendario(); };
  $$('.an-mes').forEach((caja) => {
    caja.onclick = () => {
      estado.mes = { anio, mes: Number(caja.dataset.mes) };
      estado.modoCalendario = 'mes';
      pintar();
    };
  });
}

function pintarDetalleDia(clave) {
  const caja = $('#detalle-dia');
  if (!clave) {
    caja.innerHTML = '';
    return;
  }
  const evs = estado.datos.eventos
    .filter((e) => claveFecha(e.inicio) === clave)
    .sort((x, y) => x.inicio - y.inicio);
  const ts = estado.datos.tareas.filter((t) => t.fecha === clave);
  const [anio, mes, dia] = clave.split('-').map(Number);
  const mesVista = estado.mes ? estado.mes.mes : mes - 1;
  const esDomingo = new Date(Date.UTC(anio, mes - 1, dia)).getUTCDay() === 0;

  caja.innerHTML = `
    <div class="migas">
      <button id="cerrar-dia">‹ Volver al mes</button>
      <span>${esc(capitalizar(new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(Date.UTC(anio, mesVista, dia)))))}</span>
    </div>
    <div class="rejilla dos">
      <div class="tarjeta">
        <h3>Clases y eventos <small>${evs.length}</small></h3>
        <div class="lista-tareas">${evs.length ? evs.map((e) => filaEvento(e, Date.now())).join('') : '<div class="vacio"><span>·</span>Nada programado</div>'}</div>
      </div>
      <div class="tarjeta">
        <h3>Tareas <small>${ts.length}</small>${ts.some((t) => !t.hecha) ? `${esDomingo ? '<button class="btn btn-mini btn-lunes" data-al-lunes-dia title="Mover las tareas pendientes al lunes siguiente">→ Lunes</button>' : ''}<button class="btn btn-mini btn-descanso" data-descanso-dia title="Día de descanso: pasar las tareas pendientes a la bandeja de Asignaturas">☾  Día de descanso</button>` : ''}</h3>
        <div class="lista-tareas">${ts.length ? ts.map((t) => filaTarea(t, { moverDia: !t.hecha })).join('') : '<div class="vacio"><span>✓</span>Sin tareas</div>'}</div>
      </div>
    </div>`;
  $('#cerrar-dia').onclick = () => {
    estado.diaSel = null;
    pintarCalendario();
  };
  engancharTareas();
  const descansoDia = $('#detalle-dia [data-descanso-dia]');
  if (descansoDia) descansoDia.onclick = () => marcarDiaDescanso(clave);
  const lunesDia = $('#detalle-dia [data-al-lunes-dia]');
  if (lunesDia) lunesDia.onclick = () => moverDiaAlLunes(clave);
  $$('#detalle-dia [data-mover-dia]').forEach((b) => {
    b.onclick = (ev) => {
      ev.stopPropagation();
      moverAlDiaSiguiente(b.dataset.moverDia);
    };
  });
  $$('#detalle-dia [data-evento]').forEach((f) => {
    f.onclick = () => {
      const e = estado.datos.eventos.find((x) => x.uid === f.dataset.evento);
      if (e) abrirModalClase(e);
    };
  });
}


/* ----------------------------------------------- metas (grandes metas) */

// Categorias fijas de una gran meta. El id viaja al servidor; el nombre y el
// color solo se usan al pintar.
const CATEGORIA_META = {
  salud: { nombre: 'Salud', color: '#34d399' },
  estudios: { nombre: 'Estudios', color: '#7c9cff' },
  personal: { nombre: 'Personal', color: '#a78bfa' },
  otro: { nombre: 'Otro', color: '#8892b0' },
};

function categoriaMeta(id) {
  return CATEGORIA_META[id] || CATEGORIA_META.otro;
}

/** Numero con separador español y sin decimales de relleno (80, 2,5...). */
function fmtNum(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '0';
  return v.toLocaleString('es-ES', { maximumFractionDigits: 2 });
}

/** Progreso de una meta, en %. Como la resta lleva signo, sirve para metas que
 *  suben (80 -> 100 kg) y para las que bajan (maraton 150 -> 120 min). */
function progresoMeta(m) {
  const ini = Number(m.valorInicial) || 0;
  const tope = Number(m.valorMeta) || 0;
  const act = Number(m.valorActual) || 0;
  const rango = tope - ini;
  if (rango === 0) return act === tope ? 100 : 0;
  return Math.max(0, Math.min(100, Math.round(((act - ini) / rango) * 100)));
}

/** La vista Metas: cabecera de pestañas y, debajo, la pestaña activa. */
function pintarMetas() {
  const metas = estado.datos.metas || [];
  const activa = estado.pestanaMetas === 'estudio' ? 'estudio' : 'grandes';
  $('#vista-metas').innerHTML = `
    <div class="pestanas" id="pestanas-metas">
      <button class="pestana ${activa === 'grandes' ? 'activa' : ''}" data-pestana="grandes">Grandes metas${metas.length ? ` <span class="pestana-n">${metas.length}</span>` : ''}</button>
      <button class="pestana ${activa === 'estudio' ? 'activa' : ''}" data-pestana="estudio">Estudio</button>
    </div>
    <div id="metas-grandes" class="panel-metas${activa === 'grandes' ? ' activa' : ''}"></div>
    <div id="metas-estudio" class="panel-metas${activa === 'estudio' ? ' activa' : ''}"></div>`;
  $$('#pestanas-metas [data-pestana]').forEach((b) => {
    b.onclick = () => {
      if (estado.pestanaMetas === b.dataset.pestana) return;
      estado.pestanaMetas = b.dataset.pestana;
      pintar();
    };
  });
  pintarMetasGrandes();
  pintarObjetivos();
}

function tarjetaMeta(m) {
  const c = categoriaMeta(m.categoria);
  const pct = progresoMeta(m);
  const u = m.unidad ? ` ${esc(m.unidad)}` : '';
  const dias = m.fin ? Math.ceil((new Date(`${m.fin}T00:00:00Z`) - new Date(`${hoyClave()}T00:00:00Z`)) / 86400000) : null;
  const claseFin = dias !== null && dias < 0 ? 'fecha-laguna' : dias !== null && dias <= 30 ? 'fecha-hoy' : '';
  return `<div class="tarjeta meta ${m.conseguida ? 'meta-hecha' : ''}">
    <h3><span class="punto" style="background:${c.color}"></span>${esc(m.titulo)}${m.conseguida ? ' <span class="meta-check" title="Conseguida">✓</span>' : ''}</h3>
    <div class="fila-progreso" style="margin-bottom:12px">
      <div class="barra"><div class="barra-relleno" style="width:${pct}%;background:linear-gradient(90deg,${c.color},#a78bfa)"></div></div>
      <span class="cifra">${pct}%</span>
    </div>
    <div class="tarea-meta">
      <span class="meta-cifra">${fmtNum(m.valorActual)}${u}</span>
      <span>de</span>
      <span class="meta-cifra">${fmtNum(m.valorMeta)}${u}</span>
      <span>·</span><span>${esc(c.nombre)}</span>
      ${m.fin ? `<span>·</span><span class="${claseFin}">termina el ${esc(m.fin)}${dias !== null ? ` (${dias} días)` : ''}</span>` : ''}
    </div>
    ${m.notas ? `<div class="tarea-notas">${esc(m.notas)}</div>` : ''}
    <div class="meta-acciones">
      <button class="btn btn-mini" data-meta-anotar="${esc(m.id)}" title="Apunta el valor de hoy">Anotar</button>
      <button class="btn btn-mini" data-editar-meta="${esc(m.id)}">Editar</button>
      <button class="btn btn-mini" data-borrar-meta="${esc(m.id)}">Borrar</button>
      <label class="check-linea"><input type="checkbox" data-meta-conseguida="${esc(m.id)}"${m.conseguida ? ' checked' : ''}> Conseguida</label>
    </div>
  </div>`;
}

function pintarMetasGrandes() {
  const metas = estado.datos.metas || [];
  const cont = $('#metas-grandes');
  if (!cont) return;
  if (!metas.length) {
    cont.innerHTML = `<div class="tarjeta"><div class="vacio"><span>◉</span>Todavía no hay metas.<br>El botón de arriba crea la primera (ej. press banca 100 kg, media maratón sub 2 h).</div></div>`;
    return;
  }
  cont.innerHTML = `<div class="rejilla dos">${metas.map(tarjetaMeta).join('')}</div>`;
  $$('[data-editar-meta]').forEach((b) => {
    b.onclick = () => abrirModalMeta(metas.find((m) => m.id === b.dataset.editarMeta));
  });
  $$('[data-borrar-meta]').forEach((b) => {
    b.onclick = () => borrarMeta(b.dataset.borrarMeta);
  });
  $$('[data-meta-anotar]').forEach((b) => {
    b.onclick = () => anotarMeta(metas.find((m) => m.id === b.dataset.metaAnotar));
  });
  $$('[data-meta-conseguida]').forEach((caja) => {
    caja.onchange = () => marcarMetaConseguida(caja.dataset.metaConseguida, caja.checked);
  });
}

async function anotarMeta(m) {
  if (!m) return;
  const u = m.unidad ? ` ${m.unidad}` : '';
  const bruto = prompt(`Valor actual de "${m.titulo}" (meta ${fmtNum(m.valorMeta)}${u}):`, m.valorActual);
  if (bruto === null) return;
  const valor = Number(String(bruto).replace(',', '.'));
  if (!Number.isFinite(valor)) {
    aviso('Ese valor no es un número', 'error');
    return;
  }
  await mutar(`/api/metas/${encodeURIComponent(m.id)}`, 'PATCH', { valorActual: valor }, 'Meta actualizada');
}

async function marcarMetaConseguida(id, conseguida) {
  await mutar(`/api/metas/${encodeURIComponent(id)}`, 'PATCH', { conseguida }, conseguida ? 'Meta conseguida' : 'Meta reabierta');
}

async function borrarMeta(id) {
  const m = (estado.datos.metas || []).find((x) => x.id === id);
  if (!m) return;
  if (!confirm(`¿Borrar la meta "${m.titulo}"?`)) return;
  await mutar(`/api/metas/${encodeURIComponent(id)}`, 'DELETE', undefined, 'Meta borrada');
}

function abrirModalMeta(m) {
  const cats = Object.entries(CATEGORIA_META)
    .map(([k, v]) => `<option value="${k}"${(m ? m.categoria : 'salud') === k ? ' selected' : ''}>${v.nombre}</option>`)
    .join('');
  abrirModal({
    titulo: m ? 'Editar meta' : 'Nueva meta',
    campos: `
      <div class="campo">
        <label for="m-titulo">Meta</label>
        <input type="text" id="m-titulo" name="titulo" required value="${esc(m ? m.titulo : '')}" placeholder="Ej. Press banca 100 kg">
      </div>
      <div class="campo-fila">
        <div class="campo">
          <label for="m-cat">Categoría</label>
          <select id="m-cat" name="categoria">${cats}</select>
        </div>
        <div class="campo">
          <label for="m-unidad">Unidad</label>
          <input type="text" id="m-unidad" name="unidad" value="${esc(m ? m.unidad : '')}" placeholder="kg, km, min…" maxlength="12">
        </div>
      </div>
      <div class="campo-fila">
        <div class="campo">
          <label for="m-ini">Valor de partida</label>
          <input type="number" id="m-ini" name="valorInicial" step="any" value="${esc(m ? m.valorInicial : 0)}">
        </div>
        <div class="campo">
          <label for="m-meta">Valor meta</label>
          <input type="number" id="m-meta" name="valorMeta" step="any" value="${esc(m ? m.valorMeta : 0)}">
        </div>
        <div class="campo">
          <label for="m-actual">Valor actual</label>
          <input type="number" id="m-actual" name="valorActual" step="any" value="${esc(m ? m.valorActual : '')}" placeholder="igual que el de partida">
        </div>
      </div>
      <div class="campo">
        <label for="m-fin">Fecha límite (opcional)</label>
        <input type="date" id="m-fin" name="fin" value="${esc(m ? m.fin || '' : '')}">
      </div>
      <label class="check-linea"><input type="checkbox" name="conseguida" id="m-conseguida" value="1"${m && m.conseguida ? ' checked' : ''}> Meta conseguida</label>
      <div class="campo">
        <label for="m-notas">Notas</label>
        <textarea id="m-notas" name="notas">${esc(m ? m.notas : '')}</textarea>
      </div>
    `,
    alEnviar: async (datos) => {
      if (!datos.titulo) throw new Error('La meta necesita un título');
      const cuerpo = {
        titulo: datos.titulo,
        categoria: datos.categoria,
        unidad: datos.unidad,
        valorInicial: datos.valorInicial,
        valorMeta: datos.valorMeta,
        valorActual: datos.valorActual,
        fin: datos.fin,
        notas: datos.notas,
        conseguida: Boolean($('#m-conseguida') && $('#m-conseguida').checked),
      };
      if (m) await mutar(`/api/metas/${encodeURIComponent(m.id)}`, 'PATCH', cuerpo, 'Meta guardada');
      else await mutar('/api/metas', 'POST', cuerpo, 'Meta creada');
    },
    alBorrar: m
      ? async () => {
          if (!confirm(`¿Borrar la meta "${m.titulo}"?`)) return false;
          await mutar(`/api/metas/${encodeURIComponent(m.id)}`, 'DELETE', undefined, 'Meta borrada');
        }
      : null,
  });
}

/* --------------------------------------------------------------- objetivos */

/** Cola global de partes: se arrastra o se sube/baja y se guarda el orden. */
function htmlColaPartes(compacta = false) {
  const partes = todasLasPartes();
  if (!partes.length) {
    return compacta
      ? '<p class="pista">Añade temas y partes en una asignatura para priorizarlas aquí.</p>'
      : `<div class="tarjeta"><div class="vacio"><span>☰</span>Todavía no hay partes.<br>Abre una asignatura y añade sus temas y partes para poder priorizarlas aquí.</div></div>`;
  }
  const cuantas = new Map();
  for (const t of estado.datos?.tareas || []) {
    if (t.parteId) cuantas.set(t.parteId, (cuantas.get(t.parteId) || 0) + 1);
  }
  const pendientes = partes.filter((p) => !p.hecha).length;
  return `
    ${compacta ? '' : '<p class="pista">Arrastra las partes (o usa ↑ ↓) para poner primero lo que toca. Aquí salen todos los subapartados, aunque todavía no tengan tareas. Al marcarlas como hechas se tachan y bajan al final.</p>'}
    <div class="cola-partes${compacta ? ' compacta' : ''}" data-cola-partes>
      ${compacta ? '' : `<div class="cola-cabecera"><strong>${pendientes}</strong> pendiente${pendientes === 1 ? '' : 's'} · ${partes.length - pendientes} hecha${partes.length - pendientes === 1 ? '' : 's'}</div>`}
      <ol class="lista-partes">
        ${partes
          .map((p) => {
            const n = cuantas.get(p.id) || 0;
            return `<li class="parte-item ${p.hecha ? 'hecha' : ''}" draggable="true" data-parte="${esc(p.id)}">
              <button type="button" class="parte-check" data-parte-hecha="${esc(p.id)}" title="${p.hecha ? 'Reabrir esta parte' : 'Marcar como hecha'}">${p.hecha ? '✓' : '○'}</button>
              <span class="punto" style="background:${esc(p.color || '#8892b0')}"></span>
              <div class="parte-texto">
                <strong>${esc(p.corto || p.asignatura || '')}</strong>
                <span>${esc(p.tema ? `${p.tema} · ${p.nombre}` : p.nombre)}</span>
                <em class="${n ? '' : 'sin-tareas'}">${n ? `${n} tarea${n === 1 ? '' : 's'}` : 'Sin tareas'}</em>
              </div>
              <span class="parte-acciones">
                <button type="button" class="btn btn-mini" data-parte-principio="${esc(p.id)}" title="Mover al principio" aria-label="Mover al principio">⤒</button>
                <button type="button" class="btn btn-mini" data-parte-subir="${esc(p.id)}" title="Subir" aria-label="Subir">↑</button>
                <button type="button" class="btn btn-mini" data-parte-bajar="${esc(p.id)}" title="Bajar" aria-label="Bajar">↓</button>
                <button type="button" class="btn btn-mini" data-parte-final="${esc(p.id)}" title="Mover al final" aria-label="Mover al final">⤓</button>
              </span>
            </li>`;
          })
          .join('')}
      </ol>
    </div>`;
}

/** Guarda la cola en el servidor y repinta. */
async function guardarColaPartes(ids) {
  try {
    await api('/api/temas/orden', { method: 'POST', cuerpo: { ids } });
    await cargar(true);
  } catch (error) {
    aviso(error.message, 'error');
  }
}

function engancharColaPartes() {
  $$('[data-parte-hecha]').forEach((b) => {
    b.onclick = async (ev) => {
      ev.stopPropagation();
      try {
        await api(`/api/temas/${encodeURIComponent(b.dataset.parteHecha)}`, {
          method: 'PATCH',
          cuerpo: { hecha: !b.closest('.parte-item')?.classList.contains('hecha') },
        });
        await cargar(true);
      } catch (error) {
        aviso(error.message, 'error');
      }
    };
  });
  $$('[data-parte-principio], [data-parte-final]').forEach((b) => {
    b.onclick = (ev) => {
      ev.stopPropagation();
      const ids = $$('.parte-item').map((li) => li.dataset.parte);
      const id = b.dataset.partePrincipio || b.dataset.parteFinal;
      const i = ids.indexOf(id);
      if (i < 0) return;
      const destino = b.dataset.partePrincipio ? 0 : ids.length - 1;
      if (i === destino) return;
      ids.splice(i, 1);
      ids.splice(destino, 0, id);
      guardarColaPartes(ids);
    };
  });
  $$('[data-parte-subir], [data-parte-bajar]').forEach((b) => {
    b.onclick = (ev) => {
      ev.stopPropagation();
      const ids = $$('.parte-item').map((li) => li.dataset.parte);
      const id = b.dataset.parteSubir || b.dataset.parteBajar;
      const i = ids.indexOf(id);
      if (i < 0) return;
      const j = b.dataset.parteSubir ? i - 1 : i + 1;
      if (j < 0 || j >= ids.length) return;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      guardarColaPartes(ids);
    };
  });

  // Arrastrar y soltar: se mueve la parte arrastrada delante de la que la recibe.
  let arrastrada = null;
  $$('.parte-item').forEach((li) => {
    li.ondragstart = (ev) => {
      arrastrada = li.dataset.parte;
      ev.dataTransfer?.setData('text/plain', arrastrada);
      li.classList.add('arrastrando');
    };
    li.ondragend = () => {
      arrastrada = null;
      li.classList.remove('arrastrando');
      $$('.parte-item').forEach((x) => x.classList.remove('destino'));
    };
    li.ondragover = (ev) => {
      ev.preventDefault();
      if (arrastrada && arrastrada !== li.dataset.parte) li.classList.add('destino');
    };
    li.ondragleave = () => li.classList.remove('destino');
    li.ondrop = (ev) => {
      ev.preventDefault();
      li.classList.remove('destino');
      const ids = $$('.parte-item').map((x) => x.dataset.parte);
      const desde = ids.indexOf(arrastrada);
      const hasta = ids.indexOf(li.dataset.parte);
      if (desde < 0 || hasta < 0 || desde === hasta) return;
      const [movida] = ids.splice(desde, 1);
      ids.splice(hasta, 0, movida);
      guardarColaPartes(ids);
    };
  });
}

function pintarObjetivos() {
  const { objetivos, progreso } = estado.datos;
  const porObjetivo = new Map(progreso.objetivos.map((o) => [o.id, o]));

  const tarjetas = objetivos.length
    ? `<div class="rejilla dos">
      ${objetivos
        .map((o) => {
          const p = porObjetivo.get(o.id) || { total: 0, hechas: 0, porcentaje: 0 };
          const a = porIdAsignatura(o.asignaturaId);
          const dias = o.fin ? Math.ceil((new Date(`${o.fin}T00:00:00Z`) - new Date(`${hoyClave()}T00:00:00Z`)) / 86400000) : null;
          return `<div class="tarjeta">
            <h3>
              <span class="punto" style="background:${esc(a ? a.color : '#8892b0')}"></span>
              ${esc(o.titulo)}
            </h3>
            <div class="fila-progreso" style="margin-bottom:12px">
              <div class="barra"><div class="barra-relleno" style="width:${p.porcentaje}%;background:linear-gradient(90deg,${esc(a ? a.color : '#7c9cff')},#a78bfa)"></div></div>
              <span class="cifra">${p.porcentaje}%</span>
            </div>
            <div class="tarea-meta">
              <span>${p.hechas}/${p.total} tareas</span>
              ${o.fin ? `<span>·</span><span class="${dias !== null && dias < 0 ? 'fecha-laguna' : dias !== null && dias <= 30 ? 'fecha-hoy' : ''}">termina el ${esc(o.fin)}${dias !== null ? ` (${dias} días)` : ''}</span>` : ''}
            </div>
            ${o.notas ? `<div class="tarea-notas">${esc(o.notas)}</div>` : ''}
            <div style="display:flex;gap:8px;margin-top:15px">
              <button class="btn btn-mini" data-ver-tareas="${esc(o.asignaturaId || '')}">Ver tareas</button>
              <button class="btn btn-mini" data-editar-objetivo="${esc(o.id)}">Editar</button>
            </div>
          </div>`;
        })
        .join('')}
    </div>`
    : `<div class="tarjeta"><div class="vacio"><span>◎</span>Todavía no hay objetivos.<br>El botón de arriba crea el primero, o genera el paquete completo desde tu horario.</div></div>`;

  $('#metas-estudio').innerHTML = `
    <div id="panel-objetivos">
      ${tarjetas}
    </div>`;

  $$('[data-editar-objetivo]').forEach((b) => {
    b.onclick = () => abrirModalObjetivo(objetivos.find((o) => o.id === b.dataset.editarObjetivo));
  });
  $$('[data-ver-tareas]').forEach((b) => {
    b.onclick = () => {
      estado.filtros = { ...estado.filtros, asignatura: b.dataset.verTareas, estado: 'todas', periodo: 'todo' };
      estado.vista = 'tareas';
      pintar();
    };
  });
}

/* ------------------------------------------------------------------ tareas */

function tareasFiltradas() {
  const f = estado.filtros;
  const hoy = hoyClave();
  return estado.datos.tareas
    .filter((t) => {
      if (f.estado === 'pendientes' && t.hecha) return false;
      if (f.estado === 'hechas' && !t.hecha) return false;
      if (f.asignatura === '__sin__' && t.asignaturaId) return false;
      if (f.asignatura && f.asignatura !== '__sin__' && t.asignaturaId !== f.asignatura) return false;
      if (f.tipo && t.tipo !== f.tipo) return false;
      if (f.texto) {
        const a = porIdAsignatura(t.asignaturaId);
        const texto = `${t.titulo} ${t.notas} ${a ? a.nombre : ''} ${t.fecha || ''}`.toLowerCase();
        if (!texto.includes(f.texto.toLowerCase())) return false;
      }
      if (f.periodo !== 'todo') {
        if (!t.fecha) return false;
        if (f.periodo === 'atrasadas') {
          if (t.fecha >= hoy) return false;
        } else {
          // "Hoy", "Próximos 7 días" y "Próximos 31 días" acotan una ventana a
          // partir de hoy: si solo mirase el futuro, las atrasadas se colarian.
          const limite = f.periodo === 'hoy' ? hoy : f.periodo === 'semana' ? sumarDias(hoy, 7) : sumarDias(hoy, 31);
          if (t.fecha < hoy || t.fecha > limite) return false;
        }
      }
      return true;
    })
    .sort((a, b) => {
      if (a.hecha !== b.hecha) return Number(a.hecha) - Number(b.hecha);
      if (a.fecha && b.fecha) return a.fecha.localeCompare(b.fecha);
      if (a.fecha) return -1;
      if (b.fecha) return 1;
      return String(b.creada).localeCompare(String(a.creada));
    });
}

function filaTarea(t, opciones = {}) {
  const hoy = hoyClave();
  const a = porIdAsignatura(t.asignaturaId);
  const parte = t.parteId ? porIdParte(t.parteId) : null;
  const objetivo = objetivosDeTarea(t);
  const tipo = tipoDef(t.tipo);
  let claseFecha = '';
  let textoFecha = 'sin fecha';
  if (t.fecha) {
    if (t.hecha) claseFecha = 'fecha-pasada';
    else if (t.fecha < hoy) claseFecha = 'fecha-laguna';
    else if (t.fecha === hoy) claseFecha = 'fecha-hoy';
    textoFecha = t.fecha === hoy ? 'hoy' : t.fecha;
  }
  const mover = opciones.moverDia ? `<button class="btn btn-mini" data-mover-dia="${esc(t.id)}" title="Pasar al día siguiente">→</button>` : '';
  return `
    <div class="tarea ${t.hecha ? 'hecha' : ''} ${t.plantilla ? 'plantilla' : ''} prio-${Math.max(1, Math.min(5, Number(t.prioridad) || 3))}" data-tarea="${esc(t.id)}">
      <button class="casilla ${t.hecha ? 'activa' : ''}" data-alternar="${esc(t.id)}" title="${t.hecha ? 'Marcar como pendiente' : 'Marcar como hecha'}">✓</button>
      <div class="tarea-cuerpo">
        <div class="tarea-titulo">${esc(t.titulo)}</div>
        <div class="tarea-meta">
          <span class="tipo-etiqueta">${tipo.icono} ${esc(tipo.nombre)}</span>
          ${a ? `<span>·</span><span class="chip" style="padding:1px 8px"><i class="punto" style="background:${esc(a.color)}"></i>${esc(a.corto)}</span>` : ''}
          ${parte ? `<span>·</span><span class="chip-parte" title="Parte de la asignatura">${esc(parte.tema ? `${parte.tema} · ` : '')}${esc(parte.nombre)}</span>` : ''}
          ${objetivo ? `<span>·</span><span title="Objetivo">◎ ${esc(objetivo.titulo)}</span>` : ''}
          ${t.hora ? `<span>·</span><span>${esc(t.hora)}</span>` : ''}
          <span>·</span><span class="${claseFecha}">${esc(textoFecha)}</span>
          ${t.plantilla ? '<span>·</span><span title="Generada automáticamente">auto</span>' : ''}
        </div>
        ${t.notas ? `<div class="tarea-notas">${esc(t.notas)}</div>` : ''}
      </div>
      <button class="btn btn-mini" data-editar="${esc(t.id)}">Editar</button>
      ${mover}
    </div>`;
}

/**
 * Agrupa las tareas por asignatura y, dentro, por parte (subtema). Las que no
 * tienen asignatura van a un grupo aparte; las que no tienen parte, al cajon
 * "Sin subtema" de su asignatura.
 */
function gruposDeTareas(lista) {
  const grupos = [];
  const porAsignatura = new Map();
  for (const a of asignaturas()) {
    const grupo = { id: a.id, nombre: a.nombre, corto: a.corto || a.nombre, color: a.color, tareas: [], subtemas: new Map() };
    porAsignatura.set(a.id, grupo);
    grupos.push(grupo);
  }
  const sueltas = { id: '__sin__', nombre: 'Sin asignatura', corto: 'Sin asignatura', color: '#8892b0', tareas: [], subtemas: new Map() };

  for (const t of lista) {
    const grupo = (t.asignaturaId && porAsignatura.get(t.asignaturaId)) || sueltas;
    grupo.tareas.push(t);
    const parte = t.asignaturaId && t.parteId ? porIdParte(t.parteId) : null;
    const clave = parte ? parte.id : '__sin__';
    if (!grupo.subtemas.has(clave)) {
      grupo.subtemas.set(clave, {
        id: clave,
        titulo: parte ? `${parte.tema ? `${parte.tema} · ` : ''}${parte.nombre}` : 'Sin subtema',
        orden: parte ? Number(parte.orden) || 0 : Number.MAX_SAFE_INTEGER,
        tareas: [],
      });
    }
    grupo.subtemas.get(clave).tareas.push(t);
  }

  const conTareas = grupos.filter((g) => g.tareas.length);
  if (sueltas.tareas.length) conTareas.push(sueltas);
  for (const g of conTareas) {
    g.listaSubtemas = [...g.subtemas.values()].sort((a, b) => a.orden - b.orden || a.titulo.localeCompare(b.titulo));
  }
  return conTareas;
}

function pintarTareas() {
  const f = estado.filtros;
  const lista = tareasFiltradas();
  const total = estado.datos.tareas.length;
  const grupos = gruposDeTareas(lista);
  const sinFiltros = !f.texto && !f.asignatura && !f.tipo && f.estado === 'pendientes' && f.periodo === 'todo';
  if (sinFiltros) {
    const conTarjeta = new Set(grupos.map((g) => g.id));
    for (const n of notasEnCurso()) {
      if (!(n.criterios || []).length || conTarjeta.has(n.asignaturaId)) continue;
      const a = porIdAsignatura(n.asignaturaId);
      if (!a) continue;
      grupos.push({
        id: a.id,
        nombre: a.nombre,
        corto: a.corto || a.nombre,
        color: a.color,
        tareas: [],
        subtemas: new Map(),
      });
    }
  }

  $('#vista-tareas').innerHTML = `
    <div class="chips chips-filtro">
      <input type="text" id="buscar" placeholder="Buscar…" value="${esc(f.texto)}" style="padding:7px 12px;border:1px solid var(--borde);border-radius:20px;background:var(--panel-2);color:var(--texto);font:inherit;font-size:13px;min-width:190px">
      <select id="f-asignatura" style="padding:7px 11px;border:1px solid var(--borde);border-radius:20px;background:var(--panel-2);color:var(--texto);font:inherit;font-size:13px">
        <option value="">Todas las asignaturas</option>
        <option value="__sin__" ${f.asignatura === '__sin__' ? 'selected' : ''}>Sin asignatura</option>
        ${asignaturas()
          .map((a) => `<option value="${esc(a.id)}" ${f.asignatura === a.id ? 'selected' : ''}>${a.activa ? '' : '· '}${esc(a.nombre)}</option>`)
          .join('')}
      </select>
      <select id="f-tipo" style="padding:7px 11px;border:1px solid var(--borde);border-radius:20px;background:var(--panel-2);color:var(--texto);font:inherit;font-size:13px">
        <option value="">Cualquier tipo</option>
        ${estado.datos.tipos.map((t) => `<option value="${esc(t.id)}" ${f.tipo === t.id ? 'selected' : ''}>${t.icono} ${esc(t.nombre)}</option>`).join('')}
      </select>
      <select id="f-estado" style="padding:7px 11px;border:1px solid var(--borde);border-radius:20px;background:var(--panel-2);color:var(--texto);font:inherit;font-size:13px">
        <option value="pendientes" ${f.estado === 'pendientes' ? 'selected' : ''}>Pendientes</option>
        <option value="hechas" ${f.estado === 'hechas' ? 'selected' : ''}>Completadas</option>
        <option value="todas" ${f.estado === 'todas' ? 'selected' : ''}>Todas</option>
      </select>
      <select id="f-periodo" style="padding:7px 11px;border:1px solid var(--borde);border-radius:20px;background:var(--panel-2);color:var(--texto);font:inherit;font-size:13px">
        <option value="todo" ${f.periodo === 'todo' ? 'selected' : ''}>Cualquier fecha</option>
        <option value="hoy" ${f.periodo === 'hoy' ? 'selected' : ''}>Hoy</option>
        <option value="semana" ${f.periodo === 'semana' ? 'selected' : ''}>Próximos 7 días</option>
        <option value="mes" ${f.periodo === 'mes' ? 'selected' : ''}>Próximos 31 días</option>
        <option value="atrasadas" ${f.periodo === 'atrasadas' ? 'selected' : ''}>Atrasadas</option>
      </select>
      ${f.texto || f.asignatura || f.tipo || f.estado !== 'pendientes' || f.periodo !== 'todo' ? '<button class="btn btn-mini" id="limpiar-filtros">Limpiar filtros</button>' : ''}
      <span class="chip" style="margin-left:auto">${lista.length} de ${total}</span>
    </div>
    ${
      grupos.length
        ? `<div class="tarjetas-asignaturas">
          ${grupos
            .map((g) => {
              const hechas = g.tareas.filter((t) => t.hecha).length;
              const pendientes = g.tareas.length - hechas;
              const pct = g.tareas.length ? Math.round((hechas / g.tareas.length) * 100) : 0;
              const nota = g.id !== '__sin__' ? notasDe(g.id) : null;
              const notaHtml = nota && nota.media !== null
                ? `<span class="asignatura-card-nota ${nota.aprobado ? 'aprobada' : 'suspensa'}" title="Nota media ponderada">${esc(formateaNota(nota.media))}</span>`
                : '';
              return `<button type="button" class="asignatura-card" data-abrir-tareas="${esc(g.id)}" aria-label="Ver las tareas de ${esc(g.nombre)}" style="--asig:${esc(g.color)}">
                <span class="asignatura-card-top">
                  <span class="punto" style="background:${esc(g.color)}"></span>
                  <span class="chip">${g.tareas.length}</span>
                  ${notaHtml}
                </span>
                <span class="asignatura-card-corto">${esc(g.corto)}</span>
                <span class="asignatura-card-nombre">${esc(g.nombre)}</span>
                <span class="asignatura-card-pie">${pendientes} pendiente${pendientes === 1 ? '' : 's'} · ${hechas} hecha${hechas === 1 ? '' : 's'}</span>
                <span class="barra"><span class="barra-relleno" style="width:${pct}%"></span></span>
              </button>`;
            })
            .join('')}
        </div>
        <p class="pista pista-desliza">Pincha una asignatura para ver y editar sus tareas.</p>`
        : '<div class="lista-tareas"><div class="vacio"><span>✓</span>Nada coincide con el filtro</div></div>'
    }`;

  $('#buscar').oninput = (ev) => {
    estado.filtros.texto = ev.target.value;
    const pos = ev.target.selectionStart;
    pintarTareas();
    const b = $('#buscar');
    b.focus();
    b.setSelectionRange(pos, pos);
  };
  $('#f-asignatura').onchange = (ev) => { estado.filtros.asignatura = ev.target.value; pintarTareas(); };
  $('#f-tipo').onchange = (ev) => { estado.filtros.tipo = ev.target.value; pintarTareas(); };
  $('#f-estado').onchange = (ev) => { estado.filtros.estado = ev.target.value; pintarTareas(); };
  $('#f-periodo').onchange = (ev) => { estado.filtros.periodo = ev.target.value; pintarTareas(); };
  $('#limpiar-filtros')?.addEventListener('click', () => {
    estado.filtros = { texto: '', asignatura: '', tipo: '', estado: 'pendientes', periodo: 'todo' };
    pintarTareas();
  });
  $$('[data-abrir-tareas]').forEach((b) => {
    b.onclick = () => abrirTareasAsignatura(b.dataset.abrirTareas);
  });
  engancharTareas();
}

function tareasDeAsignatura(id) {
  return tareasFiltradas().filter((t) => (id === '__sin__' ? !t.asignaturaId : t.asignaturaId === id));
}

function tarjetaSubparte(a, parte) {
  const hechas = parte.tareas.filter((t) => t.hecha).length;
  const pendientes = parte.tareas.length - hechas;
  const pct = parte.tareas.length ? Math.round((hechas / parte.tareas.length) * 100) : 0;
  const pie = parte.tareas.length
    ? `${pendientes} pendiente${pendientes === 1 ? '' : 's'} · ${hechas} hecha${hechas === 1 ? '' : 's'}`
    : 'Sin tareas';
  return `<button type="button" class="asignatura-card subtema-card${parte.hecha ? ' hecha' : ''}" data-abrir-parte="${esc(parte.id)}" data-asig-parte="${esc(a.id)}" aria-label="Ver las tareas de ${esc(parte.nombre)}" style="--asig:${esc(a.color)}">
    <span class="asignatura-card-top">
      <span class="punto" style="background:${esc(a.color)}"></span>
      <span class="chip">${parte.tareas.length}</span>
    </span>
    <span class="asignatura-card-corto">${esc(parte.nombre)}</span>
    <span class="asignatura-card-nombre">${esc(parte.tema || a.nombre)}</span>
    <span class="asignatura-card-pie">${esc(pie)}${parte.hecha ? ' · hecha' : ''}</span>
    <span class="barra"><span class="barra-relleno" style="width:${pct}%"></span></span>
  </button>`;
}

function temasEditables(a) {
  return (a.temas || []).map((tema, i) => ({
    id: tema.id || '',
    nombre: tema.nombre || `Tema ${i + 1}`,
    partes: (tema.partes || []).map((parte) => ({
      id: parte.id || '',
      nombre: parte.nombre || '',
      hecha: Boolean(parte.hecha),
      orden: Number(parte.orden) || 0,
    })),
  }));
}

function abrirModalNuevaParte(a) {
  const temas = temasEditables(a);

  abrirModal({
    titulo: `Nuevo subapartado · ${a.corto || a.nombre}`,
    campos: `
      <div class="campo">
        <label for="nueva-parte-nombre">Nombre del subapartado</label>
        <input type="text" id="nueva-parte-nombre" name="nombre" required maxlength="120" placeholder="Ej. Grafos y recorridos">
      </div>
      ${
        temas.length
          ? `<div class="campo">
              <label for="nueva-parte-tema">Tema</label>
              <select id="nueva-parte-tema" name="tema">
                ${temas.map((tema, i) => `<option value="${i}">${esc(tema.nombre)}</option>`).join('')}
              </select>
            </div>`
          : '<p class="pista">Se creará dentro de un tema nuevo llamado «Tema 1».</p>'
      }
      <p class="pista">Quedará al final de la cola de prioridad de la asignatura.</p>
    `,
    alEnviar: async (datos) => {
      const nombre = String(datos.nombre || '').trim();
      if (!nombre) throw new Error('El subapartado necesita un nombre');
      if (!temas.length) temas.push({ id: '', nombre: 'Tema 1', partes: [] });
      const indice = Number(datos.tema);
      const tema = temas[indice] || temas[0];
      tema.partes.push({ id: '', nombre, hecha: false, orden: 0 });
      await mutar(`/api/asignaturas/${encodeURIComponent(a.id)}`, 'PATCH', { temas }, null);
      aviso(`Subapartado «${nombre}» añadido`, 'bien');
      setTimeout(() => abrirTareasAsignatura(a.id), 0);
    },
  });
}

async function borrarSubapartado(a, parte) {
  if (!a || !parte) return;
  const ok = await confirmar({
    titulo: 'Eliminar subapartado',
    texto: `Se quitará <strong>${esc(parte.nombre)}</strong> de ${esc(a.nombre)}.<br>Sus tareas seguirán en la asignatura, pero sin subapartado.`,
    boton: 'Sí, eliminar',
  });
  if (!ok) return;
  const temas = temasEditables(a)
    .map((tema) => ({ ...tema, partes: tema.partes.filter((p) => p.id !== parte.id) }))
    .filter((tema) => tema.nombre || tema.partes.length);
  try {
    await mutar(`/api/asignaturas/${encodeURIComponent(a.id)}`, 'PATCH', { temas }, null);
    aviso(`Subapartado «${parte.nombre}» eliminado`, 'bien');
    setTimeout(() => abrirTareasAsignatura(a.id), 0);
  } catch {
    return;
  }
}

/** Nota final y botón para editarla dentro del detalle de una asignatura. */
function notaAsignaturaHtml(a) {
  if (!a) return '';
  const nota = notasDe(a.id);
  if (!nota || nota.media === null) return '';
  return `<strong class="cifra-nota ${nota.aprobado ? 'aprobada' : 'suspensa'}" title="Media ponderada">${esc(formateaNota(nota.media))}</strong>`;
}

function botonNotasAsignaturaHtml(a) {
  if (!a) return '';
  const nota = notasDe(a.id);
  const texto = nota && nota.media !== null ? 'Notas' : 'Poner notas';
  return `<button type="button" class="btn btn-mini" data-notas="${esc(a.id)}">${texto}</button>`;
}

/** Las tarjetas de Asignaturas no enseñan tareas: se abren aquí, una a una. */
function abrirTareasAsignatura(id, { cerrarSiVacia = false } = {}) {
  const a = porIdAsignatura(id);
  const partes = partesDeAsignatura(id);
  if (!a || !partes.length) {
    abrirTareasParte(id, null, { cerrarSiVacia, volver: false });
    return;
  }

  const tareas = tareasDeAsignatura(id);
  const idsParte = new Set(partes.map((p) => p.id));
  const porParte = new Map(partes.map((p) => [p.id, []]));
  const sinParte = [];
  for (const t of tareas) {
    if (t.parteId && idsParte.has(t.parteId)) porParte.get(t.parteId).push(t);
    else sinParte.push(t);
  }

  const hechas = tareas.filter((t) => t.hecha).length;
  const pct = tareas.length ? Math.round((hechas / tareas.length) * 100) : 0;
  const tarjetas = partes
    .map((p) => tarjetaSubparte(a, { ...p, tareas: porParte.get(p.id) }))
    .concat(
      sinParte.length
        ? [tarjetaSubparte(a, { id: '__sin__', nombre: 'Sin subtema', tema: '', hecha: false, tareas: sinParte })]
        : [],
    )
    .join('');

  abrirModal({
    titulo: a.nombre,
    soloVista: true,
    ancha: true,
    campos: `
      <div class="tareas-asignatura">
        <div class="tareas-asignatura-cab">
          <span class="chip"><i class="punto" style="background:${esc(a.color)}"></i>${esc(a.corto || a.nombre)}</span>
          <strong>${hechas}/${tareas.length} hechas</strong>
          ${notaAsignaturaHtml(a)}
          <div class="barra"><div class="barra-relleno" style="width:${pct}%"></div></div>
          ${botonNotasAsignaturaHtml(a)}
          <button type="button" class="btn btn-mini" data-nueva-parte>+ Subapartado</button>
        </div>
        <p class="pista">Pincha un subapartado para ver sus tareas${partes.length ? '' : '. Todavía no hay ninguno: usa el botón de arriba para crear el primero'}.</p>
        <div class="tarjetas-subtemas">${tarjetas}</div>
      </div>
    `,
    alMontar: () => {
      $$('[data-abrir-parte]').forEach((b) => {
        b.onclick = () => abrirTareasParte(b.dataset.asigParte, b.dataset.abrirParte);
      });
      $$('[data-nueva-parte]').forEach((b) => {
        b.onclick = () => abrirModalNuevaParte(a);
      });
      $$('[data-notas]').forEach((b) => {
        b.onclick = () => abrirModalNotas(b.dataset.notas, { alGuardar: () => abrirTareasAsignatura(b.dataset.notas) });
      });
    },
  });
}

function abrirTareasParte(asignaturaId, parteId, { cerrarSiVacia = false, volver = true } = {}) {
  const a = porIdAsignatura(asignaturaId);
  const parte = parteId && parteId !== '__sin__' ? porIdParte(parteId) : null;
  const lista = tareasDeAsignatura(asignaturaId);
  const tareas = parteId
    ? lista.filter((t) => (parteId === '__sin__'
      ? !t.parteId || !porIdParte(t.parteId) || porIdParte(t.parteId).asignaturaId !== asignaturaId
      : t.parteId === parteId))
    : lista;
  if (!tareas.length && cerrarSiVacia) {
    cerrarModal();
    return;
  }

  const titulo = !a ? 'Sin asignatura' : parte ? `${a.corto || a.nombre} · ${parte.nombre}` : a.nombre;
  const color = a ? a.color : '#8892b0';
  const corto = a ? a.corto || a.nombre : 'Sin asignatura';
  const hechas = tareas.filter((t) => t.hecha).length;
  const pct = tareas.length ? Math.round((hechas / tareas.length) * 100) : 0;
  const yaAbierto = !$('#modal-fondo').hidden && $('#modal-titulo').textContent === titulo;
  const scrollPrevio = yaAbierto ? $('#modal-form').scrollTop : 0;

  abrirModal({
    titulo,
    soloVista: true,
    ancha: true,
    campos: `
      <div class="tareas-asignatura">
        <div class="tareas-asignatura-cab">
          ${volver && a ? `<button type="button" class="btn btn-mini" data-volver-asignatura="${esc(a.id)}">← ${esc(corto)}</button>` : ''}
          <span class="chip"><i class="punto" style="background:${esc(color)}"></i>${esc(parte ? parte.nombre : corto)}</span>
          <strong>${hechas}/${tareas.length} hechas</strong>
          ${!parte ? notaAsignaturaHtml(a) : ''}
          <div class="barra"><div class="barra-relleno" style="width:${pct}%"></div></div>
          ${!parte ? botonNotasAsignaturaHtml(a) : ''}
          ${a ? '<button type="button" class="btn btn-mini" data-nueva-parte>+ Subapartado</button>' : ''}
          ${a && parte ? `<button type="button" class="btn btn-peligro btn-mini" data-borrar-subapartado title="Eliminar ${esc(parte.nombre)}">Eliminar</button>` : ''}
        </div>
        ${tareas.length
          ? `<div class="lista-tareas">${tareas.map((t) => filaTarea(t)).join('')}</div>`
          : '<div class="vacio"><span>✓</span>Este subapartado no tiene tareas</div>'}
      </div>
    `,
    alMontar: () => {
      $$('[data-volver-asignatura]').forEach((b) => {
        b.onclick = () => abrirTareasAsignatura(b.dataset.volverAsignatura);
      });
      $$('[data-nueva-parte]').forEach((b) => {
        b.onclick = () => abrirModalNuevaParte(a);
      });
      $$('[data-notas]').forEach((b) => {
        b.onclick = () => abrirModalNotas(b.dataset.notas, { alGuardar: () => abrirTareasParte(asignaturaId, parteId, { volver }) });
      });
      $$('[data-borrar-subapartado]').forEach((b) => {
        b.onclick = () => borrarSubapartado(a, parte);
      });
      engancharTareas(() => abrirTareasParte(asignaturaId, parteId, { cerrarSiVacia: true, volver }));
      $('#modal-form').scrollTop = scrollPrevio;
    },
  });
}

function engancharTareas(alCambiar = null) {
  $$('[data-alternar]').forEach((b) => {
    b.onclick = async (ev) => {
      ev.stopPropagation();
      const t = estado.datos.tareas.find((x) => x.id === b.dataset.alternar);
      if (!t) return;
      try {
        await api(`/api/tareas/${encodeURIComponent(t.id)}`, { method: 'PATCH', cuerpo: { hecha: !t.hecha } });
        await cargar(true);
        if (alCambiar) alCambiar();
      } catch (error) {
        aviso(error.message, 'error');
      }
    };
  });
  $$('[data-editar]').forEach((b) => {
    b.onclick = (ev) => {
      ev.stopPropagation();
      const t = estado.datos.tareas.find((x) => x.id === b.dataset.editar);
      if (t) abrirModalTarea(t);
    };
  });
  $$('[data-tarea]').forEach((f) => {
    f.onclick = (ev) => {
      if (ev.target.closest('button')) return;
      const t = estado.datos.tareas.find((x) => x.id === f.dataset.tarea);
      if (t) abrirModalTarea(t);
    };
  });
}

/* ---------------------------------------------------------------- progreso */

/**
 * Horas que de verdad has dedicado, no las que están planificadas. Son tres
 * fuentes y ninguna más:
 *
 *   - Clases a las que has ido: eventos tipo 'clase' cuya asistencia está
 *     marcada en 'si'. Las perdidas y las recuperadas no suman clase, pero su
 *     tarea de recuperación suma estudio en casa si la completaste.
 *   - Estudio fuera de clase: tareas marcadas como hechas, por su duración.
 *     La duración es la que se supuesta ibas a dedicated, no un cronómetro: no
 *     hay registro de tiempo real en la app.
 *   - Gimnasio: sesiones de gimnasio ya terminadas. Suman tiempo dedicado, pero
 *     no se reparten por asignatura.
 *
 * Solo cuenta lo que ya ha pasado: una clase con asistencia 'si' cuya fecha
 * aún no ha llegado se ignora. Devuelve horas con un decimal y, además, el
 * reparto por asignatura para que el bloque de Progreso muestre el detalle.
 * Lo que no tiene asignatura (tareas sueltas) va a `sinAsignatura`; el gimnasio
 * se cuenta aparte en `horasGimnasio` y no se reparte por asignatura.
 */
/**
 * Aportes de horas en crudo: la fuente unica de la que salen tanto el resumen de
 * Progreso como el reparto semana a semana. Cada aporte trae su tipo, su
 * asignatura (o null), sus milisegundos y el dia al que pertenece ('YYYY-MM-DD',
 * o null si es una tarea completada sin fecha). Tenerlos en un solo sitio evita
 * que las dos vistas cuenten cosas distintas.
 *
 *   - clase: evento tipo 'clase' o 'laboratorio' con asistencia 'si' y ya terminado. Su dia es
 *     el de inicio. Si no trae fin se le supone una hora, como en el calendario.
 *   - tarea: tarea marcada como hecha CON duracion (la estimada, no un
 *     cronometro). Su dia es la fecha para la que estaba planificada; solo si
 *     no tiene fecha se usa el dia en que se completo. Asi una tarea del domingo
 *     que marcas el lunes sigue contando el domingo (y su racha y su semana).
 *   - gimnasio: evento de gimnasio ya terminado. Cuenta como tiempo dedicado,
 *     pero no como estudio por asignatura.
 *
 * Las tareas hechas sin duracion NO son un aporte: no se inventan horas. Quien
 * las quiera contar les pone duracion (la seccion de Horas avisa de cuantas hay).
 */
function claveHechaTarea(t) {
  if (!t || (!t.hecha && !t.completada)) return null;
  if (t.fecha) return t.fecha;
  if (!t.completada) return null;
  const ms = Date.parse(t.completada);
  return Number.isNaN(ms) ? null : claveFecha(ms);
}

function aportesDeEstudio(datos) {
  const ahora = Date.now();
  const aportes = [];
  for (const ev of datos.eventos || []) {
    // El feed llama "laboratorio" a las clases que se dan en el laboratorio;
    // a efectos de horas son clase y deben contar igual.
    if (ev.tipo !== 'clase' && ev.tipo !== 'laboratorio') continue;
    if (!ev.asistencia || ev.asistencia.estado !== 'si') continue;
    const fin = ev.fin || ev.inicio + 3600000;
    if (!(fin <= ahora)) continue;
    const ms = fin - ev.inicio;
    if (!(ms > 0)) continue;
    aportes.push({ tipo: 'clase', asignaturaId: ev.asignaturaId || null, ms, clave: claveFecha(ev.inicio) });
  }
  for (const ev of datos.eventos || []) {
    if (ev.tipo !== 'gimnasio' || ev.fuente !== 'gimnasio') continue;
    const fin = ev.fin || ev.inicio + 3600000;
    if (!(fin <= ahora)) continue;
    const ms = fin - ev.inicio;
    if (!(ms > 0)) continue;
    aportes.push({ tipo: 'gimnasio', asignaturaId: null, ms, clave: claveFecha(ev.inicio) });
  }
  for (const t of datos.tareas || []) {
    if (!t.hecha) continue;
    const ms = (Number(t.duracionMin) || 0) * 60000;
    if (!(ms > 0)) continue;
    aportes.push({ tipo: 'tarea', asignaturaId: t.asignaturaId || null, parteId: t.parteId || null, ms, clave: claveHechaTarea(t) });
  }
  return aportes;
}

/** Tareas ya hechas a las que les falta la duracion: hoy no suman horas. */
function tareasSinDuracion(datos) {
  return (datos.tareas || []).filter((t) => t.hecha && !(Number(t.duracionMin) > 0));
}

function resumenHoras(datos) {
  const ms = { clase: 0, tarea: 0, gimnasio: 0 };
  let numClases = 0;
  let numGimnasios = 0;
  const porAsignatura = new Map();
  const meter = (asignaturaId, tipo, duracion) => {
    if (!asignaturaId) return;
    if (!porAsignatura.has(asignaturaId)) {
      porAsignatura.set(asignaturaId, { numClases: 0, msClase: 0, msTarea: 0 });
    }
    const c = porAsignatura.get(asignaturaId);
    if (tipo === 'clase') {
      c.numClases++;
      c.msClase += duracion;
    } else {
      c.msTarea += duracion;
    }
  };
  for (const a of aportesDeEstudio(datos)) {
    if (a.tipo === 'clase') {
      ms.clase += a.ms;
      numClases++;
    } else if (a.tipo === 'gimnasio') {
      ms.gimnasio += a.ms;
      numGimnasios++;
    } else {
      ms.tarea += a.ms;
    }
    meter(a.asignaturaId, a.tipo, a.ms);
  }
  const horas = (m) => ({
    numClases: m.numClases || 0,
    horasClase: aHoras(m.msClase || 0),
    horasTarea: aHoras(m.msTarea || 0),
    horasGimnasio: aHoras(m.msGimnasio || 0),
    total: aHoras((m.msClase || 0) + (m.msTarea || 0) + (m.msGimnasio || 0)),
  });
  const entradas = [...porAsignatura.entries()]
    .map(([asignaturaId, m]) => ({ asignaturaId, ...horas(m) }))
    .sort((a, b) => b.total - a.total || a.asignaturaId.localeCompare(b.asignaturaId));
  // Lo que no es de ninguna asignatura sale de restarlo en milisegundos: si se
  // resta ya en horas redondeadas, el resto sale descuadrado.
  const enAsignaturas = (tipo) => [...porAsignatura.values()].reduce((s, m) => s + m[tipo], 0);
  const sinAsignatura = horas({
    numClases: numClases - entradas.reduce((s, e) => s + e.numClases, 0),
    msClase: ms.clase - enAsignaturas('msClase'),
    msTarea: ms.tarea - enAsignaturas('msTarea'),
  });
  return {
    ...horas({ numClases, msClase: ms.clase, msTarea: ms.tarea, msGimnasio: ms.gimnasio }),
    numGimnasios,
    porAsignatura: entradas,
    sinAsignatura,
  };
}

/** "2 h" si es entero, "2,5 h" si no. Una hora es 3600000 ms. */
function formatearHoras(horas) {
  if (Number.isInteger(horas)) return `${horas} h`;
  return `${horas.toFixed(1).replace('.', ',')} h`;
}

/** Milisegundos a horas, redondeadas a una decimal. */
function aHoras(ms) {
  return Math.round((ms / 3600000) * 10) / 10;
}

/**
 * Que asignaturas se ven en el bloque de horas de Progreso. La eleccion se
 * guarda en la config (horasAsignaturas). Si no hay ninguna guardada (null),
 * se ven todas las activas; si es una lista, solo esas, aunque este vacia.
 * Devuelve un Set de ids.
 */
function idsHorasVisibles(asignaturas, seleccion) {
  if (!Array.isArray(seleccion)) return new Set(asignaturas.filter((a) => a.activa).map((a) => a.id));
  const ids = new Set(seleccion);
  return new Set(asignaturas.filter((a) => a.activa && ids.has(a.id)).map((a) => a.id));
}

/**
 * Las asignaturas que el bloque de horas enseña: las elegidas y con alguna hora
 * contabilizada, más una fila final sin asignatura para que el total cuadre.
 * El total es el maximo, para que la barra mas larga sea siempre la misma.
 */
function filasHorasPorAsignatura(resumen, visibles) {
  const elegidas = resumen.porAsignatura.filter((e) => visibles.has(e.asignaturaId));
  const filas = elegidas.slice();
  if (resumen.sinAsignatura.total > 0) filas.push({ asignaturaId: null, ...resumen.sinAsignatura });
  const maximo = filas.reduce((s, f) => Math.max(s, f.total), 0);
  return { filas, maximo };
}

/** Filas para el ranking horizontal de horas totales por asignatura. */
function totalesHorasPorAsignatura(resumen, visibles = null) {
  const filas = resumen.porAsignatura
    .filter((e) => !visibles || visibles.has(e.asignaturaId))
    .map((e) => {
      const a = porIdAsignatura(e.asignaturaId);
      return {
        id: e.asignaturaId,
        nombre: a ? a.nombre : e.asignaturaId,
        corto: a ? a.corto || a.nombre : e.asignaturaId,
        color: a ? a.color : '#8892b0',
        horasClase: e.horasClase,
        horasTarea: e.horasTarea,
        total: e.total,
      };
    });
  if (resumen.sinAsignatura.total > 0) {
    filas.push({
      id: null,
      nombre: 'Sin asignatura',
      corto: 'Sin asignatura',
      color: '#8892b0',
      horasClase: resumen.sinAsignatura.horasClase,
      horasTarea: resumen.sinAsignatura.horasTarea,
      total: resumen.sinAsignatura.total,
    });
  }
  return filas.sort((a, b) => b.total - a.total || String(a.nombre).localeCompare(String(b.nombre)));
}

/**
 * Horas de tareas completadas por parte de una asignatura. Las clases no tienen
 * parte asignada y quedan fuera: se dice en el texto del gráfico.
 */
function partesConHoras(datos, asignaturaId) {
  const ms = new Map();
  for (const a of aportesDeEstudio(datos)) {
    if (a.tipo !== 'tarea' || a.asignaturaId !== asignaturaId) continue;
    const p = a.parteId ? porIdParte(a.parteId) : null;
    const id = p && p.asignaturaId === asignaturaId ? p.id : '__sin_parte__';
    ms.set(id, (ms.get(id) || 0) + a.ms);
  }
  const fila = (id, clave, nombre, tema, milis, orden) => {
    const horas = aHoras(milis);
    return { id, clave, nombre, tema, horas, total: horas, orden, color: colorParteHoras(clave) };
  };
  const conParte = partesDeAsignatura(asignaturaId)
    .filter((p) => (ms.get(p.id) || 0) > 0)
    .map((p) =>
      fila(p.id, `parte:${p.id}`, p.nombre, p.tema, ms.get(p.id), Number(p.orden) || 0),
    );
  const sinParte = ms.has('__sin_parte__')
    ? [fila('__sin_parte__', 'sin-parte', 'Sin parte', '', ms.get('__sin_parte__'), Number.MAX_SAFE_INTEGER - 1)]
    : [];
  return [...conParte, ...sinParte].sort(
    (a, b) => b.total - a.total || a.orden - b.orden || a.nombre.localeCompare(b.nombre),
  );
}

/** Elige la asignatura del desglose por parte; solo dura lo que dure la sesión. */
function elegirParteHoras(asignaturaId, candidatas = null) {
  const lista = candidatas || asignaturasActivas().filter((a) => partesDeAsignatura(a.id).length);
  const id = lista.some((a) => a.id === asignaturaId)
    ? asignaturaId
    : lista.length ? lista[0].id : null;
  estado.parteHorasAsignatura = id;
  return id;
}

/** Evolución semanal de las horas por parte, con el mismo formato que la de asignaturas. */
function horasPorParteSemana(datos, { asignaturaId, semanas = 12, atras = 0 } = {}) {
  const acumulado = new Map();
  for (const a of aportesDeEstudio(datos)) {
    if (a.tipo !== 'tarea' || a.asignaturaId !== asignaturaId || !a.clave) continue;
    const p = a.parteId ? porIdParte(a.parteId) : null;
    const id = p && p.asignaturaId === asignaturaId ? `parte:${p.id}` : 'sin-parte';
    const lunes = lunesDe(a.clave);
    if (!acumulado.has(lunes)) acumulado.set(lunes, new Map());
    const mapa = acumulado.get(lunes);
    mapa.set(id, (mapa.get(id) || 0) + a.ms);
  }
  const lunesActual = lunesVentana(atras);
  const salida = [];
  for (let i = semanas - 1; i >= 0; i--) {
    const lunes = sumarDias(lunesActual, -7 * i);
    const porParte = {};
    let total = 0;
    for (const [id, ms] of acumulado.get(lunes) || []) {
      porParte[id] = aHoras(ms);
      total += aHoras(ms);
    }
    salida.push({ lunes, horas: Math.round(total * 10) / 10, total: Math.round(total * 10) / 10, porParte });
  }
  return salida;
}

/** Ranking de horas totales: horizontal por defecto, o en columnas verticales. */
function graficoHorasBarrasHtml(filas, { maximo = null, vertical = false } = {}) {
  if (!filas.length) return '<div class="vacio"><span>∑</span>Todavía no hay horas que contar.</div>';
  const tope = maximo == null ? Math.max(1, ...filas.map((f) => f.total)) : maximo;
  const porcentaje = (total) => (tope > 0 ? Math.max(0, Math.min(100, (total / tope) * 100)) : 0);
  const detalle = (f) => (f.horasClase == null
    ? `Tema: ${f.tema || 'Sin tema'}`
    : `En clase: ${formatearHoras(f.horasClase)} · En casa: ${formatearHoras(f.horasTarea)}`);
  if (vertical) {
    return `<div class="grafico-horas-vertical">${filas
      .map((f) => `<div class="grafico-horas-columna" title="${esc(detalle(f))}">
        <strong class="cifra">${formatearHoras(f.total)}</strong>
        <div class="grafico-horas-barra"><div class="grafico-horas-relleno" style="height:${porcentaje(f.total).toFixed(1)}%;background:${esc(f.color)}"></div></div>
        <span class="grafico-horas-nombre">${esc(f.corto || f.nombre)}</span>
      </div>`)
      .join('')}</div>`;
  }
  return `<div class="grafico-horas-lista">${filas
    .map((f) => {
      const ancho = porcentaje(f.total);
      return `<div class="grafico-horas-fila" title="${esc(detalle(f))}">
        <span class="grafico-horas-nombre"><i class="punto" style="background:${esc(f.color)}"></i>${esc(f.corto || f.nombre)}</span>
        <div class="barra"><div class="barra-relleno" style="width:${ancho.toFixed(1)}%;background:${esc(f.color)}"></div></div>
        <strong class="cifra">${formatearHoras(f.total)}</strong>
      </div>`;
    })
    .join('')}</div>`;
}

/* --------------------------------------------------------------- horas/meta */

/**
 * Frases de animo por tramo de la meta semanal. Hay seis por tramo y se elige
 * una de forma estable (segun la semana) para que cambie al entrar cada semana
 * en vez de parpadear en cada repintado.
 */
const FRASES_HORAS = {
  inicio: [
    'Toda montaña se empieza por el primer paso. ¡A por la semana!',
    'El secreto no es tener ganas, es empezar. Ya estás en ello.',
    'Cada minuto de estudio suma. Empieza por uno.',
    'Hoy es un buen día para dar la primera hora de la semana.',
    'La motivación llega andando, no esperando. Empieza y verás.',
    'No hace falta ver la cima: basta con dar el primer paso.',
  ],
  arranque: [
    'Ya estás en marcha: el resto es cuesta abajo.',
    'Buen ritmo. La constancia te está cambiando por dentro.',
    'Poco a poco se hace el hábito, y tú ya lo has empezado.',
    'Cada hora que sumas te acerca un poco más. Sigue.',
    'Se nota que le estás poniendo ganas. Mantén el paso.',
    'Los primeros minutos son los más difíciles, y ya los llevas.',
  ],
  medio: [
    '¡A mitad de camino! Se nota tu esfuerzo.',
    'Vas por la mitad y la meta se ve más cerca. Un empujón más.',
    'La disciplina de hoy es el resultado de mañana.',
    'Medio objetivo hecho: demuestras que puedes con esto.',
    'Vas justo por donde tienes que ir. No lo sueltes.',
    'Estás construyendo algo grande hora a hora.',
  ],
  recta: [
    '¡Recta final! Un último esfuerzo y es tuya.',
    'Estás muy cerca. No aflojes ahora, que ya casi está.',
    'Se ve la meta desde aquí: aguanta el ritmo un poco más.',
    'Tu yo del futuro te lo va a agradecer. Vamos.',
    'Un último empujón y lo tienes. Tú puedes.',
    'Lo difícil ya lo has hecho; queda lo bonito: rematar.',
  ],
  meta: [
    '¡Meta semanal conseguida! Eres pura constancia.',
    '¡Objetivo alcanzado! Esto ya es tu nivel de exigencia.',
    'Lo has hecho: estas horas no se consiguen por suerte.',
    '¡Brutal! Has cumplido tu semana. Siéntete orgulloso.',
    'Objetivo cumplido. Así se construye un buen hábito.',
    'Has llegado a la meta. Disfrútalo, te lo has ganado.',
  ],
  superada: [
    '¡Y encima has ido más allá de tu meta! Imparable.',
    'Has rebasado lo que te pediste. Esto es otro nivel.',
    'Meta superada. Descansa, te lo has ganado con creces.',
    'Estás demostrando de lo que eres capaz. Enorme.',
    'Te has pasado de la meta y de tus propias expectativas.',
    'Superar el objetivo ya empieza a ser tu costumbre.',
  ],
};

/** Meta de horas semanales guardada en la config; 50 por defecto. */
function metaHorasSemana() {
  const valor = Number(estado.datos?.config?.metaHorasSemana);
  return Number.isFinite(valor) && valor > 0 ? valor : 50;
}

/**
 * Horas dedicadas de verdad (clases asistidas ya pasadas + tareas completadas +
 * gimnasio ya hecho) agrupadas por semana, de la mas antigua a la mas reciente.
 * Devuelve una lista de { lunes, horas }, con las semanas sin actividad
 * incluidas para que el gráfico tenga un eje de tiempo continuo.
 */
function lunesVentana(atras = 0) {
  const paso = Math.max(0, Number(atras) || 0);
  return sumarDias(lunesDe(hoyClave()), -7 * paso);
}

function horasPorSemana(datos, { semanas = 12, atras = 0 } = {}) {
  const acumulado = new Map();
  const porAsig = new Map();
  for (const a of aportesDeEstudio(datos)) {
    if (!a.clave) continue;
    const lunes = lunesDe(a.clave);
    acumulado.set(lunes, (acumulado.get(lunes) || 0) + a.ms);
    if (!porAsig.has(lunes)) porAsig.set(lunes, new Map());
    const mapa = porAsig.get(lunes);
    const clave = a.tipo === 'gimnasio' ? '__gimnasio__' : a.asignaturaId || '';
    mapa.set(clave, (mapa.get(clave) || 0) + a.ms);
  }
  const lunesActual = lunesVentana(atras);
  const salida = [];
  for (let i = semanas - 1; i >= 0; i--) {
    const lunes = sumarDias(lunesActual, -7 * i);
    const porAsignatura = {};
    for (const [clave, ms] of porAsig.get(lunes) || []) porAsignatura[clave] = aHoras(ms);
    salida.push({ lunes, horas: aHoras(acumulado.get(lunes) || 0), porAsignatura });
  }
  return salida;
}

/**
 * Horas de un tipo de aporte por dia o por semana, con los periodos vacios a
 * cero para que el eje del grafico sea continuo. Lo usan las clases asistidas y
 * el estudio en casa, así que las dos series comparten claves y escala.
 */
function horasPorTipo(datos, tipo, { unidad = 'dia', dias = 28, semanas = 12, atras = 0 } = {}) {
  const acumulado = new Map();
  for (const a of aportesDeEstudio(datos)) {
    if (a.tipo !== tipo || !a.clave) continue;
    const clave = unidad === 'semana' ? lunesDe(a.clave) : a.clave;
    acumulado.set(clave, (acumulado.get(clave) || 0) + a.ms);
  }
  const referencia = unidad === 'semana' ? lunesVentana(atras) : hoyClave();
  const pasos = unidad === 'semana' ? semanas : dias;
  const salida = [];
  for (let i = pasos - 1; i >= 0; i--) {
    const clave = sumarDias(referencia, unidad === 'semana' ? -7 * i : -i);
    salida.push({ clave, horas: aHoras(acumulado.get(clave) || 0) });
  }
  return salida;
}

/** Horas de clase a las que has ido de verdad, agrupadas por dia. */
function horasClasePorDia(datos, { dias = 28 } = {}) {
  return horasPorTipo(datos, 'clase', { unidad: 'dia', dias });
}

/** Horas de clase a las que fuiste, agrupadas por semana (lunes a domingo). */
function clasesPorSemana(datos, { semanas = 12, atras = 0 } = {}) {
  return horasPorTipo(datos, 'clase', { unidad: 'semana', semanas, atras });
}

/** Horas de estudio en casa: tareas completadas con duración, por dia. */
function estudioCasaPorDia(datos, { dias = 28 } = {}) {
  return horasPorTipo(datos, 'tarea', { unidad: 'dia', dias });
}

/** Horas de estudio en casa, agrupadas por semana (lunes a domingo). */
function estudioCasaPorSemana(datos, { semanas = 12, atras = 0 } = {}) {
  return horasPorTipo(datos, 'tarea', { unidad: 'semana', semanas, atras });
}

/** Junta las dos series para que cada barra lleve clase abajo y casa arriba. */
function serieClaseYCasa(clases, casa) {
  return clases.map((s, i) => ({ ...s, casa: casa[i]?.horas || 0 }));
}

/**
 * Horas estudiadas por asignatura en cada una de las ultimas semanas, para ver a
 * cual le dedicas de verdad el tiempo. Devuelve una lista de
 * { lunes, total, porAsignatura } donde porAsignatura solo trae claves con
 * actividad, ordenada de la semana mas antigua a la actual. `visibles` (Set de
 * ids) filtra las asignaturas que aparecen, igual que el reparto de horas.
 */
function horasPorAsignaturaSemana(datos, { semanas = 12, visibles = null, atras = 0 } = {}) {
  const acumulado = new Map();
  for (const a of aportesDeEstudio(datos)) {
    if (!a.clave || !a.asignaturaId) continue;
    if (visibles && !visibles.has(a.asignaturaId)) continue;
    const lunes = lunesDe(a.clave);
    if (!acumulado.has(lunes)) acumulado.set(lunes, new Map());
    const mapa = acumulado.get(lunes);
    mapa.set(a.asignaturaId, (mapa.get(a.asignaturaId) || 0) + a.ms);
  }
  const lunesActual = lunesVentana(atras);
  const salida = [];
  for (let i = semanas - 1; i >= 0; i--) {
    const lunes = sumarDias(lunesActual, -7 * i);
    const porAsignatura = {};
    let total = 0;
    for (const [id, ms] of acumulado.get(lunes) || []) {
      porAsignatura[id] = aHoras(ms);
      total += aHoras(ms);
    }
    salida.push({ lunes, horas: Math.round(total * 10) / 10, total: Math.round(total * 10) / 10, porAsignatura });
  }
  return salida;
}

/**
 * Horas por asignatura de UNA semana concreta del calendario. Cuenta lo mismo
 * que Progreso (clases asistidas ya pasadas y tareas completadas con duración),
 * deja fuera el gimnasio —no se reparte por asignatura— y respeta el filtro de
 * asignaturas visibles. Devuelve las filas de mayor a menor horas.
 */
function horasPorAsignaturaDeSemana(datos, lunes, visibles = null) {
  const acumulado = new Map();
  let totalMs = 0;
  for (const a of aportesDeEstudio(datos || {})) {
    if (!a.clave || !a.asignaturaId || lunesDe(a.clave) !== lunes) continue;
    if (visibles && !visibles.has(a.asignaturaId)) continue;
    if (!acumulado.has(a.asignaturaId)) acumulado.set(a.asignaturaId, { claseMs: 0, tareaMs: 0 });
    acumulado.get(a.asignaturaId)[a.tipo === 'clase' ? 'claseMs' : 'tareaMs'] += a.ms;
    totalMs += a.ms;
  }
  const filas = [...acumulado.entries()]
    .map(([id, ms]) => {
      const a = porIdAsignatura(id);
      return {
        id,
        nombre: a ? a.nombre : id,
        corto: a ? a.corto || a.nombre : id,
        color: a ? a.color : '#8892b0',
        horasClase: aHoras(ms.claseMs),
        horasTarea: aHoras(ms.tareaMs),
        total: aHoras(ms.claseMs + ms.tareaMs),
      };
    })
    .filter((f) => f.total > 0)
    .sort((a, b) => b.total - a.total || compararHorasAsignatura([a.id], [b.id]));
  return { filas, total: aHoras(totalMs) };
}

/** Semana que manda en la barrita lateral: la vista en Calendario o el día elegido. */
function semanaParaBarrita() {
  if (estado.modoCalendario === 'semana' || !estado.diaSel) return estado.semana || lunesDe(hoyClave());
  return lunesDe(estado.diaSel);
}

/** Contenido de la barrita de horas por asignatura de la lateral. */
function barritaHorasAsignaturaLateral(lunes) {
  if (!estado.datos) return '';
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(lunes)) ? lunes : lunesDe(hoyClave());
  const fin = sumarDias(dia, 6);
  const visibles = idsHorasVisibles(asignaturasActivas(), estado.datos.config?.horasAsignaturas);
  const { filas, total } = horasPorAsignaturaDeSemana(estado.datos, dia, visibles);
  const rango = `${dia.slice(8, 10)}/${dia.slice(5, 7)} – ${fin.slice(8, 10)}/${fin.slice(5, 7)}`;
  return `<div class="lateral-barrita-cab"><span>Horas por asignatura · ${esc(rango)}</span><strong>${formatearHoras(total)}</strong></div>
    ${
      filas.length
        ? graficoHorasBarrasHtml(filas)
        : '<p class="pista">Sin horas esta semana todavía.</p>'
    }
    <p class="pista">Clase asistida y tareas hechas. El gimnasio no se reparte por asignatura.</p>`;
}

/** Mantiene la barrita de la lateral al día al cambiar de semana o de datos. */
function pintarBarritaAsignaturas() {
  const hueco = $('#barrita-asignaturas');
  if (hueco) hueco.innerHTML = barritaHorasAsignaturaLateral(semanaParaBarrita());
}

/**
 * Cuantas tareas has creado y cuantas has completado cada semana. Solo cuenta
 * tareas normales (no las del plan semanal), para medir tu ritmo real de trabajo.
 * Devuelve { lunes, creadas, completadas } de la semana mas antigua a la actual.
 */
function ritmoTareas(datos, { semanas = 12, atras = 0 } = {}) {
  const creadas = new Map();
  const completadas = new Map();
  const claveDeIso = (iso) => {
    if (!iso) return null;
    const ms = Date.parse(iso);
    return Number.isNaN(ms) ? null : lunesDe(claveFecha(ms));
  };
  for (const t of datos.tareas || []) {
    if (t.planSemanal) continue;
    const c = claveDeIso(t.creada);
    if (c) creadas.set(c, (creadas.get(c) || 0) + 1);
    const f = claveHechaTarea(t);
    if (f) {
      const lunes = lunesDe(f);
      completadas.set(lunes, (completadas.get(lunes) || 0) + 1);
    }
  }
  const lunesActual = lunesVentana(atras);
  const salida = [];
  for (let i = semanas - 1; i >= 0; i--) {
    const lunes = sumarDias(lunesActual, -7 * i);
    salida.push({ lunes, creadas: creadas.get(lunes) || 0, completadas: completadas.get(lunes) || 0 });
  }
  return salida;
}

/**
 * Quita las semanas de importacion masiva de la serie de `ritmoTareas`: la
 * carga inicial del curso (cientos de tareas de golpe) aplasta el resto de
 * barras y no deja ver el ritmo real. Se detecta como un pico de al menos 50
 * creadas que ademas quintuplica la mediana de las demas semanas.
 */
function sinImportacionMasiva(ritmo) {
  if (ritmo.length < 2) return ritmo;
  return ritmo.filter((semana, i) => {
    const otras = ritmo.filter((_, j) => j !== i).map((s) => s.creadas).sort((a, b) => a - b);
    const medio = Math.floor(otras.length / 2);
    const mediana = otras.length % 2 ? otras[medio] : (otras[medio - 1] + otras[medio]) / 2;
    return !(semana.creadas >= 50 && semana.creadas >= 5 * Math.max(1, mediana));
  });
}

/**
 * Compara lo completado en la ultima semana con la anterior: >0 vas acelerando,
 * <0 frenando. Devuelve tambien la suma y cuantas semanas con actividad hay.
 */
function tendenciaTareas(semanas) {
  if (!semanas.length) return { delta: 0, totalCompletadas: 0, semanasActivas: 0, mejor: 0 };
  const ultima = semanas[semanas.length - 1];
  const anterior = semanas.length > 1 ? semanas[semanas.length - 2] : { completadas: 0 };
  const delta = ultima.completadas - anterior.completadas;
  const totalCompletadas = semanas.reduce((s, x) => s + x.completadas, 0);
  const semanasActivas = semanas.filter((x) => x.creadas > 0 || x.completadas > 0).length;
  const mejor = semanas.reduce((s, x) => Math.max(s, x.completadas), 0);
  return { delta, totalCompletadas, semanasActivas, mejor };
}

/**
 * Calendario de constancia: por cada dia de los ultimos `dias`, si hubo actividad
 * (clases a las que fuiste, estudio en casa o gimnasio) y cuantas horas, mas la racha actual
 * y la mejor racha de dias seguidos con actividad. Empieza en lunes para que la
 * cuadricula salga alineada por semanas.
 */
function constanciaEstudio(datos, { dias = 98 } = {}) {
  const porDia = new Map();
  for (const a of aportesDeEstudio(datos)) {
    if (!a.clave) continue;
    porDia.set(a.clave, (porDia.get(a.clave) || 0) + a.ms);
  }
  const hoy = hoyClave();
  const inicio = lunesDe(sumarDias(hoy, -(dias - 1)));
  const lista = [];
  let clave = inicio;
  let guardia = 0;
  while (clave <= hoy && guardia < 400) {
    const ms = porDia.get(clave) || 0;
    lista.push({ clave, activo: ms > 0, horas: aHoras(ms) });
    clave = sumarDias(clave, 1);
    guardia++;
  }
  let rachaActual = 0;
  for (let i = lista.length - 1; i >= 0; i--) {
    if (lista[i].activo) rachaActual++;
    else if (lista[i].clave !== hoy) break;
    // Si hoy aun no hay actividad, no rompe la racha: puede estudiar mas tarde.
  }
  let mejor = 0;
  let corriendo = 0;
  for (const d of lista) {
    if (d.activo) {
      corriendo++;
      mejor = Math.max(mejor, corriendo);
    } else {
      corriendo = 0;
    }
  }
  const totalDiasActivos = lista.filter((d) => d.activo).length;
  const totalHoras = Math.round(lista.reduce((s, d) => s + d.horas, 0) * 10) / 10;
  return { dias: lista, rachaActual, mejorRacha: mejor, totalDiasActivos, totalHoras };
}

/**
 * Carga de la semana actual: horas de clase que tienes en el horario, horas de
 * gimnasio, horas de estudio planificadas (tareas sin hacer con duracion) y lo
 * que ya has hecho en casa.
 *
 * De los 168 h de la semana se descuenta lo que no es tuyo: el sueno (9 h al
 * dia), las comidas (1 h al dia) y el viaje en bus (1 h de lunes a viernes).
 * Quedan 93 h disponibles, que es la base contra la que se compara lo ocupado.
 * `exceso` es lo que se pasa de esas 93 h: no se recorta, se enseña.
 */
function cargaSemanal(datos, { base = 80 } = {}) {
  const hoy = hoyClave();
  const lunes = lunesDe(hoy);
  const domingo = sumarDias(lunes, 6);

  let msClase = 0;
  let msGimnasio = 0;
  for (const ev of datos.eventos || []) {
    const esClase = ev.tipo === 'clase' || ev.tipo === 'laboratorio';
    const esGimnasio = ev.tipo === 'gimnasio' && ev.fuente === 'gimnasio';
    if (!esClase && !esGimnasio) continue;
    const dia = ev.inicio != null ? claveFecha(ev.inicio) : null;
    if (!dia || dia < lunes || dia > domingo) continue;
    const fin = ev.fin || ev.inicio + 3600000;
    const ms = Math.max(0, fin - ev.inicio);
    if (esGimnasio) msGimnasio += ms;
    else msClase += ms;
  }

  let msEstudioPendiente = 0;
  let msEstudioHecho = 0;
  for (const t of datos.tareas || []) {
    if (t.fecha == null || t.fecha < lunes || t.fecha > domingo) continue;
    const ms = (Number(t.duracionMin) || 0) * 60000;
    if (!(ms > 0)) continue;
    if (t.hecha) msEstudioHecho += ms;
    else msEstudioPendiente += ms;
  }

  const claseHoras = aHoras(msClase);
  const gimnasioHoras = aHoras(msGimnasio);
  const estudioHoras = aHoras(msEstudioPendiente + msEstudioHecho);
  const planificadoHoras = aHoras(msEstudioPendiente);
  const hechasHoras = aHoras(msEstudioHecho);
  const ocupadas = aHoras(msClase + msGimnasio + msEstudioPendiente + msEstudioHecho);

  const semanaHoras = 168;
  const baseHoras = Math.round(Math.max(0, Number(base) || 0) * 10) / 10;
  const noDisponible = Math.round(Math.max(0, semanaHoras - baseHoras) * 10) / 10;
  const libre = Math.round(Math.max(0, baseHoras - ocupadas) * 10) / 10;
  const exceso = Math.round(Math.max(0, ocupadas - baseHoras) * 10) / 10;
  const porcentaje = baseHoras > 0 ? Math.min(100, Math.round((ocupadas / baseHoras) * 100)) : 0;
  const alerta = porcentaje > 90 ? 'alta' : porcentaje >= 70 ? 'media' : 'baja';
  return {
    claseHoras,
    gimnasioHoras,
    estudioHoras,
    planificadoHoras,
    hechasHoras,
    ocupadas,
    base: baseHoras,
    noDisponible,
    libre,
    exceso,
    porcentaje,
    alerta,
    semanaHoras,
  };
}

/** Semanas seguidas, desde la actual hacia atras, en las que llegaste a la meta. */
function rachaSemanas(semanas, meta) {
  if (!(meta > 0)) return 0;
  let racha = 0;
  for (let i = semanas.length - 1; i >= 0; i--) {
    if (semanas[i].horas >= meta - 1e-9) racha++;
    else break;
  }
  return racha;
}

/**
 * Ventana de semanas que se dibuja en los graficos: las ultimas `semanas`,
 * quitando las iniciales sin actividad (barras vacias que no aportan nada)
 * pero dejando al menos `minimo` barras, para que el grafico no se quede con
 * una o dos semanas sueltas. Es la misma regla para el modal y para Progreso.
 */
function semanasParaGrafico(semanas, { semanas: total = 12, minimo = 6 } = {}) {
  const lista = (semanas || []).slice(-total);
  const primero = lista.findIndex((s) => s.horas > 0);
  if (primero <= 0) return lista;
  return lista.slice(Math.min(primero, Math.max(0, lista.length - minimo)));
}

/** Primera semana con algo que ensenar, para no navegar hacia el infinito. */
function maxSemanasAtras(datos) {
  const lunesActual = lunesDe(hoyClave());
  let primera = null;
  const mirar = (clave) => {
    if (!clave || clave > lunesActual) return;
    const lunes = lunesDe(clave);
    if (!primera || lunes < primera) primera = lunes;
  };
  for (const a of aportesDeEstudio(datos)) mirar(a.clave);
  for (const t of datos.tareas || []) {
    mirar(t.fecha);
    const hecha = claveHechaTarea(t);
    if (hecha) mirar(hecha);
    if (t.creada) {
      const ms = Date.parse(t.creada);
      if (!Number.isNaN(ms)) mirar(claveFecha(ms));
    }
  }
  for (const ev of datos.eventos || []) {
    if (ev.inicio != null) mirar(claveFecha(ev.inicio));
  }
  if (!primera) return 0;
  const dias = Math.round((Date.parse(`${lunesActual}T00:00:00Z`) - Date.parse(`${primera}T00:00:00Z`)) / 86400000);
  return Math.max(0, Math.floor(dias / 7));
}

/** Texto corto del rango que se esta viendo: "05/10 – 16/11". */
function rangoSemanasTexto(semanas) {
  const claves = (semanas || []).map((s) => s.lunes).filter(Boolean);
  if (!claves.length) return '';
  const primera = claves[0];
  const ultima = sumarDias(claves[claves.length - 1], 6);
  const corta = (clave) => `${clave.slice(8, 10)}/${clave.slice(5, 7)}`;
  return `${corta(primera)} – ${corta(ultima)}`;
}

/** Controles de la ventana de semanas que comparten Progreso y el modal. */
function navegacionSemanasHtml(semanas) {
  const atras = Math.max(0, Number(estado.semanasAtras) || 0);
  const max = maxSemanasAtras(estado.datos);
  const rango = rangoSemanasTexto(semanas);
  return `<div class="nav-semanas">
    <button type="button" class="btn btn-mini" data-semanas-paso="1" ${atras >= max ? 'disabled' : ''} title="Ver semanas anteriores">‹ Anteriores</button>
    <span class="nav-semanas-rango">${esc(rango || 'Sin datos')}${atras ? ` · ${atras} sem. atrás` : ''}</span>
    <button type="button" class="btn btn-mini" data-semanas-paso="-1" ${atras === 0 ? 'disabled' : ''} title="Ver semanas más recientes">Siguientes ›</button>
    ${atras ? '<button type="button" class="btn btn-mini" data-semanas-paso="actual">Actual</button>' : ''}
  </div>`;
}

function moverSemanas(paso) {
  const max = maxSemanasAtras(estado.datos);
  if (paso === 'actual') estado.semanasAtras = 0;
  else estado.semanasAtras = Math.max(0, Math.min(max, (Number(estado.semanasAtras) || 0) + Number(paso || 0)));
}

/**
 * Cuanto falta para la meta semanal y a que ritmo diario habria que ir. Cuenta
 * los dias que quedan de semana incluido hoy, para que el numero sea accionable.
 */
function ritmoSemanal(horas, meta, hoy = hoyClave()) {
  const diasRestantes = Math.max(1, 6 - indiceDiaSemana(hoy));
  const falta = Math.max(0, Math.round((meta - horas) * 10) / 10);
  const cumplida = horas >= meta - 1e-9;
  const sobra = Math.max(0, Math.round((horas - meta) * 10) / 10);
  const porDia = cumplida ? 0 : Math.round((falta / diasRestantes) * 10) / 10;
  return { falta, diasRestantes, porDia, cumplida, sobra };
}

/** Diferencia de horas entre la ultima semana y la anterior (para la tendencia). */
function deltaSemanal(semanas) {
  if (semanas.length < 2) return 0;
  const a = semanas[semanas.length - 2].horas;
  const b = semanas[semanas.length - 1].horas;
  return Math.round((b - a) * 10) / 10;
}

/** Hitos (25/50/75/100%) cuya meta se cruza al pasar de `antes` a `despues`. */
function hitosCruzados(antes, despues, meta) {
  if (!(despues > antes)) return [];
  return HITOS_HORAS.map((h) => ({ ...h, objetivo: Math.round(meta * h.fraccion * 10) / 10 })).filter(
    (h) => h.objetivo > antes + 1e-9 && h.objetivo <= despues + 1e-9,
  );
}

/** Frase de animo que toca: depende del tramo de la meta y de la semana. */
function fraseHoras(horas, meta, semilla = 0) {
  const ratio = meta > 0 ? horas / meta : 0;
  let banda = 'inicio';
  if (horas > 0) {
    if (ratio < 0.25) banda = 'arranque';
    else if (ratio < 0.75) banda = 'medio';
    else if (ratio < 1) banda = 'recta';
    else if (ratio < 1.2) banda = 'meta';
    else banda = 'superada';
  }
  const lista = FRASES_HORAS[banda];
  return lista[Math.abs(Math.floor(semilla) + lista.length) % lista.length];
}

/** Hitos que marcan el avance hacia la meta semanal (25/50/75/100%). */
const HITOS_HORAS = [
  { id: 'arranque', fraccion: 0.25, etiqueta: 'Arrancar' },
  { id: 'mitad', fraccion: 0.5, etiqueta: 'A mitad' },
  { id: 'recta', fraccion: 0.75, etiqueta: 'Recta final' },
  { id: 'meta', fraccion: 1, etiqueta: 'Meta' },
];

/** Los mini objetivos de la semana: cada hito con su objetivo en horas y si ya cae. */
function miniObjetivosHoras(horas, meta) {
  return HITOS_HORAS.map((h) => {
    const objetivo = Math.round(meta * h.fraccion * 10) / 10;
    return { ...h, objetivo, alcanzado: horas >= objetivo - 1e-9 };
  });
}

/** Chips con los hitos de la semana; los ya conseguidos van marcados. */
function chipsHitosHoras(horas, meta) {
  return miniObjetivosHoras(horas, meta)
    .map((h) => {
      const faltan = Math.round((h.objetivo - horas) * 10) / 10;
      const titulo = h.alcanzado ? '¡Conseguido!' : `Te faltan ${formatearHoras(faltan > 0 ? faltan : 0)}`;
      return `<span class="hito-horas${h.alcanzado ? ' alcanzado' : ''}" title="${esc(titulo)}">${h.alcanzado ? '✓' : '○'} ${esc(h.etiqueta)} · ${formatearHoras(h.objetivo)}</span>`;
    })
    .join('');
}

/* Estado de la vista de horas que solo vive en la sesion: modo del gráfico y
   ultima lectura (para celebrar los hitos que se cruzan mientras miras). */
let horasModo = 'total';
let clasesUnidad = 'dia';
let horasVistas = null;

/** Color con el que se pinta la porcion de una asignatura (gris si no tiene). */
function colorHoras(asignaturaId) {
  if (asignaturaId === '__gimnasio__') return '#e879f9';
  if (!asignaturaId) return '#8892b0';
  const a = porIdAsignatura(asignaturaId);
  return a ? a.color : '#7c9cff';
}

/** Nombre visible de una porcion del grafico: asignatura, gimnasio o sin asignatura. */
function nombreHoras(asignaturaId) {
  if (asignaturaId === '__gimnasio__') return 'Gimnasio';
  if (!asignaturaId) return 'Sin asignatura';
  const a = porIdAsignatura(asignaturaId);
  return a ? a.corto || a.nombre : asignaturaId;
}

/** Posicion de una asignatura en la config: manda el orden estable de la app. */
function ordenHorasAsignatura(id) {
  if (id === '__gimnasio__') return Number.MAX_SAFE_INTEGER - 1;
  if (!id) return Number.MAX_SAFE_INTEGER;
  const i = asignaturas().findIndex((a) => a.id === id);
  return i < 0 ? Number.MAX_SAFE_INTEGER - 2 : i;
}

/** Compara dos entradas [id, horas] para pintarlas siempre en el mismo orden. */
function compararHorasAsignatura(a, b) {
  return ordenHorasAsignatura(a[0]) - ordenHorasAsignatura(b[0]);
}

function indiceParteHoras(clave) {
  const id = String(clave || '').startsWith('parte:') ? String(clave).slice(6) : null;
  if (!id) return -1;
  const p = porIdParte(id);
  if (!p) return -1;
  return partesDeAsignatura(p.asignaturaId).findIndex((x) => x.id === id);
}

/** Color estable de cada parte dentro de una asignatura, de la paleta de la app. */
function colorParteHoras(clave) {
  if (clave === 'sin-parte') return '#8892b0';
  const i = indiceParteHoras(clave);
  return i < 0 ? '#8892b0' : COLORES_ASIGNATURA[i % COLORES_ASIGNATURA.length];
}

function nombreParteHoras(clave) {
  if (clave === 'sin-parte') return 'Sin parte';
  const id = String(clave || '').startsWith('parte:') ? String(clave).slice(6) : null;
  const p = id ? porIdParte(id) : null;
  return p ? p.nombre : 'Parte';
}

/** Las partes se ordenan por su prioridad dentro de la asignatura. */
function compararHorasParte(a, b) {
  const ia = indiceParteHoras(a[0]);
  const ib = indiceParteHoras(b[0]);
  const oa = ia < 0 ? Number.MAX_SAFE_INTEGER : ia;
  const ob = ib < 0 ? Number.MAX_SAFE_INTEGER : ib;
  return oa - ob || String(a[0]).localeCompare(String(b[0]));
}

/**
 * Leyenda del gráfico apilado: asignaturas o partes, según el gráfico que la llama.
 */
function leyendaHoras(semanas, {
  clave = 'porAsignatura',
  nombreDe = nombreHoras,
  colorDe = colorHoras,
  comparar = compararHorasAsignatura,
  claveSin = null,
} = {}) {
  const ids = new Set();
  let sin = false;
  for (const s of semanas) {
    for (const [id, horas] of Object.entries(s[clave] || {})) {
      if (!(horas > 0)) continue;
      if (id === 'sin-parte' || id === '__sin_parte__' || id === null || id === undefined || id === '') sin = true;
      else ids.add(id);
    }
  }
  const partes = [...ids]
    .map((id) => [id, 0])
    .sort(comparar)
    .map(([id]) => `<span class="leyenda-item"><i class="punto" style="background:${esc(colorDe(id))}"></i>${esc(nombreDe(id))}</span>`);
  if (sin) {
    partes.push(`<span class="leyenda-item"><i class="punto" style="background:${esc(colorDe(claveSin))}"></i>${esc(nombreDe(claveSin))}</span>`);
  }
  return partes.join('');
}

/**
 * Motor comun de los graficos de barras en SVG: arma el lienzo, la rejilla, los
 * ejes y el reparto del ancho entre barras, y deja que cada grafico pinte sus
 * barras. Asi los tres graficos de horas comparten una sola implementacion.
 *
 * @param {object} opciones
 * @param {Array}  opciones.series      Items a representar, en orden.
 * @param {Function} opciones.valorDe   Valor a dibujar de cada item (numero).
 * @param {number} [opciones.techo]     Tope del eje Y. Si no se da, se calcula.
 * @param {number} [opciones.pasoTecho] Redondeo del tope (10 para horas).
 * @param {number} [opciones.meta]      Si se da, pinta linea de meta.
 * @param {Function} opciones.pintarBarra  (item, x, ancho, aAlto) -> svg.
 * @param {Function} [opciones.etiquetaDe] Etiqueta del eje X de un item.
 * @param {Function} [opciones.etiquetaCada] Devuelve cada cuanto rotular el eje X.
 * @param {Function} [opciones.esActual] Marca el item actual.
 * @param {Function} [opciones.tituloDe]  Texto del <title> de la barra.
 * @param {string}  [opciones.aria]       Texto alternativo del grafico.
 * @param {number}  [opciones.anchoBarra]  Proporcion del ancho de barra.
 * @param {boolean} [opciones.mostrarValor] Pone el numero encima de la barra.
 */
function svgBarrasBase(opciones) {
  const {
    series,
    valorDe,
    techo,
    pasoTecho = 10,
    meta = null,
    pintarBarra,
    etiquetaDe = () => '',
    etiquetaCada = () => true,
    esActual = () => false,
    aria = 'Gráfico de barras',
    proporcionBarra = 0.56,
    mostrarValor = true,
    textoMeta = null,
    W = 680,
    H = 260,
    izq = 46,
    der = 16,
    arriba = 16,
    abajo = 34,
  } = opciones;

  const anchoTrama = W - izq - der;
  const alto = H - arriba - abajo;
  const baseY = arriba + alto;

  const maxValor = Math.max(1, ...series.map(valorDe), meta === null ? 0 : meta);
  const tope = techo ?? Math.max(pasoTecho, Math.ceil((maxValor * 1.1) / pasoTecho) * pasoTecho);
  const y = (v) => baseY - (v / tope) * alto;
  const aAlto = (v) => (v / tope) * alto;
  const n = series.length || 1;
  const paso = anchoTrama / n;
  const anchoBarra = Math.max(2, paso * proporcionBarra);

  const rejilla = [];
  for (let i = 0; i <= 4; i++) {
    const val = (tope / 4) * i;
    rejilla.push(
      `<line x1="${izq}" y1="${y(val).toFixed(1)}" x2="${W - der}" y2="${y(val).toFixed(1)}" class="grafico-rejilla"/>` +
        `<text x="${izq - 8}" y="${(y(val) + 4).toFixed(1)}" class="grafico-eje" text-anchor="end">${Math.round(val)}</text>`,
    );
  }

  const barras = series.map((item, i) => {
    const x = izq + paso * i + (paso - anchoBarra) / 2;
    const valor = valorDe(item);
    const ctx = { valor, actual: esActual(item), arriba, alto, baseY, y, aAlto };
    return (
      pintarBarra(item, x, anchoBarra, aAlto, ctx) +
      (mostrarValor && valor > 0
        ? `<text x="${(x + anchoBarra / 2).toFixed(1)}" y="${(baseY - aAlto(valor) - 4).toFixed(1)}" class="grafico-valor" text-anchor="middle">${valor}</text>`
        : '') +
      (etiquetaCada(item, i)
        ? `<text x="${(x + anchoBarra / 2).toFixed(1)}" y="${H - 12}" class="grafico-eje" text-anchor="middle">${etiquetaDe(item)}</text>`
        : '')
    );
  });

  const lineaMeta =
    meta === null
      ? ''
      : `<line x1="${izq}" y1="${y(meta).toFixed(1)}" x2="${W - der}" y2="${y(meta).toFixed(1)}" class="grafico-meta"/>` +
        (textoMeta ? `<text x="${W - der}" y="${(y(meta) - 6).toFixed(1)}" class="grafico-meta-texto" text-anchor="end">${esc(textoMeta)}</text>` : '');

  return `<svg class="grafico-horas" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(aria)}">
    ${rejilla.join('')}
    ${lineaMeta}
    ${barras.join('')}
  </svg>`;
}

/**
 * Etiquetas del eje X sin solaparse: en vez de rotular cada barra, rotula solo
 * una de cada n. Si hay pocas, las dibuja todas.
 */
function etiquetarCadaN(total, maxEtiquetas = 8) {
  if (total <= maxEtiquetas) return () => true;
  const cada = Math.ceil(total / maxEtiquetas);
  return (item, i) => i % cada === 0 || i === total - 1;
}

/**
 * Gráfico de barras en SVG: horas por semana (Y) frente al tiempo (X), con una
 * linea discontinua en la meta. La semana actual va resaltada y, en modo total,
 * las que llegan a la meta en verde. En modo 'asignatura' las barras van
 * apiladas por colores, para ver cuanto le has dedicado a cada una por semana.
 * Se genera como texto para inyectarlo sin dependencias.
 */
function graficoHorasSvg(semanas, meta, { modo = 'total' } = {}) {
  const lunesActual = lunesDe(hoyClave());
  const etiquetar = etiquetarCadaN(semanas.length);
  const apilado = modo === 'asignatura' || modo === 'parte';
  const clave = modo === 'parte' ? 'porParte' : 'porAsignatura';
  const nombreDe = modo === 'parte' ? nombreParteHoras : nombreHoras;
  const colorDe = modo === 'parte' ? colorParteHoras : colorHoras;
  const comparar = modo === 'parte' ? compararHorasParte : compararHorasAsignatura;
  return svgBarrasBase({
    series: semanas,
    valorDe: (s) => s.horas,
    meta,
    textoMeta: meta === null ? null : `meta ${formatearHoras(meta)}`,
    aria: 'Horas dedicadas por semana',
    esActual: (s) => s.lunes === lunesActual,
    etiquetaDe: (s) => `${s.lunes.slice(8, 10)}/${s.lunes.slice(5, 7)}`,
    etiquetaCada: etiquetar,
    pintarBarra: (s, x, anchoBarra, aAlto, { valor, actual, baseY, alto }) => {
      if (apilado && valor > 0) {
        const piezas = Object.entries(s[clave] || {})
          .filter(([, h]) => h > 0)
          .sort(comparar);
        // Si los trozos no caben, se encogen: la pila nunca se sale del area.
        const altoPiezas = piezas.reduce((acc, [, h]) => acc + aAlto(h), 0);
        const escala = altoPiezas > alto ? alto / altoPiezas : 1;
        let base = baseY;
        return piezas
          .map(([id, h]) => {
            const hh = Math.max(1, aAlto(h) * escala);
            base -= hh;
            return `<rect x="${x.toFixed(1)}" y="${base.toFixed(1)}" width="${anchoBarra.toFixed(1)}" height="${hh.toFixed(1)}" class="grafico-trozo${actual ? ' actual' : ''}" fill="${esc(colorDe(id))}"><title>${esc(nombreDe(id))}: ${formatearHoras(h)}</title></rect>`;
          })
          .join('');
      }
      const altoBarra = valor > 0 ? Math.max(2, aAlto(valor)) : 0;
      const yy = baseY - altoBarra;
      const cumple = meta > 0 && valor >= meta;
      const clases = `grafico-barra${cumple ? ' cumple' : ''}${actual ? ' actual' : ''}`;
      const etiqueta = `${s.lunes.slice(8, 10)}/${s.lunes.slice(5, 7)}`;
      return `<rect x="${x.toFixed(1)}" y="${yy.toFixed(1)}" width="${anchoBarra.toFixed(1)}" height="${altoBarra.toFixed(1)}" rx="3" class="${clases}"><title>Semana del ${etiqueta}: ${formatearHoras(valor)}</title></rect>`;
    },
  });
}

/**
 * Grafico de barras apiladas: verde para las clases a las que has ido y azul
 * para el estudio en casa (tareas completadas con duracion), por dia o semana.
 * El gimnasio no entra aqui: es tiempo dedicado, pero ni clase ni casa.
 */
function graficoClasesSvg(series, { unidad = 'dia' } = {}) {
  const hoy = hoyClave();
  const lunesActual = lunesDe(hoy);
  const etiquetar = etiquetarCadaN(series.length);
  const totalDe = (s) => (Number(s.horas) || 0) + (Number(s.casa) || 0);
  const svg = svgBarrasBase({
    series,
    valorDe: totalDe,
    techo: Math.max(2, Math.ceil((Math.max(1, ...series.map(totalDe)) * 1.1) / 2) * 2),
    pasoTecho: 2,
    aria: 'Horas de clase y de estudio en casa',
    W: 680,
    H: 240,
    izq: 40,
    proporcionBarra: unidad === 'dia' ? 0.7 : 0.5,
    esActual: (s) => (unidad === 'dia' ? s.clave === hoy : s.clave === lunesActual),
    etiquetaDe: (s) => `${s.clave.slice(8, 10)}/${s.clave.slice(5, 7)}`,
    etiquetaCada: etiquetar,
    pintarBarra: (s, x, anchoBarra, aAlto, { actual, baseY }) => {
      const etiqueta = `${s.clave.slice(8, 10)}/${s.clave.slice(5, 7)}`;
      const cuando = unidad === 'dia' ? 'Dia' : 'Semana del';
      const trozos = [
        { horas: Number(s.horas) || 0, clase: 'verde', nombre: 'Clase' },
        { horas: Number(s.casa) || 0, clase: 'casa', nombre: 'Estudio en casa' },
      ];
      let base = baseY;
      return trozos
        .filter((t) => t.horas > 0)
        .map((t) => {
          const alto = Math.max(2, aAlto(t.horas));
          base -= alto;
          return `<rect x="${x.toFixed(1)}" y="${base.toFixed(1)}" width="${anchoBarra.toFixed(1)}" height="${alto.toFixed(1)}" rx="3" class="grafico-barra ${t.clase}${actual ? ' actual' : ''}"><title>${cuando} ${etiqueta}: ${t.nombre} ${formatearHoras(t.horas)}</title></rect>`;
        })
        .join('');
    },
  });

  const suma = (clave) => Math.round(series.reduce((s, x) => s + (Number(x[clave]) || 0), 0) * 10) / 10;
  const clase = suma('horas');
  const casa = suma('casa');
  return `${svg}
  <div class="leyenda-horas">
    <span class="leyenda-item"><i class="punto" style="background:var(--bien)"></i>Clase</span>
    <span class="leyenda-item"><i class="punto" style="background:var(--acento)"></i>Estudio en casa</span>
  </div>
  <p class="pista grafico-clases-total">${formatearHoras(clase)} de clase y ${formatearHoras(casa)} de estudio en casa en lo que se ve.</p>`;
}


/**
 * Bloques del ritmo de tareas: para cada una de las ultimas semanas, una barra
 * de creadas (gris) y otra de completadas (acento) que comparten escala. La
 * escala se recorta al percentil alto para que una semana con un pico (una
 * importacion masiva, por ejemplo) no deje el resto invisible: las que superan
 * el tope se dibujan llenas y siempre enseñan su numero.
 */
function ritmoTareasHtml(ritmo, { alto = 14 } = {}) {
  const valores = ritmo.map((s) => Math.max(s.creadas, s.completadas)).filter((v) => v > 0).sort((a, b) => a - b);
  const percentil = valores.length ? valores[Math.min(valores.length - 1, Math.floor(valores.length * 0.9))] : 1;
  const maximo = Math.max(1, percentil);
  const filas = ritmo
    .map((s) => {
      const etiqueta = `${s.lunes.slice(8, 10)}/${s.lunes.slice(5, 7)}`;
      const anchoCreadas = Math.min(100, Math.round((s.creadas / maximo) * 100));
      const anchoCompletadas = Math.min(100, Math.round((s.completadas / maximo) * 100));
      return `<div class="ritmo-fila">
        <span class="ritmo-semana">${etiqueta}</span>
        <div class="ritmo-barras">
          <div class="ritmo-barra"><div class="ritmo-relleno gris" style="width:${anchoCreadas}%"></div><span class="ritmo-num">${s.creadas}</span></div>
          <div class="ritmo-barra"><div class="ritmo-relleno acento" style="width:${anchoCompletadas}%"></div><span class="ritmo-num">${s.completadas}</span></div>
        </div>
      </div>`;
    })
    .join('');
  return `<div class="ritmo-tareas" style="--ritmo-alto:${alto}px">${filas}</div>`;
}

/**
 * Cuadricula tipo GitHub: una columna por semana y una fila por dia (lunes a
 * domingo). La intensidad crece con las horas de ese dia. La ultima celda es hoy.
 */
function calendarioConstanciaHtml(constancia) {
  const color = (d) => {
    if (!d.activo) return 'var(--borde-suave)';
    const h = d.horas;
    if (h >= 8) return 'var(--bien)';
    if (h >= 5) return 'rgba(74,222,128,.75)';
    if (h >= 2) return 'rgba(74,222,128,.5)';
    return 'rgba(74,222,128,.28)';
  };
  const celdas = constancia.dias
    .map(
      (d) =>
        `<span class="constancia-celda" style="background:${color(d)}" title="${fmtFechaCorta(Date.parse(`${d.clave}T12:00:00Z`))}${d.activo ? `: ${formatearHoras(d.horas)}` : ': sin actividad'}"></span>`,
    )
    .join('');
  const meses = constancia.dias.length >= 7 * 4;
  const escala = [
    { color: 'rgba(74,222,128,.28)', texto: '<2 h' },
    { color: 'rgba(74,222,128,.5)', texto: '2-5 h' },
    { color: 'rgba(74,222,128,.75)', texto: '5-8 h' },
    { color: 'var(--bien)', texto: '8 h o más' },
  ];
  const leyenda = `<div class="constancia-leyenda">${escala
    .map((e) => `<span><i style="background:${e.color}"></i>${e.texto}</span>`)
    .join('')}<span><i style="background:var(--borde-suave)"></i>sin actividad</span></div>`;
  return `<div class="constancia-rejilla${meses ? '' : ' compacta'}">${celdas}</div>${leyenda}`;
}

/**
 * Bloque de carga de la semana actual: dos barras. La primera es la semana
 * completa (168 h) con el sueno, las comidas y el bus delante, para ver de
 * verdad donde se va el tiempo. La segunda son las 93 h disponibles (sin sueno,
 * comida ni bus) y como se reparten entre lo ocupado y lo libre. Avisa en
 * ambar/rojo si la semana aprieta.
 */
function bloqueCargaSemanalHtml(carga) {
  const color = carga.alerta === 'alta' ? 'var(--mal)' : carga.alerta === 'media' ? 'var(--aviso)' : 'var(--bien)';
  const aviso =
    carga.alerta === 'alta'
      ? 'La semana va muy cargada: casi no te queda hueco libre.'
      : carga.alerta === 'media'
        ? 'Semana apretada: reserva algo de descanso.'
        : 'Tienes margen de sobra esta semana.';
  const pct = (valor, total) => (total > 0 ? Math.max(0, Math.min(100, (valor / total) * 100)) : 0);

  // Barra 1: la semana entera, con el tiempo que no entra en la base delante.
  const semanaHoras = Number(carga.semanaHoras) || 168;
  const resto = Math.max(0, semanaHoras - carga.ocupadas);
  const noDisponible = Math.min(carga.noDisponible || 0, resto);
  const semana = [
    { clave: 'fuera', horas: noDisponible, color: 'var(--borde)', texto: 'fuera de la base' },
    { clave: 'ocupadas', horas: carga.ocupadas, color: 'var(--acento)', texto: 'ocupadas' },
    { clave: 'libres', horas: Math.max(0, resto - noDisponible), color: 'var(--bien)', texto: 'libres' },
  ];
  const barraSemana = semana
    .filter((s) => s.horas > 0)
    .map((s) => `<i class="carga-seg ${s.clave}" style="width:${pct(s.horas, semanaHoras).toFixed(2)}%;background:${s.color}" title="${s.texto}: ${formatearHoras(s.horas)}"></i>`)
    .join('');

  // Barra 2: solo las horas disponibles.
  const disponibles = [
    { clave: 'ocupadas', horas: carga.ocupadas, color: 'var(--acento)', texto: 'ocupadas' },
    { clave: 'libres', horas: carga.libre, color: 'var(--bien)', texto: 'libres' },
  ];
  const barraDisponible = disponibles
    .filter((s) => s.horas > 0)
    .map((s) => `<i class="carga-seg ${s.clave}" style="width:${pct(s.horas, carga.base).toFixed(2)}%;background:${s.color}" title="${s.texto}: ${formatearHoras(s.horas)}"></i>`)
    .join('');

  const exceso = carga.exceso > 0
    ? `<p class="pista carga-exceso">Te pasas de las ${formatearHoras(carga.base)} disponibles por ${formatearHoras(carga.exceso)}. Eso ya no cabe: algo se tiene que mover.</p>`
    : '';

  return `<div class="carga-semana">
    <div class="carga-cabecera">
      <strong>${formatearHoras(carga.ocupadas)}</strong>
      <span>ocupadas de ${formatearHoras(carga.base)} disponibles</span>
      <span class="carga-pill" style="color:${color};border-color:${color}">${carga.porcentaje}%</span>
    </div>
    <div class="carga-barras">
      <div class="carga-barra">
        <div class="carga-barra-cab"><span>La semana entera</span><span>${formatearHoras(semanaHoras)}</span></div>
        <div class="carga-segmentos">${barraSemana}</div>
      </div>
      <div class="carga-barra">
        <div class="carga-barra-cab"><span>Tu tiempo disponible (base fija de ${formatearHoras(carga.base)})</span><span>${formatearHoras(carga.base)}</span></div>
        <div class="carga-segmentos">${barraDisponible}</div>
      </div>
    </div>
    <div class="carga-desglose">
      <span><i class="punto" style="background:var(--acento)"></i>${formatearHoras(carga.claseHoras)} en clase</span>
      ${carga.gimnasioHoras > 0 ? `<span><i class="punto" style="background:#e879f9"></i>${formatearHoras(carga.gimnasioHoras)} de gimnasio</span>` : ''}
      <span><i class="punto" style="background:var(--aviso)"></i>${formatearHoras(carga.planificadoHoras)} de estudio pendiente</span>
      <span><i class="punto" style="background:var(--bien)"></i>${formatearHoras(carga.hechasHoras)} ya estudiado</span>
      <span><i class="punto" style="background:var(--borde)"></i>${formatearHoras(carga.libre)} libres</span>
    </div>
    ${exceso}
    <p class="pista">${aviso}</p>
  </div>`;
}

/** Semilla estable por semana: la frase cambia al cambiar de semana, no en cada pintado. */
function semillaSemana() {
  return Math.floor(Date.parse(`${hoyClave()}T00:00:00Z`) / 86400000 / 7);
}

/** Modal con el gráfico semana a semana y la meta semanal editable. */
function abrirModalHoras() {
  const atras = Math.max(0, Number(estado.semanasAtras) || 0);
  const meta = metaHorasSemana();
  const todas = horasPorSemana(estado.datos, { semanas: 12, atras });
  const semanas = atras ? todas : semanasParaGrafico(todas, { semanas: 12, minimo: 6 });
  const actual = semanas.length ? semanas[semanas.length - 1].horas : 0;
  const esActual = atras === 0;
  const frase = fraseHoras(actual, meta, semillaSemana());
  const ritmo = ritmoSemanal(actual, meta);
  const racha = rachaSemanas(todas, meta);
  const ratio = meta > 0 ? Math.min(1, actual / meta) : 0;
  const modo = horasModo;
  const clasesSerie = clasesUnidad === 'dia'
    ? horasClasePorDia(estado.datos, { dias: 28 })
    : clasesPorSemana(estado.datos, { semanas: 12, atras });
  const casaSerie = clasesUnidad === 'dia'
    ? estudioCasaPorDia(estado.datos, { dias: 28 })
    : estudioCasaPorSemana(estado.datos, { semanas: 12, atras });
  const claseYCasa = serieClaseYCasa(clasesSerie, casaSerie);
  const ultima = semanas.length ? semanas[semanas.length - 1].lunes : null;
  const etiquetaSemana = esActual
    ? `de ${formatearHoras(meta)} esta semana`
    : `en la semana del ${ultima ? `${ultima.slice(8, 10)}/${ultima.slice(5, 7)}` : '—'} · meta ${formatearHoras(meta)}`;
  const ritmoTexto = esActual
    ? ritmo.cumplida
      ? `Meta superada: te sobran ${formatearHoras(ritmo.sobra)} esta semana.`
      : `Te faltan ${formatearHoras(ritmo.falta)} en ${ritmo.diasRestantes} ${ritmo.diasRestantes === 1 ? 'día' : 'días'} → ${formatearHoras(ritmo.porDia)} al día.`
    : `${formatearHoras(actual)} de estudio en esa semana.`;
  abrirModal({
    titulo: 'Tu ritmo de horas',
    campos: `
      <div class="horas-modal">
        <div class="horas-cabecera">
          <div class="horas-cifra"><strong>${formatearHoras(actual)}</strong><span>${etiquetaSemana}</span></div>
          <div class="barra"><div class="barra-relleno" style="width:${Math.round(ratio * 100)}%"></div></div>
          <p class="horas-ritmo">${esc(ritmoTexto)}${esActual && racha > 1 ? ` · ${racha} semanas seguidas` : ''}</p>
          ${esActual ? `<p class="horas-frase">${esc(frase)}</p>` : ''}
        </div>
        ${navegacionSemanasHtml(semanas)}
        <div class="horas-meta-linea">
          <div class="campo horas-meta-campo">
            <label for="meta-horas">Meta semanal (horas)</label>
            <input id="meta-horas" type="number" name="metaHorasSemana" min="1" max="120" step="1" value="${meta}">
          </div>
          <div class="horas-presets">
            ${[40, 50, 60].map((v) => `<button type="button" class="chip" data-meta-preset="${v}">${v} h</button>`).join('')}
          </div>
        </div>
        <div class="horas-modo">
          <span class="selector-etiqueta">Ver:</span>
          <button type="button" class="chip${modo === 'total' ? ' activo' : ''}" data-horas-modo="total">Total</button>
          <button type="button" class="chip${modo === 'asignatura' ? ' activo' : ''}" data-horas-modo="asignatura">Por asignatura</button>
        </div>
        ${graficoHorasSvg(semanas, meta, { modo })}
        ${modo === 'asignatura' ? `<div class="leyenda-horas">${leyendaHoras(semanas)}</div>` : ''}
        <p class="pista">Cada barra es una semana: las horas que de verdad has dedicado (clases a las que fuiste + estudio en casa + gimnasio ya hecho). La línea marca tu meta.</p>

        <div class="horas-clases">
          <div class="horas-modo">
            <span class="selector-etiqueta">Clase y estudio en casa:</span>
            <button type="button" class="chip${clasesUnidad === 'dia' ? ' activo' : ''}" data-clases-unidad="dia">Por día</button>
            <button type="button" class="chip${clasesUnidad === 'semana' ? ' activo' : ''}" data-clases-unidad="semana">Por semana</button>
          </div>
          ${graficoClasesSvg(claseYCasa, { unidad: clasesUnidad })}
        </div>
        <div class="hitos-horas">${chipsHitosHoras(actual, meta)}</div>
      </div>
    `,
    alEnviar: async (datos) => {
      const valor = Number(datos.metaHorasSemana);
      if (!(valor > 0)) throw new Error('La meta tiene que ser un número de horas mayor que 0');
      await mutar('/api/config', 'PUT', { metaHorasSemana: valor }, 'Meta semanal actualizada');
    },
  });
  $$('#modal-form [data-horas-modo]').forEach((b) => {
    b.onclick = () => {
      horasModo = b.dataset.horasModo;
      abrirModalHoras();
    };
  });
  $$('#modal-form [data-clases-unidad]').forEach((b) => {
    b.onclick = () => {
      clasesUnidad = b.dataset.clasesUnidad;
      abrirModalHoras();
    };
  });
  $$('#modal-form [data-meta-preset]').forEach((b) => {
    b.onclick = () => {
      const input = $('#meta-horas');
      if (input) input.value = b.dataset.metaPreset;
    };
  });
  $$('#modal-form [data-semanas-paso]').forEach((b) => {
    b.onclick = () => {
      moverSemanas(b.dataset.semanasPaso);
      if (estado.vista === 'progreso') pintarProgreso();
      abrirModalHoras();
    };
  });
}

/** Historial de enfoque: mapa de la semana y reparto del tiempo por materia. */
function bloqueEnfoqueHtml() {
  const todas = leerSesionesEnfoque();
  const resumen = resumenEnfoqueSemanal(todas);
  const historico = todas.reduce((s, x) => s + (Number(x.minutos) || 0), 0);
  const maxAsig = resumen.porAsignatura.length ? resumen.porAsignatura[0].minutos : 0;
  const filas = resumen.porAsignatura
    .map((f) => {
      const a = f.asignaturaId ? porIdAsignatura(f.asignaturaId) : null;
      const nombre = a ? a.nombre : 'Sin asignatura';
      const color = a ? a.color : '#8892b0';
      const pct = maxAsig ? Math.max(2, Math.round((f.minutos / maxAsig) * 100)) : 0;
      return `<div class="fila-enfoque">
        <span class="enfoque-materia"><i class="punto" style="background:${esc(color)}"></i>${esc(nombre)}</span>
        <div class="barra"><div class="barra-relleno" style="width:${pct}%;background:linear-gradient(90deg,${esc(color)},#a78bfa)"></div></div>
        <strong>${formatearHoras(f.minutos / 60)}</strong>
      </div>`;
    })
    .join('');

  return `
    <div class="seccion">
      <h2>Enfoque <small>sesiones completadas en este dispositivo</small></h2>
      <div class="rejilla cuatro" style="margin-bottom:12px">
        <div class="tarjeta estadistica"><div class="cifra" style="color:var(--acento)">${formatearHoras(resumen.total / 60)}</div><div class="etiqueta">Esta semana</div></div>
        <div class="tarjeta estadistica"><div class="cifra">${resumen.sesiones}</div><div class="etiqueta">Sesiones esta semana</div></div>
        <div class="tarjeta estadistica"><div class="cifra" style="color:var(--bien)">${formatearHoras(historico / 60)}</div><div class="etiqueta">Histórico (${todas.length})</div></div>
      </div>
      <div class="tarjeta" style="padding:14px 19px">
        <div class="mapa-enfoque" aria-label="Minutos de enfoque de la semana">
          ${resumen.dias
            .map(
              (d) => `<div class="dia-enfoque nivel-${d.nivel}" title="${esc(fmtClaveCorta(d.fecha))}: ${d.minutos} min">
                <span>${d.letra}</span><strong>${d.minutos || '·'}</strong>
              </div>`,
            )
            .join('')}
        </div>
        <p class="pista">Cada columna es un día de esta semana; cuanto más intensa, más minutos de concentración. Se guarda solo en este dispositivo.</p>
        <h3 style="margin-top:16px">Tiempo por asignatura <small>esta semana</small></h3>
        ${
          filas
            ? `<div class="reparto-enfoque">${filas}</div>`
            : '<div class="vacio"><span>◷</span>Aún no hay sesiones de enfoque esta semana. Abre el temporizador y concentra 25 minutos.</div>'
        }
      </div>
    </div>`;
}

function pintarProgreso() {
  const { progreso, tareas } = estado.datos;
  const porTipo = new Map();
  for (const t of tareas) {
    if (!porTipo.has(t.tipo)) porTipo.set(t.tipo, { total: 0, hechas: 0 });
    const f = porTipo.get(t.tipo);
    f.total++;
    if (t.hecha) f.hechas++;
  }
  const activas = asignaturas().filter((a) => a.activa);
  const enCurso = progreso.asignaturas.filter((p) => activas.some((a) => a.id === p.asignaturaId));
  const conNotas = notasEnCurso();
  const asi = estado.datos.asistencia || { total: 0, asistidas: 0, perdidas: 0, recuperadas: 0, sinMarcar: 0, porcentaje: 0 };
  const hs = resumenHoras(estado.datos);
  const visibles = idsHorasVisibles(activas, estado.datos.config.horasAsignaturas);
  const filas = filasHorasPorAsignatura(hs, visibles);
  const meta = metaHorasSemana();
  const atras = Math.max(0, Number(estado.semanasAtras) || 0);
  const semanas = horasPorSemana(estado.datos, { semanas: 12 });
  const horasSemana = semanas.length ? semanas[semanas.length - 1].horas : 0;
  const lunesActual = semanas.length ? semanas[semanas.length - 1].lunes : lunesDe(hoyClave());
  const fraseSemana = fraseHoras(horasSemana, meta, semillaSemana());
  const pctSemana = meta > 0 ? Math.min(100, Math.round((horasSemana / meta) * 100)) : 0;
  const ritmo = ritmoSemanal(horasSemana, meta);
  const delta = deltaSemanal(semanas);
  const racha = rachaSemanas(semanas, meta);
  const sinDuracion = tareasSinDuracion(estado.datos);
  const ritmoTexto = ritmo.cumplida
    ? `Meta superada, te sobran ${formatearHoras(ritmo.sobra)}.`
    : `Te faltan ${formatearHoras(ritmo.falta)} en ${ritmo.diasRestantes} ${ritmo.diasRestantes === 1 ? 'día' : 'días'} → ${formatearHoras(ritmo.porDia)} al día.`;
  const flecha = delta > 0 ? ' ↑' : delta < 0 ? ' ↓' : '';

  // Analisis: horas por asignatura y semana, ritmo de tareas, constancia y carga.
  const asignaturaCompleta = horasPorAsignaturaSemana(estado.datos, { semanas: 12, visibles, atras });
  const asignaturaSemana = atras
    ? asignaturaCompleta
    : semanasParaGrafico(asignaturaCompleta, { semanas: 12, minimo: 6 });
  const hayHorasAsignatura = asignaturaSemana.some((s) => s.total > 0);
  const totalesAsignatura = totalesHorasPorAsignatura(hs, visibles);
  const activasConPartes = activas.filter((a) => partesDeAsignatura(a.id).length);
  const parteAsignatura = elegirParteHoras(estado.parteHorasAsignatura, activasConPartes);
  const horasPartes = parteAsignatura ? partesConHoras(estado.datos, parteAsignatura) : [];
  const partesCompletas = parteAsignatura
    ? horasPorParteSemana(estado.datos, { asignaturaId: parteAsignatura, semanas: 12, atras })
    : [];
  const partesSemana = atras
    ? partesCompletas
    : semanasParaGrafico(partesCompletas, { semanas: 12, minimo: 6 });
  const hayHorasParte = partesSemana.some((s) => s.total > 0);
  const ritmoCompleto = ritmoTareas(estado.datos, { semanas: 12, atras });
  const ritmoT = sinImportacionMasiva(ritmoCompleto);
  const importada = ritmoCompleto.find((s) => !ritmoT.includes(s));
  const tendencia = tendenciaTareas(ritmoT);
  const hayRitmo = ritmoT.some((s) => s.creadas > 0 || s.completadas > 0);
  const constancia = constanciaEstudio(estado.datos, { dias: 98 });
  const carga = cargaSemanal(estado.datos);
  const cuatri = progreso.cuatrimestre || { ...progreso.global, nombre: 'Este cuatri' };

  $('#vista-progreso').innerHTML = `
    <div class="panel-progreso" data-panel-progreso="resumen">
    <div class="rejilla cuatro" style="margin-bottom:22px">
      <div class="tarjeta estadistica" title="Avance de las tareas de este cuatrimestre y del curso entero">
        <div class="cifra">${cuatri.porcentaje}%</div>
        <div class="etiqueta">${esc(cuatri.nombre)}</div>
        <div class="etiqueta" style="margin-top:2px">Total: ${progreso.global.porcentaje}%</div>
      </div>
      <div class="tarjeta estadistica"><div class="cifra" style="color:var(--bien)">${progreso.global.hechas}</div><div class="etiqueta">Tareas completadas</div></div>
      <div class="tarjeta estadistica"><div class="cifra" style="color:var(--aviso)">${progreso.global.total - progreso.global.hechas}</div><div class="etiqueta">Pendientes</div></div>
      <div class="tarjeta estadistica" title="Solo las clases en verde: a las que has ido. Las recuperadas no suman a este porcentaje">
        <div class="cifra" style="color:${asi.perdidas ? 'var(--mal)' : 'var(--bien)'}">${asi.porcentaje}%</div>
        <div class="etiqueta">Asistencia</div>
      </div>
    </div>

    <div class="seccion">
      <h2>Ritmo de tareas <small>las que creas frente a las que cierras</small></h2>
      ${navegacionSemanasHtml(ritmoT.length ? ritmoT : ritmoCompleto)}
      <div class="tarjeta" style="padding:14px 19px">
        <div class="rejilla tres" style="margin-bottom:12px">
          <div class="tarjeta estadistica"><div class="cifra" style="color:var(--bien)">${tendencia.totalCompletadas}</div><div class="etiqueta">Completadas (${ritmoT.length} sem.)</div></div>
          <div class="tarjeta estadistica"><div class="cifra" style="color:${tendencia.delta > 0 ? 'var(--bien)' : tendencia.delta < 0 ? 'var(--mal)' : 'var(--texto-3)'}">${tendencia.delta > 0 ? '+' : ''}${tendencia.delta}</div><div class="etiqueta">Frente a la anterior</div></div>
          <div class="tarjeta estadistica"><div class="cifra">${tendencia.mejor}</div><div class="etiqueta">Tu mejor semana</div></div>
        </div>
        ${hayRitmo ? `${ritmoTareasHtml(ritmoT)}` : '<div class="vacio"><span>∑</span>Todavía no hay tareas creadas o completadas que analizar.</div>'}
        ${importada ? `<p class="pista">La semana del ${esc(importada.lunes.slice(8, 10))}/${esc(importada.lunes.slice(5, 7))} (${importada.creadas} tareas de golpe al importar) no entra en la gráfica: distorsionaba la escala.</p>` : ''}
        <p class="pista">La barra gris son las tareas que has creado esa semana y la de color, las que has completado. Si la gris es siempre más larga que la de color, la lista de pendientes te está creciendo.</p>
      </div>
    </div>

    <div class="seccion">
      <h2>Por asignatura</h2>
      <div class="tarjeta" style="padding:8px 19px">
        ${
          enCurso.length
            ? `<table class="tabla"><thead><tr><th>Asignatura</th><th>Progreso</th><th class="num-col">Hechas</th><th class="num-col">Total</th><th class="num-col">Nota</th><th></th></tr></thead><tbody>
          ${enCurso
            .map((p) => {
              const a = porIdAsignatura(p.asignaturaId);
              return `<tr>
                <td><span class="chip" style="border:0;background:none;padding:0"><i class="punto" style="background:${esc(a ? a.color : '#8892b0')}"></i>${esc(a ? a.nombre : p.nombre)}</span></td>
                <td class="celda-barra"><div class="fila-progreso"><div class="barra"><div class="barra-relleno" style="width:${p.porcentaje}%;background:linear-gradient(90deg,${esc(a ? a.color : '#7c9cff')},#a78bfa)"></div></div><span class="cifra">${p.porcentaje}%</span></div></td>
              <td class="num-col">${p.hechas}</td>
              <td class="num-col">${p.total}</td>
              <td>${(() => { const n = notasDe(p.asignaturaId); return n && n.media !== null ? `<strong class="cifra-nota ${n.aprobado ? 'aprobada' : 'suspensa'}">${esc(formateaNota(n.media))}</strong>` : ''; })()}</td>
              <td><button class="btn btn-mini" data-ir-asignaturas="${esc(p.asignaturaId)}">Abrir</button></td>
            </tr>`;
            })
            .join('')}
        </tbody></table>`
            : '<div class="vacio"><span>▤</span>Sin tareas asignadas a ninguna asignatura</div>'
        }
      </div>
    </div>

    <div class="seccion">
      <h2>Por tipo de tarea</h2>
      <div class="rejilla tres">
        ${[...porTipo.entries()]
          .sort((a, b) => b[1].total - a[1].total)
          .map(([tipo, f]) => {
            const t = tipoDef(tipo);
            const pct = f.total === 0 ? 0 : Math.round((f.hechas / f.total) * 100);
            return `<div class="tarjeta">
              <h3>${t.icono} ${esc(t.nombre)}<small>${f.hechas}/${f.total}</small></h3>
              <div class="fila-progreso"><div class="barra"><div class="barra-relleno" style="width:${pct}%"></div></div><span class="cifra">${pct}%</span></div>
            </div>`;
          })
          .join('') || '<div class="vacio"><span>∑</span>Sin tareas</div>'}
      </div>
    </div>
    </div>

    <div class="panel-progreso" data-panel-progreso="horas">
    <div class="seccion" style="margin-bottom:22px">
      <h2 class="horas-titulo">Horas <small>las que has dedicado de verdad</small>
        <button type="button" class="btn btn-mini horas-abrir" data-horas-abrir title="Ver el gráfico de horas por semana">▤ Ver gráfico</button>
      </h2>
      <div class="rejilla tres">
        <div class="tarjeta estadistica" title="Clases a las que has ido, estudio en casa y gimnasio ya hecho"><div class="cifra" style="color:var(--acento)">${formatearHoras(hs.total)}</div><div class="etiqueta">En total</div></div>
        <div class="tarjeta estadistica" title="Horas de las clases a las que has ido"><div class="cifra">${formatearHoras(hs.horasClase)}</div><div class="etiqueta">En clase</div></div>
        <div class="tarjeta estadistica" title="Duración de las tareas que has completado"><div class="cifra">${formatearHoras(hs.horasTarea)}</div><div class="etiqueta">Estudiado en casa</div></div>
        <div class="tarjeta estadistica" title="Horas de gimnasio ya hechas"><div class="cifra" style="color:#e879f9">${formatearHoras(hs.horasGimnasio)}</div><div class="etiqueta">Gimnasio</div></div>
      </div>

      <div class="tarjeta horas-semana" data-horas-abrir title="Pincha para ver el gráfico semana a semana">
        <div class="horas-semana-cab">
          <strong>Esta semana</strong>
          <span>${formatearHoras(horasSemana)} de ${formatearHoras(meta)}${flecha}${racha > 1 ? ` · ${racha} semanas seguidas` : ''}</span>
        </div>
        <div class="barra"><div class="barra-relleno" style="width:${pctSemana}%"></div></div>
        <p class="horas-ritmo">${esc(ritmoTexto)}</p>
        <p class="horas-frase">${esc(fraseSemana)}</p>
        <div class="hitos-horas">${chipsHitosHoras(horasSemana, meta)}</div>
        ${sinDuracion.length ? `<p class="pista horas-sin-duracion">${sinDuracion.length} tarea${sinDuracion.length === 1 ? '' : 's'} completada${sinDuracion.length === 1 ? '' : 's'} sin duración no cuenta${sinDuracion.length === 1 ? '' : 'n'} como horas. <button type="button" class="btn btn-mini" data-horas-duracion>Poner duración</button></p>` : ''}
      </div>

      <div class="tarjeta" style="padding:8px 19px;margin-top:18px">
        <h3>Por asignatura <small>clase + estudio en casa</small></h3>
        <div class="selector-horas">
          <span class="selector-etiqueta">Asignaturas:</span>
          ${activas
            .map((a) => {
              const encendida = visibles.has(a.id);
              return `<button class="chip${encendida ? ' activo' : ''}" data-horas-asig="${esc(a.id)}" title="${esc(encendida ? 'Quitar del reparto' : 'Añadir al reparto')}: ${esc(a.nombre)}"><i class="punto" style="background:${esc(a.color)}"></i>${esc(a.corto)}</button>`;
            })
            .join('')}
        </div>
        ${
          filas.filas.length
            ? `<table class="tabla"><thead><tr><th>Asignatura</th><th>Reparto</th><th class="num-col">En clase</th><th class="num-col">En casa</th><th class="num-col">Total</th></tr></thead><tbody>
          ${filas.filas
            .map((f) => {
              const a = f.asignaturaId ? porIdAsignatura(f.asignaturaId) : null;
              const nombre = a ? a.nombre : 'Sin asignatura';
              const color = a ? a.color : '#8892b0';
              const porcentaje = filas.maximo > 0 ? Math.round((f.total / filas.maximo) * 100) : 0;
              return `<tr>
                <td><span class="chip" style="border:0;background:none;padding:0"><i class="punto" style="background:${esc(color)}"></i>${esc(nombre)}</span></td>
                <td class="celda-barra"><div class="fila-progreso"><div class="barra"><div class="barra-relleno" style="width:${porcentaje}%;background:linear-gradient(90deg,${esc(color)},#a78bfa)"></div></div><span class="cifra">${formatearHoras(f.total)}</span></div></td>
                <td class="num-col">${formatearHoras(f.horasClase)}</td>
                <td class="num-col">${formatearHoras(f.horasTarea)}</td>
                <td class="num-col"><strong>${formatearHoras(f.total)}</strong></td>
              </tr>`;
            })
            .join('')}
        </tbody></table>
        <p class="pista">Solo cuenta lo que ya has hecho: las clases a las que has marcado la asistencia y las tareas que tienes completadas. El gimnasio ya pasado suma al total, pero no se reparte por asignatura. Lo que está planificado para adelante todavía no suma.</p>`
            : hs.horasGimnasio > 0
              ? '<div class="vacio"><span>◷</span>El gimnasio ya pasado suma al total, pero no se reparte por asignatura.</div>'
              : '<div class="vacio"><span>◷</span>Todavía no hay horas que contar. Marca la asistencia de las clases a las que vayas y completa tareas.</div>'
        }
      </div>
    </div>

    <div class="seccion">
      <h2>Reparto por asignatura <small>a quién le dedicas el tiempo, semana a semana</small></h2>
      ${navegacionSemanasHtml(asignaturaSemana)}
      <div class="tarjeta" style="padding:14px 19px">
        ${
          hayHorasAsignatura
            ? `${graficoHorasSvg(asignaturaSemana, meta, { modo: 'asignatura' })}
        <div class="leyenda-horas">${leyendaHoras(asignaturaSemana)}</div>
        <p class="pista">Cada barra es una semana y cada color, una asignatura. Mucho bulto de un color significa que le estás metiendo horas a esa; si un color apenas aparece, la estás dejando de lado.</p>`
            : '<div class="vacio"><span>∑</span>Aún no hay horas repartidas por asignatura. Marca asistencia y completa tareas para verlo.</div>'
        }
      </div>
    </div>

    <div class="seccion">
      <h2>Horas por asignatura <small>total acumulado, de mayor a menor</small></h2>
      <div class="tarjeta" style="padding:14px 19px">
        ${graficoHorasBarrasHtml(totalesAsignatura, { vertical: true })}
        <p class="pista">El gimnasio suma al total general, pero no se reparte por asignatura. Solo cuenta lo que ya has hecho.</p>
      </div>
    </div>

    <div class="seccion">
      <h2>Horas por parte <small>de la asignatura elegida</small></h2>
      ${
        activasConPartes.length
          ? `<div class="selector-horas">
          <span class="selector-etiqueta">Asignatura:</span>
          ${activasConPartes
            .map((a) => `<button class="chip${a.id === parteAsignatura ? ' activo' : ''}" data-parte-asig="${esc(a.id)}" title="Ver las horas por parte de ${esc(a.nombre)}"><i class="punto" style="background:${esc(a.color)}"></i>${esc(a.corto)}</button>`)
            .join('')}
        </div>
        <div class="tarjeta" style="padding:14px 19px">
          ${graficoHorasBarrasHtml(horasPartes)}
          <p class="pista">Solo tareas completadas con duración. Las clases no tienen parte asignada y no entran en este desglose.</p>
        </div>
        <div class="tarjeta" style="padding:14px 19px;margin-top:18px">
          <h3>Evolución semanal por parte <small>las mismas horas, semana a semana</small></h3>
          ${navegacionSemanasHtml(partesSemana)}
          ${
            hayHorasParte
              ? `${graficoHorasSvg(partesSemana, null, { modo: 'parte' })}
          <div class="leyenda-horas">${leyendaHoras(partesSemana, {
            clave: 'porParte',
            nombreDe: nombreParteHoras,
            colorDe: colorParteHoras,
            comparar: compararHorasParte,
            claveSin: 'sin-parte',
          })}</div>`
              : '<div class="vacio"><span>∑</span>Completa tareas con duración y asígnalas a una parte para ver su evolución.</div>'
          }
        </div>`
          : '<div class="vacio"><span>∑</span>Aún no hay partes de asignatura. Crea temas y partes desde Asignaturas para ver este desglose.</div>'
      }
    </div>

    <div class="seccion">
      <h2>Constancia <small>${constancia.totalDiasActivos} días con actividad · ${formatearHoras(constancia.totalHoras)}</small></h2>
      <div class="tarjeta" style="padding:14px 19px">
        <div class="rejilla tres" style="margin-bottom:12px">
          <div class="tarjeta estadistica"><div class="cifra" style="color:var(--bien)">${constancia.rachaActual}</div><div class="etiqueta">Racha actual (días)</div></div>
          <div class="tarjeta estadistica"><div class="cifra" style="color:var(--acento)">${constancia.mejorRacha}</div><div class="etiqueta">Mejor racha (días)</div></div>
          <div class="tarjeta estadistica"><div class="cifra">${constancia.dias.length ? Math.round((constancia.totalDiasActivos / constancia.dias.length) * 100) : 0}%</div><div class="etiqueta">Días activos (14 sem.)</div></div>
        </div>
        ${calendarioConstanciaHtml(constancia)}
        <p class="pista">Cada cuadradito es un día de las últimas 14 semanas (lunes arriba, domingo abajo). Cuanto más verde, más horas. Se apaga cuando no estudias: los huecos se ven de un vistazo.</p>
      </div>
    </div>

    ${bloqueEnfoqueHtml()}
    </div>

    <div class="panel-progreso" data-panel-progreso="carga">
    <div class="seccion">
      <h2>Carga de esta semana <small>clase + estudio sobre tu tiempo disponible</small></h2>
      <div class="tarjeta" style="padding:14px 19px">
        ${bloqueCargaSemanalHtml(carga)}
      </div>
    </div>
    </div>

    <div class="panel-progreso" data-panel-progreso="asistencia">
    <div class="seccion">
      <h2>Asistencia <small>${asi.asistidas} asistidas · ${asi.perdidas} no asistidas · ${asi.recuperadas} recuperadas</small></h2>
      <div class="rejilla cuatro">
        <div class="tarjeta estadistica"><div class="cifra" style="color:var(--bien)">${asi.asistidas}</div><div class="etiqueta">Asistidas</div></div>
        <div class="tarjeta estadistica"><div class="cifra" style="color:var(--mal)">${asi.perdidas}</div><div class="etiqueta">No asistidas</div></div>
        <div class="tarjeta estadistica"><div class="cifra" style="color:var(--aviso)">${asi.recuperadas}</div><div class="etiqueta">Recuperadas</div></div>
        <div class="tarjeta estadistica" title="Solo las clases en verde: a las que has ido. Las recuperadas no suman a este porcentaje"><div class="cifra" style="color:${asi.perdidas ? 'var(--mal)' : 'var(--bien)'}">${asi.porcentaje}%</div><div class="etiqueta">Asistencia</div></div>
      </div>
    </div>
    </div>

    <div class="panel-progreso" data-panel-progreso="notas">
    <div class="seccion">
      <h2>Notas <small>nota final ponderada de cada asignatura</small></h2>
      <div class="tarjeta" style="padding:8px 19px">
        ${
          conNotas.length
            ? `<table class="tabla"><thead><tr><th>Asignatura</th><th class="num-col">Nota final</th><th>Situación</th><th></th></tr></thead><tbody>
          ${conNotas
            .map((n) => {
              const clase = n.aprobado === null ? 'sin-nota' : n.aprobado ? 'aprobada' : 'suspensa';
              return `<tr class="fila-notas ${clase}">
                <td><span class="chip" style="border:0;background:none;padding:0"><i class="punto" style="background:${esc(n.color)}"></i>${esc(n.nombre)}</span></td>
                <td class="num-col"><strong class="cifra-nota ${clase}">${n.media === null ? '—' : esc(formateaNota(n.media))}</strong></td>
                <td><span class="etiqueta-verdicto ${clase}">${n.aprobado === null ? 'Sin nota' : n.aprobado ? 'Aprobada' : 'Suspensa'}</span></td>
                <td><button class="btn btn-mini" data-ir-asignaturas="${esc(n.asignaturaId)}">${n.media === null ? 'Poner notas' : 'Ver en Asignaturas'}</button></td>
              </tr>`;
            })
            .join('')}
        </tbody></table>
        <p class="pista">La media la calcula el servidor con los pesos de cada parte. Para poner o editar notas, entra en la asignatura desde <strong>Asignaturas</strong>.</p>`
            : '<div class="vacio"><span>∑</span>No hay asignaturas activas.</div>'
        }
      </div>
    </div>
    </div>`;

  $$('#vista-progreso [data-ir-asignaturas]').forEach((b) => {
    b.onclick = () => {
      const id = b.dataset.irAsignaturas;
      estado.vista = 'tareas';
      estado.filtros = { texto: '', asignatura: id, tipo: '', estado: 'todas', periodo: 'todo' };
      pintar();
      abrirTareasAsignatura(id);
    };
  });

  // La tarjeta de la semana y el botón del gráfico abren el modal de horas.
  $$('#vista-progreso [data-horas-abrir]').forEach((b) => {
    b.onclick = abrirModalHoras;
  });

  $$('#vista-progreso [data-semanas-paso]').forEach((b) => {
    b.onclick = () => {
      moverSemanas(b.dataset.semanasPaso);
      pintarProgreso();
    };
  });

  // Ponerle duración a la primera tarea completada que se quedo sin ella.
  $$('#vista-progreso [data-horas-duracion]').forEach((b) => {
    b.onclick = () => {
      const primera = tareasSinDuracion(estado.datos)[0];
      if (primera) abrirModalTarea(primera);
    };
  });

  // Celebracion: si al mirar Horas se acaba de cruzar un hito, avisa una vez por
  // salto. La referencia vive en la sesion, asi que no salta en cada repintado.
  if (horasVistas && horasVistas.lunes === lunesActual) {
    const cruzados = hitosCruzados(horasVistas.horas, horasSemana, meta);
    if (cruzados.length) {
      const hito = cruzados[cruzados.length - 1];
      aviso(`¡${hito.etiqueta}! Llevas ${formatearHoras(horasSemana)} esta semana`, 'bien');
    }
  }
  horasVistas = { lunes: lunesActual, horas: horasSemana };

  // Selector de asignaturas del reparto de horas. Se guarda la eleccion entera
  // en la config: si se apaga la ultima, se guarda una lista vacia ("ninguna").
  $$('#vista-progreso [data-horas-asig]').forEach((b) => {
    b.onclick = async () => {
      const id = b.dataset.horasAsig;
      const actual = estado.datos.config.horasAsignaturas;
      const base = Array.isArray(actual) ? actual : activas.map((a) => a.id);
      const siguiente = base.includes(id) ? base.filter((x) => x !== id) : [...base, id];
      try {
        await mutar('/api/config', 'PUT', { horasAsignaturas: siguiente });
      } catch {
        /* mutar ya avisa */
      }
    };
  });

  // La asignatura del desglose por parte solo cambia la vista, no se guarda.
  $$('#vista-progreso [data-parte-asig]').forEach((b) => {
    b.onclick = () => {
      elegirParteHoras(b.dataset.parteAsig);
      pintarProgreso();
    };
  });
}

/** Notas de las asignaturas activas, con las que aun sin nota al final. */
function notasEnCurso() {
  const notas = estado.datos?.notas || [];
  const ids = new Set(asignaturasActivas().map((a) => a.id));
  const lista = notas.filter((n) => ids.has(n.asignaturaId));
  // Las asignaturas sin fila en /api/estado (por ejemplo, una recién creada)
  // tampoco se pueden quedar fuera de la lista de notas.
  for (const a of asignaturasActivas()) {
    if (!lista.some((n) => n.asignaturaId === a.id)) {
      lista.push({
        asignaturaId: a.id,
        nombre: a.nombre,
        corto: a.corto,
        color: a.color,
        media: null,
        aprobado: null,
        motivo: 'Todavía no hay notas',
        exigirTodas: true,
        criterios: [],
      });
    }
  }
  return lista;
}

/**
 * Editor de notas de una asignatura: los criterios de evaluación con su peso, y
 * las notas de cada uno. La media la calcula el servidor con esos pesos, así que
 * lo que se ve aquí es exactamente lo que sale en Progreso.
 */
/**
 * Nota que hace falta en una parte para llegar a un objetivo, manteniendo el
 * resto de notas. Si la parte ya tiene notas, `minimo` es la media que tendria
 * que sacar en esa parte; si no tiene, es la nota del examen que falta.
 */
function notaNecesaria(ficha, criterioId, objetivo = 5) {
  const criterios = (ficha && ficha.criterios) || [];
  const parte = criterios.find((c) => c.id === criterioId);
  const meta = Math.max(0, Math.min(10, Number(objetivo) || 0));
  if (!parte) return { ok: false, motivo: 'Elige una parte de la asignatura' };
  const peso = Math.max(0, Number(parte.peso) || 0);
  if (!peso) return { ok: false, motivo: 'Esa parte no tiene peso: no cambia la media' };

  const otros = criterios.filter((c) => c.id !== criterioId && (c.notas || []).length > 0);
  const pesoOtros = otros.reduce((s, c) => s + (Number(c.peso) || 0), 0);
  const sumaOtros = otros.reduce((s, c) => s + (Number(c.media) || 0) * (Number(c.peso) || 0), 0);
  const pesosTotales = pesoOtros + peso;
  const suspensos = otros.filter((c) => Number(c.media) < 5);
  const exigirTodas = ficha ? ficha.exigirTodas !== false : true;

  if (exigirTodas && suspensos.length) {
    return {
      ok: false,
      imposible: true,
      motivo: `Antes tienes que subir ${suspensos.map((c) => `«${c.nombre}»`).join(', ')}: está${suspensos.length === 1 ? '' : 'n'} por debajo de 5.`,
      meta,
      parte,
    };
  }

  const necesariaMedia = (meta * pesosTotales - sumaOtros) / peso;
  const minimo = Math.max(0, Math.ceil(Math.max(necesariaMedia, exigirTodas ? 5 : 0) * 100 - 1e-9) / 100);
  const mediaPosible = (sumaOtros + 10 * peso) / pesosTotales;
  return {
    ok: true,
    meta,
    parte,
    peso,
    pesoOtros,
    pesoTotal: pesosTotales,
    mediaSinParte: pesoOtros ? Math.round((sumaOtros / pesoOtros) * 100) / 100 : null,
    minimo,
    alcanzable: minimo <= 10,
    mediaPosible: Math.round(mediaPosible * 100) / 100,
    exigirTodas,
  };
}

function abrirModalNotas(asignaturaId, { alGuardar = null } = {}) {
  const ficha = notasDe(asignaturaId) || { criterios: [], exigirTodas: true, media: null, aprobado: null };
  const a = porIdAsignatura(asignaturaId);
  const criterioVacio = () => ({ id: `nuevo-${idAleatorioJs()}`, nombre: '', peso: 100, notas: [] });
  let criterios = ficha.criterios.length ? ficha.criterios.map((c) => ({ ...c, notas: (c.notas || []).map((n) => ({ ...n })) })) : [criterioVacio()];
  const primeraPendiente = ficha.criterios.find((c) => !(c.notas || []).length);
  const opcionesSimulador = ficha.criterios
    .map((c) => `<option value="${esc(c.id)}" ${primeraPendiente && c.id === primeraPendiente.id ? 'selected' : ''}>${esc(c.nombre)}${(c.notas || []).length ? '' : ' (pendiente)'}</option>`)
    .join('');
  const metasSimulador = [5, 6, 7, 8, 9, 10].map((n) => `<option value="${n}" ${n === 5 ? 'selected' : ''}>${n}</option>`).join('');

  /**
   * Vuelca lo tecleado en los inputs dentro del array. Sin esto, al pulsar
   * "+ Añadir nota" se repintaria todo y se perderia lo que acabas de escribir:
   * el repintado no lee el DOM, sale del array.
   */
  const leer = () => {
    const cajas = $$('#n-criterios [data-criterio]');
    if (!cajas.length) return;
    criterios = cajas.map((caja, i) => {
      const antes = criterios[i] || {};
      return {
        id: antes.id || criterioVacio().id,
        nombre: caja.querySelector('[data-c-nombre]').value,
        peso: caja.querySelector('[data-c-peso]').value,
        notas: Array.from(caja.querySelectorAll('.fila-nota')).map((fila) => {
          const j = Number(fila.querySelector('[data-n-borrar]').dataset.n);
          const notaAntes = (antes.notas || [])[j] || {};
          return {
            id: notaAntes.id || `nuevo-${idAleatorioJs()}`,
            nombre: fila.querySelector('[data-n-nombre]').value,
            valor: fila.querySelector('[data-n-valor]').value,
          };
        }),
      };
    });
  };

  const pintarCriterios = () => {
    const caja = $('#n-criterios');
    if (!caja) return;
    caja.innerHTML = criterios
      .map(
        (c, i) => `
      <div class="caja-criterio" data-criterio="${i}">
        <div class="campo-fila">
          <div class="campo">
            <label>Parte</label>
            <input type="text" data-c-nombre value="${esc(c.nombre)}" placeholder="Teoría, Prácticas, Examen…">
          </div>
          <div class="campo campo-corto">
            <label>Peso %</label>
            <input type="number" data-c-peso min="0" max="100" step="1" value="${esc(String(c.peso))}">
          </div>
          <button type="button" class="btn btn-peligro btn-mini" data-c-borrar title="Quitar esta parte">✗</button>
        </div>
        <div class="notas-criterio">
          ${(c.notas || [])
            .map(
              (n, j) => `<div class="fila-nota">
                <input type="text" data-n-nombre value="${esc(n.nombre)}" placeholder="Examen, entrega…">
                <input type="number" data-n-valor min="0" max="10" step="0.01" value="${esc(String(n.valor))}" title="Nota de 0 a 10">
                <button type="button" class="btn btn-mini" data-n-borrar data-n="${j}" title="Quitar esta nota">✗</button>
              </div>`,
            )
            .join('')}
          <button type="button" class="btn btn-mini" data-n-nueva>+ Añadir nota</button>
        </div>
      </div>`,
      )
      .join('');

    $$('#n-criterios [data-c-borrar]').forEach((b) => {
      b.onclick = () => {
        leer();
        criterios.splice(Number(b.closest('[data-criterio]').dataset.criterio), 1);
        if (!criterios.length) criterios.push(criterioVacio());
        pintarCriterios();
      };
    });
    $$('#n-criterios [data-n-nueva]').forEach((b) => {
      b.onclick = () => {
        leer();
        const i = Number(b.closest('[data-criterio]').dataset.criterio);
        criterios[i].notas.push({ id: `nuevo-${idAleatorioJs()}`, nombre: '', valor: 5 });
        pintarCriterios();
      };
    });
    // El indice de la nota va en la propia fila: si se calculara contando
    // inputs, al borrar una del medio las siguientes se moverian de sitio.
    $$('#n-criterios [data-n-borrar]').forEach((b) => {
      b.onclick = () => {
        leer();
        const i = Number(b.closest('[data-criterio]').dataset.criterio);
        criterios[i].notas.splice(Number(b.dataset.n), 1);
        pintarCriterios();
      };
    });
  };

  abrirModal({
    titulo: `Notas de ${a ? a.nombre : asignaturaId}`,
    textoBorrar: 'Borrar las notas',
    campos: `
      <div id="n-criterios"></div>
      <button type="button" class="btn btn-mini" id="n-nuevo-criterio">+ Añadir parte</button>
      ${
        ficha.criterios.length
          ? `<div class="simulador-nota" id="n-simulador">
        <h3>¿Qué nota necesito? <small>con las notas guardadas</small></h3>
        <div class="campo-fila">
          <div class="campo">
            <label for="n-sim-parte">Parte</label>
            <select id="n-sim-parte">${opcionesSimulador}</select>
          </div>
          <div class="campo campo-corto">
            <label for="n-sim-meta">Quiero llegar a</label>
            <select id="n-sim-meta">${metasSimulador}</select>
          </div>
        </div>
        <p class="resultado-simulador" id="n-sim-resultado"></p>
      </div>`
          : ''
      }
      <label class="check-linea" style="margin-top:14px">
        <input type="checkbox" name="exigirTodas" id="n-exigir" ${ficha.exigirTodas !== false ? 'checked' : ''}>
        Exigir aprobar <strong>todas</strong> las partes
      </label>
      <p class="pista">Con esto marcado, la app no te da por aprobado aunque la media pase de 5 si tienes alguna parte por debajo. Te dirá cuál.</p>
    `,
    alEnviar: async (datos) => {
      leer();
      const cuerpo = {
        exigirTodas: Boolean(datos.exigirTodas),
        criterios: criterios
          .map((c) => ({
            id: c.id,
            nombre: String(c.nombre || '').trim(),
            peso: Number(c.peso) || 0,
            notas: (c.notas || [])
              .map((n) => ({ id: n.id, nombre: String(n.nombre || '').trim() || 'Nota', valor: n.valor }))
              .filter((n) => n.valor !== '' && n.valor !== null && !Number.isNaN(Number(n.valor))),
          }))
          .filter((c) => c.nombre),
      };
      if (!cuerpo.criterios.length) throw new Error('Ponle un nombre a la parte, o borra las notas');
      const r = await api(`/api/notas/${encodeURIComponent(asignaturaId)}`, { method: 'PUT', cuerpo });
      await cargar(true);
      aviso(
        r.media === null ? 'Notas guardadas' : `Media ${formateaNota(r.media)} · ${r.aprobado ? 'aprobada' : 'suspensa'}`,
        r.aprobado === false ? 'alerta' : 'bien',
      );
      if (alGuardar) setTimeout(alGuardar, 0);
    },
    alBorrar: ficha.criterios.length
      ? async () => {
          if (!confirm(`¿Borrar todas las notas de ${a ? a.nombre : 'esta asignatura'}?`)) return false;
          await api(`/api/notas/${encodeURIComponent(asignaturaId)}`, { method: 'DELETE' });
          await cargar(true);
          aviso('Notas borradas', 'bien');
          if (alGuardar) setTimeout(alGuardar, 0);
          return true;
        }
      : null,
  });

  pintarCriterios();

  const actualizarSimulador = () => {
    const parte = $('#n-sim-parte');
    const meta = $('#n-sim-meta');
    const salida = $('#n-sim-resultado');
    if (!parte || !meta || !salida) return;
    const r = notaNecesaria(ficha, parte.value, Number(meta.value));
    if (!r.ok) {
      salida.textContent = r.motivo;
      salida.className = 'resultado-simulador mal';
      return;
    }
    if (!r.alcanzable) {
      salida.innerHTML = `No llega ni con un <strong>10</strong>: te quedarías en <strong>${esc(formateaNota(r.mediaPosible))}</strong>.`;
      salida.className = 'resultado-simulador mal';
      return;
    }
    const donde = r.parte.notas.length ? `de media en «${esc(r.parte.nombre)}»` : `en «${esc(r.parte.nombre)}»`;
    if (r.minimo <= 0) {
      salida.innerHTML = `Con lo que llevas ya llegas al <strong>${r.meta}</strong>.`;
    } else {
      salida.innerHTML = `Necesitas un <strong>${esc(formateaNota(r.minimo))}</strong> ${donde} para llegar al <strong>${r.meta}</strong>.`;
    }
    salida.className = 'resultado-simulador bien';
  };

  const selParte = $('#n-sim-parte');
  const selMeta = $('#n-sim-meta');
  if (selParte && selMeta) {
    selParte.onchange = actualizarSimulador;
    selMeta.onchange = actualizarSimulador;
    actualizarSimulador();
  }

  $('#n-nuevo-criterio').onclick = () => {
    leer();
    criterios.push(criterioVacio());
    pintarCriterios();
  };
}

/** Pinta el tema en <html> y devuelve el valor aplicado ('claro' u 'oscuro'). */
function aplicarTema(tema) {
  const valor = tema === 'oscuro' ? 'oscuro' : 'claro';
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.tema = valor;
  }
  return valor;
}

/** Tema guardado en este dispositivo; si no hay nada (o no hay almacenamiento), claro. */
function temaActual() {
  try {
    return localStorage.getItem('uni-tema') || 'claro';
  } catch {
    return 'claro';
  }
}

function aplicarTemaInicial() {
  aplicarTema(temaActual());
}

function pintarAjustes() {
  const c = estado.datos.config;
  const fuentes = estado.datos.fuentes || {};
  const tema = temaActual();

  $('#vista-ajustes').innerHTML = `
    ${
      asignaturas().length === 0
        ? `<div class="seccion">
      <h2>Primeros pasos</h2>
      <div class="caja-info">
        <strong>Tu calendario está vacío.</strong> Empieza creando tus asignaturas; después puedes pegar una URL de horario iCal si quieres importar las clases automáticamente. Todo se guarda en este equipo.
        <div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:12px">
          <button class="btn btn-primario" id="primeros-pasos-asig">+ Crear mi primera asignatura</button>
        </div>
      </div>
    </div>`
        : ''
    }

    <div class="seccion">
      <h2>Apariencia</h2>
      <div class="tarjeta">
        <div class="campo">
          <label>Tema</label>
          <div style="display:flex;gap:9px;flex-wrap:wrap">
            <button class="btn ${tema === 'claro' ? 'btn-primario' : ''}" data-tema-cambiar="claro">Claro (glassmorfismo)</button>
            <button class="btn ${tema === 'oscuro' ? 'btn-primario' : ''}" data-tema-cambiar="oscuro">Oscuro (neumórfico)</button>
          </div>
          <p class="pista">Se guarda en este dispositivo y se aplica al instante.</p>
        </div>
        <div class="campo">
          <label for="nombre-calendario">Nombre de tu calendario</label>
          <input type="text" id="nombre-calendario" maxlength="60" value="${esc(c.institucion || '')}" placeholder="Tu calendario">
          <p class="pista">Aparece debajo del 🎓 en la barra lateral. Se guarda y se sincroniza si usas la nube.</p>
          <button class="btn btn-primario" id="guardar-nombre">Guardar nombre</button>
        </div>
      </div>
    </div>

    <div class="seccion">
      <h2>Atajos de teclado</h2>
      <div class="tarjeta">
        <div class="atajos">
          <div><span class="atajo-teclas"><kbd>Ctrl</kbd> + <kbd>K</kbd></span><span>Abrir el buscador rápido</span></div>
          <div><span class="atajo-teclas"><kbd>/</kbd></span><span>Lo mismo, con una sola tecla</span></div>
          <div><span class="atajo-teclas"><kbd>N</kbd></span><span>Apuntar una tarea nueva</span></div>
          <div><span class="atajo-teclas"><kbd>T</kbd></span><span>Volver a Hoy</span></div>
        </div>
        <p class="pista">No se activan mientras escribes en un campo de texto.</p>
      </div>
    </div>

    <div class="seccion">
      <h2>Fuentes de datos</h2>
      <div class="caja-info" style="margin-bottom:15px">
        ${
          fuentes.ual?.sinConfigurar
            ? `<strong>Horario del centro (opcional)</strong> — sin configurar. Si tu universidad publica un iCal público, pégalo más abajo; si no, puedes crear las clases a mano. Estado: <span style="color:var(--bien)">sin configurar</span>.`
            : `<strong>Horario del centro</strong> — público, sin contraseña (por ejemplo <code>https://mi-universidad.es/horario.ics</code>). Se filtran las ${asignaturas().length} asignaturas que has marcado. Estado:
        ${fuentes.ual?.ok ? `<span style="color:var(--bien)">correcto (${fuentes.ual.usados} eventos)</span>` : `<span style="color:var(--aviso)">${esc(fuentes.ual?.error || 'sin datos')}</span>`}.`
        }
      </div>

      <div class="tarjeta">
        <h3>Horario de tu universidad <small>${c.ualUrl ? 'conectado' : 'sin configurar'}</small></h3>
        <div class="campo">
          <label for="url-universidad">URL pública del iCal (solo lectura)</label>
          <input type="text" id="url-universidad" value="${esc(c.ualUrl || '')}" placeholder="https://mi-universidad.es/horario.ics">
          <p class="pista">Pega el enlace iCal público que publica tu centro. Las clases se filtran por tus asignaturas activas. Si no tienes, créalas a mano.</p>
        </div>
        <button class="btn btn-primario" id="guardar-url-universidad">Guardar y recargar</button>
      </div>

      <div class="tarjeta">
        <h3>Google Calendar <small>${c.googleIcalUrlConfigurada ? 'conectado' : 'sin configurar'}</small></h3>
        <div class="campo">
          <label for="ical">URL secreta de iCal (solo lectura)</label>
          <input type="text" id="ical" value="${esc(c.googleIcalUrl)}" placeholder="https://calendar.google.com/calendar/ical/…/basic.ics">
          <p class="pista">
            En Google Calendar: <strong>Configuración → Integrar calendarios → URL secreta en iCal</strong>.
            Copia la dirección y pégala aquí. No hace falta crear nada en Google Cloud ni darle permisos.
            Si la dejas vacía se desconecta.
            ${c.googleIcalUrlConfigurada ? 'Ahora mismo está guardada; el campo de arriba solo la muestra tapada.' : ''}
          </p>
        </div>
        <button class="btn btn-primario" id="guardar-ical">Guardar y recargar</button>
      </div>
    </div>

    <div class="seccion">
      <h2>Asignaturas <small>${asignaturasActivas().length} de ${asignaturas().length} activas</small></h2>
      <div class="rejilla tres">
        ${asignaturas()
          .map(
            (a) => `<div class="tarjeta-asig" data-asig-abrir="${esc(a.id)}" role="button" tabindex="0" title="Pincha para modificarla o borrarla">
          <span class="punto" style="background:${esc(a.color)}"></span>
          <span class="nombre">${esc(a.nombre)}<small>Semestre ${esc(a.semestre || '1')}</small></span>
          <span class="sem">${a.tipo === 'externa' ? 'externa' : a.activa ? 'semanana' : 'oculta'}</span>
          ${
            a.enlace
              ? `<a class="enlace-asig" href="${esc(a.enlace)}" target="_blank" rel="noopener noreferrer" title="Abrir en una pestaña nueva">🔗 ${esc(a.enlace.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a>`
              : ''
          }
          <span class="palanca"><input type="checkbox" data-asig="${esc(a.id)}" ${a.activa ? 'checked' : ''}><i></i></span>
        </div>`,
          )
          .join('')}
      </div>
      <div class="plan-acciones" style="margin-top:12px">
        <button class="btn btn-primario btn-mini" id="nueva-asignatura">+ Añadir asignatura</button>
        <span class="pista">Pincha cualquiera para cambiar su nombre, su color o borrarla.</span>
      </div>
    </div>

    <div class="seccion">
      <h2>Comportamiento</h2>
      <div class="rejilla dos">
        <div class="tarjeta">
          <div class="campo">
            <label for="modo">Abrir en ventana de aplicación o en el navegador</label>
            <select id="modo">
              <option value="app" ${c.modoVentana === 'app' ? 'selected' : ''}>Ventana de aplicación (sin barra del navegador)</option>
              <option value="navegador" ${c.modoVentana === 'navegador' ? 'selected' : ''}>Pestaña normal del navegador</option>
            </select>
          </div>
          <div class="campo">
            <label for="refresco">Actualizar el horario cada X minutos</label>
            <input type="text" id="refresco" value="${esc(c.refrescoMinutos)}" inputmode="numeric">
            <p class="pista">Mínimo 5. Con 30 va bien: tu universidad publica los cambios con pocas horas de margen.</p>
          </div>
          <button class="btn btn-primario" id="guardar-comportamiento">Guardar</button>
        </div>

        <div class="tarjeta">
          <h3>Al encender el ordenador</h3>
          <div class="caja-info">
            Para que se abra sola, ejecuta <code>instalar-inicio.ps1</code> una vez desde PowerShell.
            Crea una tarea programada que arranca este servidor al iniciar sesión y abre la ventana.
            Para quitarlo: <code>powershell -ExecutionPolicy Bypass -File desinstalar-inicio.ps1</code>.
          </div>
          <h3 style="margin-top:20px">Mantenimiento</h3>
          <div style="display:flex;gap:9px;flex-wrap:wrap">
            <button class="btn" id="exportar">Exportar copia (JSON)</button>
            <button class="btn" id="importar">Importar copia</button>
            <input type="file" id="fichero-importar" accept="application/json,.json" hidden>
          </div>
        </div>
      </div>
    </div>

    <div class="seccion">
      <h2>Tareas generadas automáticamente</h2>
      <div class="tarjeta">
        <p style="margin-top:0;color:var(--texto-2);font-size:13.5px;line-height:1.65">
          El paquete inicial (13 objetivos, preparar clase, repasos y asistencia de la semana) sale del
          horario real, no de datos inventados. Todas esas tareas llevan la marca
          <span class="chip" style="padding:1px 8px">auto</span> y se pueden regenerar o borrar de golpe
          sin tocar las que hayas creado tú.
        </p>
        <div style="display:flex;gap:9px;flex-wrap:wrap">
          <button class="btn btn-primario" id="sembrar2">Regenerar desde el horario</button>
          <button class="btn btn-peligro" id="limpiar-plantillas">Borrar solo las automáticas</button>
        </div>
      </div>
    </div>

    <div class="seccion">
      <h2>Eventos escondidos <small id="n-ignorados">0</small></h2>
      <div class="tarjeta">
        <p class="pista" style="margin-top:0">
          Pincha cualquier clase del calendario y puedes esconderla: <strong>para siempre</strong> o <strong>solo esta semana</strong>.
          No se borra nada de Google ni de tu universidad, simplemente deja de salir aquí.
        </p>
        <div id="lista-ignorados"></div>
      </div>
    </div>

    <div class="seccion">
      <h2>Lo que esta app no puede hacer</h2>
      <div class="caja-info aviso-caja">
        <strong>No entra en tu aula virtual (Moodle).</strong> No hay token de Web Services ni enlace iCal
        del curso, así que no ve tareas, notas ni foros. Si consigues el enlace iCal de un curso en Moodle
        (Calendario → Exportar → iCalendar) se puede añadir como fuente más.
        <br><br>
        <strong>Los exámenes y entregas no están.</strong> El feed de tu universidad solo trae clases: no contiene
        ningún evento de examen ni de entrega del curso 26-27. Añádelos tú como tareas de tipo
        "Examen" o "Entrega" en cuanto tengas las fechas, o dime cuáles son y los creo.
      </div>
    </div>

    <div class="seccion">
      <h2>Acerca de</h2>
      <div class="caja-info">UniCalendario v${VERSION_APP} · local por defecto · sincronización opcional con Supabase.</div>
    </div>`;

  $('#guardar-ical').onclick = async () => {
    const valor = $('#ical').value.trim();
    if (valor && !/^https?:\/\//i.test(valor)) {
      aviso('Esa no parece una URL. Debe empezar por https://', 'error');
      return;
    }
    try {
      await mutar('/api/config', 'PUT', { googleIcalUrl: valor });
      if (!modoNubeActivo()) await api('/api/refrescar', { method: 'POST' });
      await cargar(true);
      aviso('Google Calendar actualizado', 'bien');
    } catch {
      /* mutar ya avisa */
    }
  };

  $('#guardar-url-universidad').onclick = async () => {
    const valor = $('#url-universidad').value.trim();
    if (valor && !/^https?:\/\//i.test(valor)) {
      aviso('Esa no parece una URL. Debe empezar por https://', 'error');
      return;
    }
    try {
      await mutar('/api/config', 'PUT', { ualUrl: valor });
      if (!modoNubeActivo()) await api('/api/refrescar', { method: 'POST' });
      await cargar(true);
      aviso('Horario de tu universidad actualizado', 'bien');
    } catch {
      /* mutar ya avisa */
    }
  };

  $('#guardar-nombre').onclick = async () => {
    const valor = $('#nombre-calendario').value.trim();
    await mutar('/api/config', 'PUT', { institucion: valor }, 'Nombre guardado');
    pintarCabecera();
  };

  $$('[data-asig]').forEach((c) => {
    c.onchange = async () => {
      const cuerpo = { asignaturas: asignaturas().map((a) => ({ id: a.id, activa: c.dataset.asig === a.id ? c.checked : a.activa })) };
      await mutar('/api/config', 'PUT', cuerpo);
    };
    // La tarjeta es pinchable, pero la palanca solo enciende y apaga: si no, al
    // cambiar el interruptor se abriria el modal de edicion encima.
    c.onclick = (ev) => ev.stopPropagation();
  });

  enlazarAsignaturas();

  $$('[data-tema-cambiar]').forEach((b) => {
    b.onclick = () => {
      const valor = aplicarTema(b.dataset.temaCambiar);
      try {
        localStorage.setItem('uni-tema', valor);
      } catch {
        /* sin almacenamiento: el cambio dura lo que la pestaña */
      }
      pintarAjustes();
    };
  });

  $('#nueva-asignatura').onclick = () => abrirModalAsignatura(null);
  if ($('#primeros-pasos-asig')) $('#primeros-pasos-asig').onclick = () => abrirModalAsignatura(null);

  $('#guardar-comportamiento').onclick = async () => {
    const minutos = Number($('#refresco').value);
    if (!Number.isFinite(minutos) || minutos < 5) {
      aviso('El intervalo debe ser un número de 5 minutos o más', 'error');
      return;
    }
    await mutar('/api/config', 'PUT', { modoVentana: $('#modo').value, refrescoMinutos: Math.round(minutos) }, 'Ajustes guardados');
  };

  $('#exportar').onclick = () => {
    window.location.href = '/api/exportar';
  };
  $('#importar').onclick = () => $('#fichero-importar').click();
  $('#fichero-importar').onchange = async (ev) => {
    const fichero = ev.target.files?.[0];
    if (!fichero) return;
    if (!confirm(`Esto sustituye TODO lo que tengas ahora por el contenido de ${fichero.name}. ¿Seguro?`)) {
      ev.target.value = '';
      return;
    }
    try {
      const texto = await fichero.text();
      const r = await mutar('/api/importar', 'POST', JSON.parse(texto));
      aviso(`Importadas ${r.tareas} tareas y ${r.objetivos} objetivos`, 'bien');
    } catch {
      /* ya avisa */
    }
    ev.target.value = '';
  };

  pintarIgnorados();

  $('#sembrar2').onclick = () => sembrar(true);
  $('#limpiar-plantillas').onclick = async () => {
    if (!confirm('¿Borrar todas las tareas marcadas como automáticas? Las tuyas se quedan.')) return;
    try {
      const r = await mutar('/api/tareas-plantillas/limpiar', 'POST', {});
      aviso(`Borradas ${r.borradas} tareas automáticas`, 'bien');
    } catch {
      /* ya avisa */
    }
  };
}

/**
 * Lista de eventos escondidos, con la opción de devolverlos. Se guardan por
 * uid, así que hay que poder volver a poner su nombre aunque el feed ya no los
 * traiga: se busca en lo que hay en caché y, si no está, se enseña el uid.
 */
function pintarIgnorados() {
  const caja = $('#lista-ignorados');
  if (!caja) return;
  const ig = estado.datos.ignorados || { permanentes: [], semanas: {} };
  const eventos = estado.datos.eventos || [];
  const nombreDe = (uid) => {
    const ev = eventos.find((e) => e.uid === uid);
    return ev ? `${ev.etiqueta || ev.titulo} · ${new Date(ev.inicio).toLocaleDateString('es-ES', { timeZone: ZONA, day: '2-digit', month: '2-digit' })}` : uid;
  };

  const filas = [];
  for (const uid of ig.permanentes || []) {
    filas.push(`<div class="fila-ignorado"><span>${esc(nombreDe(uid))}</span><span class="chip">para siempre</span><button class="btn btn-mini" data-restaurar="${esc(uid)}">Devolver</button></div>`);
  }
  for (const [semana, uids] of Object.entries(ig.semanas || {})) {
    for (const uid of uids) {
      filas.push(`<div class="fila-ignorado"><span>${esc(nombreDe(uid))}</span><span class="chip">semana del ${esc(semana)}</span><button class="btn btn-mini" data-restaurar="${esc(uid)}" data-semana="${esc(semana)}">Devolver</button></div>`);
    }
  }
  caja.innerHTML = filas.length ? filas.join('') : '<div class="vacio"><span>◎</span>No hay nada escondido</div>';

  // El contador se cuenta aqui y no desde el servidor: si las dos listas estan
  // vacias no hay nada que esconder, diga lo que diga el total recibido.
  const rotulo = $('#n-ignorados');
  if (rotulo) rotulo.textContent = String(filas.length);

  $$('[data-restaurar]').forEach((b) => {
    b.onclick = async () => {
      const url = `/api/eventos/${encodeURIComponent(b.dataset.restaurar)}/ignorar${b.dataset.semana ? `?semana=${encodeURIComponent(b.dataset.semana)}` : ''}`;
      try {
        await mutar(url, 'DELETE', undefined, 'Evento devuelto');
      } catch {
        /* mutar ya avisa */
      }
    };
  });
}

async function sembrar(reemplazar = false) {
  const botones = ['#sembrar', '#sembrar2'].map((s) => $(s)).filter(Boolean);
  botones.forEach((b) => {
    b.disabled = true;
    b.textContent = 'Descargando horario…';
  });
  try {
    await api('/api/refrescar', { method: 'POST' });
    await cargar(true);
    const cuerpo = reemplazar ? { reemplazar: true } : {};
    const r = await api('/api/semilla', { method: 'POST', cuerpo });
    aviso(r.creadas ? `Creadas ${r.creadas} tareas desde tu horario` : 'No ha cambiado nada: ya estaban', 'bien');
  } catch (error) {
    aviso(error.message, 'error');
  } finally {
    await cargar(true);
  }
}

/* ------------------------------------------------------------------- modal */

function cerrarModal() {
  $('#modal-fondo').hidden = true;
  estado.modal = null;
}

/**
 * Dialogo de confirmacion que devuelve una promesa. Se usa para lo que no tiene
 * vuelta atras (borrar una asignatura), donde hace falta decir las consecuencias
 * en vez de soltar un confirm() a pelo.
 */
function confirmar({ titulo, texto, boton = 'Sí, para siempre', peligro = true }) {
  return new Promise((resolve) => {
    const fondo = $('#confirm-fondo');
    $('#confirm-titulo').textContent = titulo;
    $('#confirm-texto').innerHTML = texto;
    const si = $('#confirm-si');
    si.textContent = boton;
    si.classList.toggle('btn-primario', !peligro);
    si.classList.toggle('btn-peligro', peligro);
    fondo.hidden = false;

    const terminar = (valor) => {
      fondo.hidden = true;
      si.onclick = null;
      no.onclick = null;
      fondo.onclick = null;
      document.removeEventListener('keydown', alPulsar);
      resolve(valor);
    };
    const no = $('#confirm-no');
    si.onclick = () => terminar(true);
    no.onclick = () => terminar(false);
    fondo.onclick = (ev) => {
      if (ev.target === fondo) terminar(false);
    };
    const alPulsar = (ev) => {
      if (ev.key === 'Escape') terminar(false);
    };
    document.addEventListener('keydown', alPulsar);
    si.focus();
  });
}

function abrirModal({ titulo, campos, alEnviar, alBorrar, textoBorrar = 'Borrar', sinGuardar = false, soloVista = false, ancha = false, alMontar = null }) {
  estado.modal = alBorrar;
  $('#modal-titulo').textContent = titulo;
  $('#modal-form').innerHTML = campos;
  $('#modal-borrar').hidden = !alBorrar;
  $('#modal-borrar').textContent = textoBorrar;
  // Modales sin nada que guardar (selector de añadir, rejilla de gimnasio o
  // lista de tareas de una asignatura): el boton "Guardar" solo confundiria.
  $('#modal-guardar').hidden = sinGuardar || soloVista;
  $('#modal-cancelar').textContent = soloVista ? 'Cerrar' : 'Cancelar';
  $('#modal-fondo .modal').classList.toggle('modal-ancha', ancha);

  const form = $('#modal-form');
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    if (soloVista || sinGuardar) return;
    const fd = new FormData(form);
    const datos = {};
    for (const [k, v] of fd) datos[k] = typeof v === 'string' ? v.trim() : v;
    // Los campos marcados con data-multiple (las casillas de dias) se mandan
    // como lista. Sin esto, con una sola casilla marcada llegaria como texto.
    for (const [k, v] of fd) {
      if (typeof v === 'string' && form.querySelector(`[name="${k}"][data-multiple]`)) datos[k] = fd.getAll(k).map((x) => String(x).trim());
    }
    try {
      await alEnviar(datos);
      cerrarModal();
    } catch (error) {
      aviso(error.message, 'error');
    }
  };

  $('#modal-cancelar').onclick = cerrarModal;
  $('#modal-borrar').onclick = async () => {
    try {
      const hecho = await alBorrar();
      // Si devuelve false es que el usuario se ha echado atras en la confirmacion:
      // el modal se queda abierto para no perder lo que hubiera escrito.
      if (hecho === false) return;
      cerrarModal();
    } catch (error) {
      aviso(error.message, 'error');
    }
  };
  $('#modal-fondo').onclick = (ev) => {
    if (ev.target === $('#modal-fondo')) cerrarModal();
  };

  $('#modal-fondo').hidden = false;
  if (alMontar) alMontar(form);
  const primero = form.querySelector('input, select, textarea');
  if (primero) primero.focus();
}

/** Semana que se está viendo en el calendario, si está en modo semana. */
function semanaCalendarioVisible() {
  return estado.vista === 'calendario' && estado.modoCalendario === 'semana'
    ? estado.semana || lunesDe(hoyClave())
    : null;
}

/** Abre el selector de qué añadir: Gimnasio o Tarea. */
function abrirAnadir() {
  abrirModal({
    titulo: 'Añadir',
    sinGuardar: true,
    campos: `
      <div class="anadir-opciones">
        <button type="button" class="anadir-opcion" data-opcion="gimnasio">
          <span class="anadir-icono">⚑</span>
          <span class="anadir-texto">
            <strong>Gimnasio</strong>
            <small>Marca tus franjas semanales</small>
          </span>
        </button>
        <button type="button" class="anadir-opcion" data-opcion="tarea">
          <span class="anadir-icono">✓</span>
          <span class="anadir-texto">
            <strong>Tarea</strong>
            <small>Crea una tarea suelta o repetida</small>
          </span>
        </button>
      </div>
    `,
    alEnviar: () => {}, // no se usa: los botones manejan su click
  });
  $$('.anadir-opcion').forEach((b) => {
    b.onclick = () => {
      cerrarModal();
      if (b.dataset.opcion === 'gimnasio') abrirGimnasioModal(semanaCalendarioVisible());
      else abrirModalTarea(null);
    };
  });
}

/** Menú desplegable bajo el botón ▼ para elegir Gimnasio/Tarea. */
function abrirAnadirMenu(target) {
  const existente = document.getElementById('anadir-menu');
  if (existente) existente.remove();
  const caja = document.createElement('div');
  // El id va en el innerHTML para que el test de frontend lo vea como creado
  // por el propio JS. Posicion fija: el contenedor del boton no esta positioned.
  caja.innerHTML = `
    <div id="anadir-menu" class="anadir-menu">
      <button type="button" data-opcion="gimnasio"><span>⚑</span> Gimnasio</button>
      <button type="button" data-opcion="tarea"><span>✓</span> Tarea</button>
    </div>`;
  const menu = caja.firstElementChild;
  document.body.appendChild(menu);
  const rect = target.getBoundingClientRect();
  menu.style.position = 'fixed';
  menu.style.top = `${rect.bottom + 4}px`;
  menu.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
  menu.querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      menu.remove();
      if (b.dataset.opcion === 'gimnasio') abrirGimnasioModal(semanaCalendarioVisible());
      else abrirModalTarea(null);
    };
  });
  // Cerrar al click fuera
  const cerrar = (ev) => {
    if (!menu.contains(ev.target) && ev.target !== target) {
      menu.remove();
      document.removeEventListener('click', cerrar);
    }
  };
  setTimeout(() => document.addEventListener('click', cerrar), 0);
}

/** Abre la rejilla de Gimnasio en un modal, con selector de alcance. */
async function abrirGimnasioModal(semana) {
  const hoy = hoyClave();
  semana = semana || estado.gim.semana || lunesDe(hoy);
  estado.gim.semana = semana;
  estado.gim.alcance = estado.gim.alcance || 'esta'; // 'esta' | 'todas'

  const pintar = async () => {
    let datos;
    try {
      datos = await api(`/api/gimnasio?semana=${encodeURIComponent(semana)}`);
    } catch (error) {
      aviso(error.message, 'error');
      return;
    }
    estado.gim.rejilla = datos;
    estado.gim.semana = datos.semana;

    const dias = datos.dias;
    const franjas = datos.franjas;
    const esExcepcion = (dia) => Boolean(datos.config.semanas[datos.semana] && datos.config.semanas[datos.semana][String(dia)]);

    const celdas = franjas
      .map((franja) => {
        const botones = dias
          .map((d) => {
            const activa = d.franjas.find((f) => f.hora === franja).activa;
            return `<button class="gim-celda ${activa ? 'activa' : ''} ${d.fecha === datos.hoy ? 'hoy' : ''}" data-dia="${d.dia}" data-franja="${franja}" title="${d.nombre} ${franja}"></button>`;
          })
          .join('');
        return `<div class="gim-fila"><div class="gim-hora">${franja}</div><div class="gim-celdas">${botones}</div></div>`;
      })
      .join('');

    const totalFranjas = datos.dias.reduce((s, d) => s + d.franjas.filter((f) => f.activa).length, 0);
    const diasConGym = datos.dias.filter((d) => d.franjas.some((f) => f.activa)).length;

    $('#modal-form').innerHTML = `
      <div class="gim-modal">
        <div class="gim-modal-cabecera">
          <h3>Semana del ${datos.semana.split('-').reverse().join('/')}</h3>
          <div class="grupo">
            <button class="btn btn-mini" id="gim-anterior">‹</button>
            <button class="btn btn-mini" id="gim-hoy">Hoy</button>
            <button class="btn btn-mini" id="gim-siguiente">›</button>
          </div>
        </div>
        <div class="gim-alcance">
          <label><input type="radio" name="gim-alcance" value="esta" ${estado.gim.alcance === 'esta' ? 'checked' : ''}> Solo esta semana</label>
          <label><input type="radio" name="gim-alcance" value="todas" ${estado.gim.alcance === 'todas' ? 'checked' : ''}> Todas las próximas (plantilla)</label>
        </div>
        <div class="gim-resumen">
          <div><strong>${totalFranjas}</strong> franjas marcadas</div>
          <div><strong>${diasConGym}</strong> días con gimnasio</div>
        </div>
        <div class="gim-rejilla">
          <div class="gim-fila gim-cabecera">
            <div class="gim-hora"></div>
            <div class="gim-celdas">
              ${dias.map((d) => `<div class="gim-dia ${d.fecha === datos.hoy ? 'hoy' : ''}" data-dia="${d.dia}"><strong>${d.inicial}</strong><span>${d.fecha.split('-')[2]}</span>${esExcepcion(d.dia) ? '<i class="gim-excepcion" title="Solo esta semana"></i>' : ''}</div>`).join('')}
            </div>
          </div>
          ${celdas}
        </div>
        <p class="pista">Pincha una celda para activar/quitar esa franja. Elige arriba si es <strong>solo esta semana</strong> o <strong>todas las próximas</strong> (va a la plantilla).</p>
      </div>
    `;

    $('#gim-anterior').onclick = () => { estado.gim.semana = sumarDias(datos.semana, -7); pintar(); };
    $('#gim-siguiente').onclick = () => { estado.gim.semana = sumarDias(datos.semana, 7); pintar(); };
    $('#gim-hoy').onclick = () => { estado.gim.semana = lunesDe(datos.hoy); pintar(); };

    $$('[name="gim-alcance"]').forEach((r) => {
      r.onchange = () => { estado.gim.alcance = r.value; };
    });

    $$('.gim-celda').forEach((b) => {
      b.onclick = async () => {
        const dia = Number(b.dataset.dia);
        const franja = b.dataset.franja;
        try {
          await api('/api/gimnasio/alternar', {
            method: 'POST',
            cuerpo: {
              semana: datos.semana,
              dia,
              franja,
              alcance: estado.gim.alcance,
            },
          });
          await cargar(true);
          pintar();
        } catch (error) {
          aviso(error.message, 'error');
        }
      };
    });
  };

  abrirModal({
    titulo: 'Gimnasio',
    sinGuardar: true,
    campos: '<div class="vacio"><span>⚑</span>Cargando…</div>',
    alEnviar: () => {}, // el pintado maneja sus clicks
  });
  await pintar();
}

function opcionesAsignatura(seleccionado) {
  return `<option value="">Sin asignatura</option>${asignaturas()
    .filter((a) => a.activa)
    .map((a) => `<option value="${esc(a.id)}" ${seleccionado === a.id ? 'selected' : ''}>${esc(a.nombre)}</option>`)
    .join('')}`;
}

/** Partes de una asignatura agrupadas por tema, para el selector de la tarea. */
function opcionesParte(asignaturaId, seleccionado) {
  const partes = partesDeAsignatura(asignaturaId);
  if (!partes.length) return '<option value="">Sin partes definidas</option>';
  const porTema = new Map();
  for (const parte of partes) {
    const clave = parte.tema || 'Sin tema';
    if (!porTema.has(clave)) porTema.set(clave, []);
    porTema.get(clave).push(parte);
  }
  return (
    '<option value="">Sin parte</option>' +
    [...porTema.entries()]
      .map(
        ([tema, lista]) =>
          `<optgroup label="${esc(tema)}">${lista
            .map((p) => `<option value="${esc(p.id)}" ${seleccionado === p.id ? 'selected' : ''}>${esc(p.nombre)}${p.hecha ? ' · hecha' : ''}</option>`)
            .join('')}</optgroup>`,
      )
      .join('')
  );
}

/** Alta y edicion de asignaturas. `a` a null es una asignatura nueva. */
function abrirModalAsignatura(a) {
  const colores = COLORES_ASIGNATURA;
  let temas = (a && Array.isArray(a.temas) ? a.temas : []).map((t) => ({
    id: t.id || '',
    nombre: t.nombre || '',
    partes: (t.partes || []).map((p) => ({ id: p.id || '', nombre: p.nombre || '', hecha: Boolean(p.hecha), orden: Number(p.orden) || 0 })),
  }));

  const recogerEditor = () => {
    const caja = $('#a-temas');
    if (!caja || typeof caja.querySelectorAll !== 'function') return;
    for (const input of caja.querySelectorAll('[data-tema-nombre]')) {
      const i = Number(input.dataset.temaNombre);
      if (temas[i]) temas[i].nombre = input.value;
    }
    for (const input of caja.querySelectorAll('[data-parte-nombre]')) {
      const [i, j] = String(input.dataset.parteNombre).split(':').map(Number);
      if (temas[i] && temas[i].partes[j]) temas[i].partes[j].nombre = input.value;
    }
  };

  const pintarEditor = () => {
    const caja = $('#a-temas');
    if (!caja) return;
    caja.innerHTML = temas.length
      ? temas
          .map(
            (tema, i) => `<div class="tema-editor">
              <div class="fila-editor">
                <input type="text" data-tema-nombre="${i}" value="${esc(tema.nombre)}" placeholder="Tema ${i + 1}">
                <button type="button" class="btn btn-mini" data-borrar-tema="${i}" title="Quitar tema">✕</button>
              </div>
              ${tema.partes
                .map(
                  (parte, j) => `<div class="parte-editor">
                    <input type="text" data-parte-nombre="${i}:${j}" value="${esc(parte.nombre)}" placeholder="Parte ${j + 1}">
                    <button type="button" class="btn btn-mini" data-borrar-parte="${i}:${j}" title="Quitar parte">✕</button>
                  </div>`,
                )
                .join('')}
              <button type="button" class="btn btn-mini" data-add-parte="${i}">+ Parte</button>
            </div>`,
          )
          .join('')
      : '<p class="pista">Aún no hay temas.</p>';
  };

  const temasLimpios = () =>
    temas
      .map((tema) => ({
        id: tema.id,
        nombre: String(tema.nombre || '').trim(),
        partes: tema.partes
          .map((parte) => ({ id: parte.id, nombre: String(parte.nombre || '').trim(), hecha: Boolean(parte.hecha), orden: Number(parte.orden) || 0 }))
          .filter((parte) => parte.nombre),
      }))
      .filter((tema) => tema.nombre || tema.partes.length);

  const montarEditor = () => {
    pintarEditor();
    const caja = $('#a-temas');
    const botonTema = $('#a-add-tema');
    if (botonTema) {
      botonTema.onclick = () => {
        recogerEditor();
        temas.push({ id: '', nombre: `Tema ${temas.length + 1}`, partes: [] });
        pintarEditor();
      };
    }
    if (!caja || typeof caja.addEventListener !== 'function') return;
    caja.addEventListener('click', (ev) => {
      const boton = ev.target && ev.target.closest ? ev.target.closest('button') : null;
      if (!boton) return;
      if (boton.dataset.borrarTema !== undefined) {
        recogerEditor();
        temas.splice(Number(boton.dataset.borrarTema), 1);
        pintarEditor();
      } else if (boton.dataset.addParte !== undefined) {
        recogerEditor();
        const i = Number(boton.dataset.addParte);
        if (temas[i]) temas[i].partes.push({ id: '', nombre: '', hecha: false, orden: 0 });
        pintarEditor();
      } else if (boton.dataset.borrarParte !== undefined) {
        recogerEditor();
        const [i, j] = String(boton.dataset.borrarParte).split(':').map(Number);
        if (temas[i]) temas[i].partes.splice(j, 1);
        pintarEditor();
      }
    });
    caja.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && ev.target && ev.target.tagName === 'INPUT') ev.preventDefault();
    });
  };

  abrirModal({
    titulo: a ? 'Editar asignatura' : 'Nueva asignatura',
    campos: `
      <div class="campo">
        <label for="a-nombre">Nombre completo</label>
        <input type="text" id="a-nombre" name="nombre" required value="${esc(a ? a.nombre : '')}" placeholder="Ej. Estructura de Datos y Algoritmos II">
      </div>
      <div class="campo-fila">
        <div class="campo">
          <label for="a-tipo">Tipo de asignatura</label>
          <select id="a-tipo" name="tipo">
            <option value="campus" ${!a || a.tipo !== 'externa' ? 'selected' : ''}>Del campus (tu universidad) · tiene clases en el horario</option>
            <option value="externa" ${a && a.tipo === 'externa' ? 'selected' : ''}>Externa · no tiene clases, solo tareas y notas</option>
          </select>
          <p class="pista">${a && a.tipo === 'externa' ? 'No tiene clases en el feed de tu universidad, asi que no genera ni repite tareas ni repasos automaticamente.' : 'Si eliges "Externa", ponle un enlace para entrar a su aula virtual desde aqui.'}</p>
        </div>
        <div class="campo">
          <label for="a-enlace">Enlace <small>(aula virtual, repositorio...)</small></label>
          <input type="url" id="a-enlace" name="enlace" value="${esc(a ? a.enlace || '' : '')}" placeholder="https://moodle.tu-universidad.es/…">
          <p class="pista">Opcional. Pinchar el enlace de la tarjeta de la asignatura lo abrira en el navegador.</p>
        </div>
      </div>
      <div class="campo">
        <label for="a-corto">Nombre corto <small>(lo que sale en el calendario)</small></label>
        <input type="text" id="a-corto" name="corto" value="${esc(a ? a.corto : '')}" placeholder="Ej. EDA II">
      </div>
      <div class="campo">
        <label for="a-semestre">Semestre</label>
        <input type="text" id="a-semestre" name="semestre" value="${esc(a ? a.semestre || '1' : '1')}" placeholder="1">
      </div>
      <div class="campo">
        <label class="rotulo-color">Color</label>
        <div class="selector-color">
          ${colores
            .map(
              (c) => `<label title="${c}">
                <input type="radio" name="color" value="${c}" ${a && a.color === c ? 'checked' : ''} ${!a && colores.indexOf(c) === (asignaturas().length % colores.length) ? 'checked' : ''}>
                <span style="background:${c}"></span>
              </label>`,
            )
            .join('')}
        </div>
      </div>
      <div class="campo">
        <label>Temas y partes <small>(opcional)</small></label>
        <div id="a-temas" class="editor-temas"></div>
        <button type="button" class="btn btn-mini" id="a-add-tema">+ Añadir tema</button>
        <p class="pista">Divide la asignatura en temas y, dentro, en partes. Podrás crear tareas de una parte concreta y ordenar tus prioridades desde Objetivos.</p>
      </div>
      <label class="check-linea">
        <input type="checkbox" name="activa" value="1" ${!a || a.activa ? 'checked' : ''}>
        Aparece en el horario y en el calendario
      </label>
      <p class="pista">
        ${a ? 'Al guardar se recalcula el progreso de la asignatura.' : 'Se añadirá a la lista y podrás marcar tareas y exámenes con ella.'}
        ${a && a.enlace ? ' <a href="' + esc(a.enlace) + '" target="_blank" rel="noopener noreferrer">Abrir su enlace</a>' : ''}
      </p>
    `,
    alMontar: montarEditor,
    alEnviar: async (datos) => {
      recogerEditor();
      const enlace = String(datos.enlace || '').trim();
      if (enlace && !/^https?:\/\//i.test(enlace) && !/^[\w.-]+\.[a-z]{2,}(\/|$|\?)/i.test(enlace)) {
        throw new Error('Ese enlace no parece una dirección web');
      }
      const cuerpo = {
        nombre: datos.nombre,
        corto: datos.corto || datos.nombre,
        semestre: datos.semestre || '1',
        color: datos.color,
        activa: Boolean(datos.activa),
        tipo: datos.tipo === 'externa' ? 'externa' : 'campus',
        enlace,
        temas: temasLimpios(),
      };
      if (a) {
        await mutar(`/api/asignaturas/${encodeURIComponent(a.id)}`, 'PATCH', cuerpo, null);
        aviso('Asignatura guardada', 'bien');
      } else {
        await mutar('/api/asignaturas', 'POST', cuerpo, null);
        aviso(`Asignatura "${cuerpo.nombre}" creada`, 'bien');
      }
    },
    alBorrar: a ? () => borrarAsignatura(a) : null,
    textoBorrar: 'Borrar para siempre',
  });
}

/** Convierte en pinchables todas las tarjetas de asignatura que haya en pantalla. */
function enlazarAsignaturas() {
  $$('[data-asig-abrir]').forEach((caja) => {
    if (caja.dataset.enlazado === '1') return;
    caja.dataset.enlazado = '1';
    const abrir = () => {
      const a = asignaturas().find((x) => x.id === caja.dataset.asigAbrir);
      if (a) abrirModalAsignatura(a);
    };
    caja.onclick = abrir;
    caja.onkeydown = (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        abrir();
      }
    };
    // El enlace de la tarjeta abre su URL y nada mas: si el clic sube a la tarjeta
    // se abriria el formulario de edicion encima del navegador.
    Array.from(caja.querySelectorAll('.enlace-asig')).forEach((enlace) => {
      enlace.onclick = (ev) => ev.stopPropagation();
    });
  });
}

async function borrarAsignatura(a) {
  const pendientes = estado.datos.tareas.filter((t) => t.asignaturaId === a.id && !t.hecha).length;
  const ok = await confirmar({
    titulo: `¿Borrar "${a.nombre}" para siempre?`,
    texto: `
      <p>Esta asignatura desaparecerá del calendario y no se puede deshacer.</p>
      <ul class="confirm-lista">
        <li>Sus tareas <strong>automáticas</strong> se borran (puedes regenerarlas luego desde la semilla).</li>
        <li>Las tareas tuyas <strong>se conservan</strong> y se quedan sin asignatura${pendientes ? ` · ${pendientes} sin hacer` : ''}.</li>
        <li>Sus objetivos se quedan sin asignatura.</li>
        <li>Las clases que vienen del feed de tu universidad dejarán de mostrarse.</li>
      </ul>`,
    boton: 'Sí, borrar para siempre',
  });
  if (!ok) return false;
  const r = await mutar(`/api/asignaturas/${encodeURIComponent(a.id)}`, 'DELETE', undefined, null);
  aviso(
    `Asignatura borrada · ${r.plantillasBorradas} automáticas fuera, ${r.tareasSueltas} tareas sin asignatura`,
    'bien',
  );
  return true;
}

function abrirModalTarea(t, prefill = {}) {
  const objetivos = estado.datos.objetivos;
  const inicial = (campo, porDefecto) => (t ? t[campo] || '' : prefill[campo] || porDefecto);
  abrirModal({
    titulo: t ? 'Editar tarea' : 'Nueva tarea',
    campos: `
      <div class="campo">
        <label for="m-titulo">¿Qué hay que hacer?</label>
        <input type="text" id="m-titulo" name="titulo" required value="${esc(inicial('titulo'))}" placeholder="Ej. Terminar el tema 3 de EDA">
      </div>
      ${t ? `
      <label class="check-linea">
        <input type="hidden" name="hecha" value="0">
        <input type="checkbox" id="m-hecha" name="hecha" value="1" ${t.hecha ? 'checked' : ''}>
        <span>Ya la he hecho</span>
      </label>
      <p class="pista">Puedes marcarla aquí al abrirla desde el calendario o desde la casilla de la lista de tareas.</p>
      ` : ''}
      <div class="campo-fila">
        <div class="campo">
          <label for="m-tipo">Tipo</label>
          <select id="m-tipo" name="tipo">
            ${estado.datos.tipos.map((x) => `<option value="${esc(x.id)}" ${t && t.tipo === x.id ? 'selected' : ''}>${x.icono} ${esc(x.nombre)}</option>`).join('')}
          </select>
        </div>
        <div class="campo">
          <label for="m-fecha">Fecha</label>
          <input type="date" id="m-fecha" name="fecha" value="${esc(inicial('fecha'))}">
        </div>
      </div>
      <div class="campo-fila">
        <div class="campo">
          <label for="m-hora">Hora <small>(opcional)</small></label>
          <input type="time" id="m-hora" name="hora" step="900" value="${esc(inicial('hora'))}">
        </div>
        <div class="campo">
          <label for="m-duracion">Duración</label>
          <select id="m-duracion" name="duracionMin">
            ${[30, 45, 60, 90, 120, 180, 240].map((m) => `<option value="${m}" ${Number(inicial('duracionMin', 90)) === m ? 'selected' : ''}>${m >= 60 ? `${m / 60} h` : `${m} min`}</option>`).join('')}
          </select>
        </div>
      </div>

      ${!t ? `
      <div class="campo">
        <label>Repetir</label>
        <div class="selector-alcance">
          <label><input type="radio" name="alcance" value="esta" checked> Solo esta semana</label>
          <label><input type="radio" name="alcance" value="todas"> Todas las próximas (hasta fin de curso)</label>
        </div>
        <p class="pista">Las tareas repetidas se crean una por semana, mismo día y hora, hasta la última clase del calendario de tu universidad. Cada una se puede editar o borrar por separado; hay un botón para quitar las siguientes.</p>
      </div>
      ` : t.serieId ? `
      <div class="campo">
        <label>Esta tarea es de una serie semanal</label>
        <button type="button" class="btn" id="m-quitar-siguientes">Quitar las siguientes</button>
        <p class="pista">Borra las tareas de las semanas posteriores a esta (${esc(t.fecha || '')}). Esta se queda.</p>
      </div>
      ` : ''}

      <div class="campo">
        <label class="rotulo-prioridad">Prioridad</label>
        <div class="selector-estrellas">
          ${[1, 2, 3, 4, 5]
            .map(
              (n) => `<label title="${NOMBRES_PRIORIDAD[n]}">
                <input type="radio" name="prioridad" value="${n}" ${Number(inicial('prioridad', 3)) === n ? 'checked' : ''}>
                <span>★</span>
              </label>`,
            )
            .join('')}
        </div>
        <p class="pista" id="m-prioridad-nombre">${NOMBRES_PRIORIDAD[Number(inicial('prioridad', 3))]}</p>
      </div>

      <div id="m-mismo-nombre"></div>

      <p class="pista">Con hora, la tarea aparece en la rejilla semanal en su franja. Sin hora, sale como chip encima del día.</p>
      <div class="campo-fila">
        <div class="campo" id="m-caja-asig">
          <label for="m-asig">Asignatura</label>
          <select id="m-asig" name="asignaturaId">${opcionesAsignatura(t ? t.asignaturaId : '')}</select>
        </div>
        <div class="campo">
          <label for="m-obj">Objetivo</label>
          <select id="m-obj" name="objetivoId">
            <option value="">—</option>
            ${objetivos.map((o) => `<option value="${esc(o.id)}" ${t && t.objetivoId === o.id ? 'selected' : ''}>${esc(o.titulo)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="campo" id="m-caja-parte">
        <label for="m-part">Parte de la asignatura <small>(subtema)</small></label>
        <select id="m-part" name="parteId">${opcionesParte(t ? t.asignaturaId : '', t ? t.parteId : '')}</select>
        <p class="pista">Las partes se crean dentro de cada asignatura, en Ajustes. Así el trabajo queda atado al tema que toca.</p>
      </div>
      <div class="campo">
        <label for="m-notas">Notas</label>
        <textarea id="m-notas" name="notas" placeholder="Página del temario, dudas, material…">${esc(t ? t.notas : '')}</textarea>
      </div>
    `,
    alEnviar: async (datos) => {
      if (!datos.titulo) throw new Error('Escribe qué hay que hacer');
      // Se guarda la tarea primero y luego, si estaba marcado, se lleva la
      // prioridad el resto con el mismo nombre. Al reves, un fallo al aplicar
      // la prioridad en masa se comeria el guardado.
      if (t) {
        datos.hecha = datos.hecha === '1';
        await api(`/api/tareas/${encodeURIComponent(t.id)}`, { method: 'PATCH', cuerpo: datos });
      } else {
        await api('/api/tareas', { method: 'POST', cuerpo: datos });
      }

      let mensaje = t ? 'Tarea guardada' : 'Tarea creada';
      if (datos['a-mismo-nombre']) {
        const r = await api('/api/tareas/prioridad-por-titulo', {
          method: 'POST',
          cuerpo: { titulo: datos.titulo, prioridad: Number(datos.prioridad) || 3, excluirId: t ? t.id : null },
        });
        mensaje = `${r.cambiadas + (t ? 1 : 0)} tareas «${datos.titulo}» con la misma prioridad`;
      }
      await cargar(true);
      aviso(mensaje, 'bien');
    },
    alBorrar: t
      ? async () => {
          if (!confirm(`¿Borrar "${t.titulo}"?`)) return false;
          await mutar(`/api/tareas/${encodeURIComponent(t.id)}`, 'DELETE', undefined, 'Tarea borrada');
        }
      : null,
  });

  // Quitar las semanas siguientes de una serie (la actual se queda).
  const btnQuitar = $('#m-quitar-siguientes');
  if (btnQuitar && t && t.serieId) {
    btnQuitar.onclick = async () => {
      if (!confirm(`¿Quitar las tareas de las semanas siguientes a ${t.fecha}? Esta se queda.`)) return;
      try {
        const r = await api('/api/tareas/quitar-serie', {
          method: 'POST',
          cuerpo: { serieId: t.serieId, desde: t.fecha },
        });
        await cargar(true);
        cerrarModal();
        aviso(`${r.borradas} tareas de la serie quitadas`, 'bien');
      } catch (error) {
        aviso(error.message, 'error');
      }
    };
  }

  // Al marcar "Examen" el selector de asignatura se reescribe: o eliges una de
  // las que tienes o dejas el examen suelto, sin asignatura.
  const selTipo = $('#m-tipo');
  const selAsig = $('#m-asig');
  const rotuloAsig = $('#m-caja-asig').querySelector('label');
  const opcionesDeExamen = () => {
    const actual = selAsig.value;
    selAsig.innerHTML =
      `<option value="">Examen aparte (sin asignatura)</option>` +
      asignaturas()
        .map((a) => `<option value="${esc(a.id)}">Examen de ${esc(a.nombre)}</option>`)
        .join('');
    selAsig.value = actual;
    if (selAsig.selectedIndex < 0) selAsig.value = '';
  };
  const selParte = $('#m-part');
  const cajaParte = $('#m-caja-parte');
  const actualizarPartes = () => {
    if (!selParte || !cajaParte) return;
    const esExamen = selTipo.value === 'examen';
    cajaParte.hidden = esExamen;
    // Deshabilitado, el campo no viaja en el FormData: un examen no lleva parte.
    selParte.disabled = esExamen;
    selParte.innerHTML = opcionesParte(selAsig.value, selParte.value);
  };
  const alCambiarTipo = () => {
    const esExamen = selTipo.value === 'examen';
    $('#m-caja-asig').classList.toggle('es-examen', esExamen);
    rotuloAsig.textContent = esExamen ? 'Examen de' : 'Asignatura';
    // La pista se quita antes de ponerla: si no, al ir y volver entre tipos se
    // acumularian varias seguidas.
    const pistaVieja = $('#m-caja-asig .pista-examen');
    if (pistaVieja) pistaVieja.remove();
    if (esExamen) {
      opcionesDeExamen();
      $('#m-caja-asig').insertAdjacentHTML(
        'beforeend',
        '<p class="pista pista-examen">Se marcará en rojo en el mes y en el año. Sin asignatura cuenta como examen general.</p>',
      );
    } else {
      selAsig.innerHTML = opcionesAsignatura(selAsig.value);
    }
    actualizarPartes();
  };
  selAsig.onchange = () => {
    if (!selParte) return;
    selParte.innerHTML = opcionesParte(selAsig.value, '');
  };
  selTipo.onchange = alCambiarTipo;
  alCambiarTipo();

  // Cuantas tareas mas se llaman como esta. Se recalcula al teclear el titulo
  // porque se puede crear una y, acto seguido, extenderse a las de siempre.
  const cajaMismo = $('#m-mismo-nombre');
  const inputTitulo = $('#modal-form [name="titulo"]');
  const pintarMismoNombre = () => {
    const titulo = (inputTitulo.value || '').trim();
    const otras = titulo
      ? (estado.datos.tareas || []).filter((x) => x.titulo === titulo && (!t || x.id !== t.id)).length
      : 0;
    cajaMismo.innerHTML = otras
      ? `<label class="check-linea"><input type="checkbox" name="a-mismo-nombre" value="1"> Aplicar a las otras <strong>${otras}</strong> tareas con este mismo nombre</label>`
      : `<p class="pista">${titulo ? 'No hay más tareas con este nombre.' : 'Escribe un título para ver si hay más tareas con el mismo.'}</p>`;
  };
  if (inputTitulo) {
    inputTitulo.addEventListener('input', pintarMismoNombre);
    pintarMismoNombre();
  }

  // Las estrellas van ditando en qué se queda la prioridad.
  const nombrePrioridad = $('#m-prioridad-nombre');
  $$('.selector-estrellas input').forEach((radio) => {
    radio.onchange = () => {
      const marcada = $$('.selector-estrellas input').find((r) => r.checked);
      $$('.selector-estrellas label').forEach((l) => l.classList.remove('encendida'));
      if (marcada) marcada.closest('label').classList.add('encendida');
      nombrePrioridad.textContent = NOMBRES_PRIORIDAD[Number(marcada ? marcada.value : 3)];
    };
  });
  const marcadaInicial = $$('.selector-estrellas input').find((r) => r.checked);
  if (marcadaInicial) marcadaInicial.closest('label').classList.add('encendida');
}

/**
 * Cambiar las estrellas de una clase sin abrir el modal entero. Al cambiar la
 * prioridad se ofrece llevárselo a todas las clases de la misma asignatura: si
 * el lunes a las 9 te importa más que el martes, probablemente es la clase y
 * no el día, y repetir el clic 30 veces no tiene sentido.
 */
function abrirModalEstrellasClase(ev) {
  const p = Number(ev.asignencia?.prioridad) || 3;
  const nombre = ev.etiqueta || ev.titulo;
  // "Teoría 2" son 20 clases repartidas por el cuatrimestre. Lo que se quiere es
  // marcarlas de golpe, asi que la opcion es por nombre y no por asignatura.
  const mismoNombre = (estado.datos.eventos || []).filter((e) => (e.etiqueta || e.titulo) === nombre && e.uid !== ev.uid);
  abrirModal({
    titulo: `Prioridad de ${nombre}`,
    campos: `
      <div class="campo">
        <label class="rotulo-prioridad">¿Cuánto te importa esta clase?</label>
        <div class="selector-estrellas">
          ${[1, 2, 3, 4, 5]
            .map(
              (n) => `<label title="${NOMBRES_PRIORIDAD[n]}">
                <input type="radio" name="prioridad" value="${n}" ${p === n ? 'checked' : ''}>
                <span>★</span>
              </label>`,
            )
            .join('')}
        </div>
        <p class="pista" id="m-prioridad-nombre">${NOMBRES_PRIORIDAD[p]}</p>
      </div>
      ${
        mismoNombre.length
          ? `<label class="check-linea"><input type="checkbox" name="a-todas" id="m-a-todas" value="1"> Aplicar a las otras <strong>${mismoNombre.length}</strong> clases que también se llaman «${esc(nombre)}»</label>
             <p class="pista">La asistencia de cada clase va aparte: esto solo cambia la prioridad.</p>`
          : '<p class="pista">Es la única clase con este nombre.</p>'
      }
    `,
    alEnviar: async (datos) => {
      const nueva = Number(datos.prioridad) || 3;
      if (datos['a-todas']) {
        const r = await api('/api/asistencia/prioridad-por-titulo', {
          method: 'POST',
          cuerpo: { titulo: nombre, prioridad: nueva, excluirUid: ev.uid },
        });
        await api(`/api/asistencia/${encodeURIComponent(ev.uid)}`, { method: 'PATCH', cuerpo: { prioridad: nueva } });
        await cargar(true);
        aviso(`Prioridad ${NOMBRES_PRIORIDAD[nueva].toLowerCase()} en ${r.cambiadas + 1} clases «${nombre}»`, 'bien');
        return;
      }
      await api(`/api/asistencia/${encodeURIComponent(ev.uid)}`, { method: 'PATCH', cuerpo: { prioridad: nueva } });
      await cargar(true);
      aviso('Prioridad guardada', 'bien');
    },
  });

  $$('.selector-estrellas input').forEach((radio) => {
    radio.onchange = () => {
      const marcada = $$('.selector-estrellas input').find((r) => r.checked);
      $$('.selector-estrellas label').forEach((l) => l.classList.remove('encendida'));
      if (marcada) marcada.closest('label').classList.add('encendida');
      $('#m-prioridad-nombre').textContent = NOMBRES_PRIORIDAD[Number(marcada ? marcada.value : 3)];
    };
  });
  const marcadaInicial = $$('.selector-estrellas input').find((r) => r.checked);
  if (marcadaInicial) marcadaInicial.closest('label').classList.add('encendida');
}

/**
 * Detalle de una clase: si has ido o no, y qué hacer si no has ido.
 *
 * Marcar "no he ido" no es solo ponerla en rojo: la app crea una tarea para
 * recuperar ese mismo contenido en casa. Cuando la completas, la clase pasa de
 * roja a amarilla. Así se ve lo que de verdad te falta por recuperar, en vez de
 * un rojo que no lleva a ninguna parte.
 */
function abrirModalClase(ev) {
  const est = asistenciaDe(ev);
  const col = COLORES_ASISTENCIA[est];
  const tarea = (estado.datos.tareas || []).find((t) => t.recuperacionUid === ev.uid) || null;
  const duracion = Math.max(15, Math.round((ev.fin - ev.inicio) / 60000));

  abrirModal({
    titulo: ev.titulo,
    campos: `
      <div class="caja-info" style="margin-bottom:14px">
        ${esc(fmtFecha(ev.inicio))} · ${esc(fmtHora(ev.inicio))}–${esc(fmtHora(ev.fin))} (${duracion} min)<br>
        ${esc(ev.lugar || 'sin aula asignada')}
      </div>

      <div class="subtitulo-modal">¿Has ido?</div>
      <div class="grupo-botones-asistencia">
        <button type="button" class="btn-bloque btn-si ${est === 'si' ? 'activo' : ''}" data-asistencia="si">✓ He ido</button>
        <button type="button" class="btn-bloque btn-no ${est === 'no' ? 'activo' : ''}" data-asistencia="no">✗ No he ido</button>
        ${est ? `<button type="button" class="btn btn-mini" id="m-quitar-asistencia">Quitar la marca</button>` : ''}
      </div>
      <p class="pista" id="m-aviso-asistencia">${col ? esc(col.texto) : 'Sin marcar'}</p>

      ${tarea ? `<div class="caja-info aviso-caja" style="margin-top:12px">
        <strong>Trabajo para recuperar esta clase.</strong> Está en tu lista como
        “${esc(tarea.titulo)}”${tarea.hecha ? ' y ya la has completado: por eso la clase sale amarilla.' : ': complétala y la clase pasará a recuperada.'}
      </div>` : ''}

      <div class="subtitulo-modal">Prioridad</div>
      <div class="fila-progreso" style="gap:12px">
        <span class="estrellas p${Number(ev.asignencia?.prioridad) || 3}">${'★'.repeat(Number(ev.asignencia?.prioridad) || 3)}<i>${'★'.repeat(5 - (Number(ev.asignencia?.prioridad) || 3))}</i></span>
        <button type="button" class="btn btn-mini" id="m-cambiar-prioridad">Cambiar estrellas</button>
      </div>

      <div class="subtitulo-modal" style="margin-top:18px">Esconder este evento</div>
      <div class="grupo-botones-asistencia">
        <button type="button" class="btn-bloque" data-ignorar="siempre">Para siempre</button>
        <button type="button" class="btn-bloque" data-ignorar="semana">Solo esta semana</button>
      </div>
      <p class="pista">No se borra de Google ni de tu universidad: simplemente deja de salir en esta app. Puedes devolverlo desde Ajustes.</p>
    `,
    alEnviar: async () => {
      cerrarModal();
    },
  });

  const prioridad = $('#m-cambiar-prioridad');
  if (prioridad) {
    prioridad.onclick = () => {
      cerrarModal();
      abrirModalEstrellasClase(ev);
    };
  }

  $$('[data-ignorar]').forEach((b) => {
    b.onclick = async () => {
      try {
        const alcance = b.dataset.ignorar;
        await api(`/api/eventos/${encodeURIComponent(ev.uid)}/ignorar`, { method: 'POST', cuerpo: { alcance } });
        await cargar(true);
        cerrarModal();
        aviso(alcance === 'siempre' ? 'Evento escondido para siempre' : 'Evento escondido esta semana', 'bien');
      } catch (error) {
        aviso(error.message, 'error');
      }
    };
  });

  $$('[data-asistencia]').forEach((b) => {
    b.onclick = async () => {
      const nuevo = b.dataset.asistencia;
      try {
        const r = await api(`/api/asistencia/${encodeURIComponent(ev.uid)}`, { method: 'POST', cuerpo: { estado: nuevo } });
        await cargar(true);
        cerrarModal();
        if (r.estado === 'no') aviso('Clase marcada como no asistida. Te he creado el trabajo para recuperarla.', 'bien');
        else if (r.estado === 'si') aviso('Asistencia marcada', 'bien');
        else aviso('Marca quitada', 'bien');
      } catch (error) {
        aviso(error.message, 'error');
      }
    };
  });

  const quitar = $('#m-quitar-asistencia');
  if (quitar) {
    quitar.onclick = async () => {
      try {
        await api(`/api/asistencia/${encodeURIComponent(ev.uid)}`, { method: 'POST', cuerpo: { estado: null } });
        await cargar(true);
        cerrarModal();
        aviso('Marca quitada', 'bien');
      } catch (error) {
        aviso(error.message, 'error');
      }
    };
  }
}

function abrirModalObjetivo(o) {
  const sesiones = o ? estado.datos.tareas.filter((t) => t.generada && t.objetivoId === o.id) : [];
  const sesionesOrdenadas = sesiones
    .slice()
    .sort((a, b) => `${a.fecha}${a.hora || ''}`.localeCompare(`${b.fecha}${b.hora || ''}`));

  abrirModal({
    titulo: o ? 'Editar objetivo' : 'Nuevo objetivo',
    campos: `
      <div class="campo">
        <label for="o-titulo">Objetivo</label>
        <input type="text" id="o-titulo" name="titulo" required value="${esc(o ? o.titulo : '')}" placeholder="Ej. Dominar los árboles de búsqueda">
      </div>
      <div class="campo-fila">
        <div class="campo">
          <label for="o-asig">Asignatura</label>
          <select id="o-asig" name="asignaturaId">${opcionesAsignatura(o ? o.asignaturaId : '')}</select>
        </div>
        <div class="campo">
          <label for="o-fin">Fecha límite</label>
          <input type="date" id="o-fin" name="fin" value="${esc(o ? o.fin || '' : '')}">
        </div>
      </div>

      <div class="subtitulo-modal">Reparto automático de horas</div>
      <div class="campo-fila">
        <div class="campo">
          <label for="o-horas">Horas necesarias</label>
          <input type="number" id="o-horas" name="horasNecesarias" min="0" step="0.5" value="${esc(o && o.horasNecesarias ? o.horasNecesarias : 20)}">
        </div>
        <div class="campo">
          <label for="o-sesion">Formato de sesión</label>
          <select id="o-sesion" name="minutosSesion">
            ${[30, 45, 60, 90, 120, 180, 240].map((m) => `<option value="${m}" ${Number(o ? o.minutosSesion : 90) === m ? 'selected' : ''}>${m >= 60 ? `${m / 60} h` : `${m} min`}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="campo-fila">
        <div class="campo">
          <label for="o-tope">Máximo al día (horas)</
          <input type="number" id="o-tope" name="topeDiarioHoras" min="0" step="0.5" value="${esc(o && o.topeDiarioHoras != null ? o.topeDiarioHoras : '')}" placeholder="Sin límite">
          <p class="pista">Deja vacío para no poner tope.</p>
        </div>
      </div>

      ${o && sesionesOrdenadas.length ? `
      <div class="subtitulo-modal">Sesiones repartidas</div>
      <div class="lista-sesiones-objetivo">
        ${sesionesOrdenadas.map((s)=>(`<div class="fila-sesion-obj"><span>${esc(s.fecha)} ${s.hora?esc(s.hora):'(sin hora)'}</span><span>${s.duracionMin} min ${s.hecha?'<span class="chip">hecha</span>':''}</span></div>`)).join('')}
      </div>
      <p class="pista">Al guardar cambios en horas/sesión, el reparto se recalcula desde el servidor.</p>
      ` : ''}
    `,
    alEnviar: async (datos) => {
      const cuerpo = {
        titulo: datos.titulo,
        asignaturaId: datos.asignaturaId || null,
        fin: datos.fin || null,
        horasNecesarias: Number(datos.horasNecesarias) || 0,
        minutosSesion: Number(datos.minutosSesion) || 90,
        topeDiarioHoras: datos.topeDiarioHoras === '' ? null : Number(datos.topeDiarioHoras),
      };
      if (o) {
        await mutar(`/api/objetivos/${encodeURIComponent(o.id)}`, 'PATCH', cuerpo, 'Objetivo guardado');
      } else {
        await mutar('/api/objetivos', 'POST', cuerpo, 'Objetivo creado');
      }
      await cargar(true);
    },
    alBorrar: o
      ? async () => {
          const pendientes = (estado.datos.tareas || []).filter((t) => t.objetivoId === o.id && !t.hecha).length;
          if (!confirm(`¿Borrar objetivo "${o.titulo}"?${pendientes ? ` Se quedarán ${pendientes} tareas sin objetivo.` : ''}`)) return false;
          await mutar(`/api/objetivos/${encodeURIComponent(o.id)}`, 'DELETE', undefined, 'Objetivo borrado');
        }
      : null,
  });
}

/* ------------------------------------------------------ paleta de comandos */

function detalleTareaPaleta(t) {
  const a = porIdAsignatura(t.asignaturaId);
  const fecha = t.fecha ? fmtClaveCorta(t.fecha) : 'sin fecha';
  return `${fecha} · ${a ? a.corto || a.nombre : 'Sin asignatura'}`;
}

/**
 * Todo lo que se puede lanzar desde la paleta: acciones de la app, tareas
 * pendientes, eventos que vienen y asignaturas. Se construye en cada apertura
 * para que refleje los datos de ese momento, sin cachear nada.
 */
function comandosDisponibles() {
  const acciones = [
    { icono: '◔', etiqueta: 'Ir a Hoy', detalle: 'Tareas, clases y radar de exámenes', accion: () => { estado.vista = 'hoy'; pintar(); } },
    { icono: '▦', etiqueta: 'Ir al calendario', detalle: 'Semana, mes y año', accion: () => { estado.vista = 'calendario'; pintar(); } },
    { icono: '◉', etiqueta: 'Ir a Metas', detalle: 'Objetivos grandes y de estudio', accion: () => { estado.vista = 'metas'; pintar(); } },
    { icono: '✓', etiqueta: 'Ir a Asignaturas', detalle: 'Tareas agrupadas por materia', accion: () => { estado.vista = 'tareas'; pintar(); } },
    { icono: '▤', etiqueta: 'Ir a Progreso', detalle: 'Horas, notas, racha y constancia', accion: () => { estado.vista = 'progreso'; pintar(); } },
    { icono: '⚙', etiqueta: 'Ir a Ajustes', detalle: 'Tema, fuentes y mantenimiento', accion: () => { estado.vista = 'ajustes'; pintar(); } },
    { icono: '◷', etiqueta: 'Abrir modo enfoque', detalle: 'Temporizador de concentración', accion: abrirEnfoque },
    { icono: '↻', etiqueta: 'Refrescar horario', detalle: 'Volver a descargar tu universidad y Google', accion: () => { const b = $('#btn-refrescar'); if (b) b.click(); } },
  ];
  acciones.push(
    { icono: '+', etiqueta: 'Nueva tarea', detalle: 'Apuntar algo para hoy o para otro día', accion: () => abrirModalTarea(null) },
    { icono: '+', etiqueta: 'Nueva asignatura', detalle: 'Añadir una materia al curso', accion: () => abrirModalAsignatura(null) },
    { icono: '+', etiqueta: 'Nueva meta', detalle: 'Salud, estudio o cualquier cosa medible', accion: () => abrirModalMeta(null) },
  );

  const tareas = (estado.datos?.tareas || [])
    .filter((t) => !t.hecha)
    .map((t) => ({
      icono: tipoDef(t.tipo).icono,
      etiqueta: t.titulo,
      detalle: detalleTareaPaleta(t),
      accion: () => abrirModalTarea(t),
    }));

  const eventos = (estado.datos?.eventos || [])
    .filter((e) => e.inicio >= Date.now() - 3600000)
    .sort((a, b) => a.inicio - b.inicio)
    .slice(0, 30)
    .map((e) => ({
      icono: '▦',
      etiqueta: e.titulo,
      detalle: `${fmtFechaCorta(e.inicio)} · ${fmtHora(e.inicio)}${e.lugar ? ` · ${e.lugar}` : ''}`,
      accion: () => abrirModalClase(e),
    }));

  const materias = asignaturas().map((a) => {
    const pendientes = (estado.datos?.tareas || []).filter((t) => t.asignaturaId === a.id && !t.hecha).length;
    return {
      icono: '◉',
      etiqueta: a.nombre,
      detalle: `${a.activa ? 'activa' : 'oculta'} · ${pendientes} ${pendientes === 1 ? 'tarea pendiente' : 'tareas pendientes'}`,
      accion: () => {
        estado.vista = 'tareas';
        estado.filtros.asignatura = a.id;
        estado.filtros.estado = 'pendientes';
        pintar();
      },
    };
  });

  return [...acciones, ...tareas, ...eventos, ...materias];
}

function crearPaletaDom() {
  if (typeof document === 'undefined' || !document.body) return null;
  const existente = $('#paleta-fondo');
  if (existente) return existente;
  const fondo = document.createElement('div');
  fondo.id = 'paleta-fondo';
  fondo.className = 'modal-fondo paleta-fondo';
  fondo.hidden = true;
  document.body.appendChild(fondo);
  return fondo;
}

function abrirPaleta() {
  if (estado.paleta.abierta) return;
  const fondo = crearPaletaDom();
  if (!fondo) return;
  estado.paleta.abierta = true;
  estado.paleta.indice = 0;
  fondo.hidden = false;
  fondo.innerHTML = `
    <div class="paleta" role="dialog" aria-modal="true" aria-label="Buscador rápido">
      <div class="paleta-cabecera">
        <span aria-hidden="true">⌕</span>
        <input type="text" id="paleta-buscar" placeholder="Busca una tarea, una clase, una asignatura o una acción…" autocomplete="off" spellcheck="false">
        <kbd>Esc</kbd>
      </div>
      <div class="paleta-resultados" id="paleta-resultados"></div>
      <div class="paleta-pie">
        <span><kbd>↑</kbd> <kbd>↓</kbd> moverse</span>
        <span><kbd>Intro</kbd> abre</span>
        <span><kbd>Esc</kbd> cierra</span>
      </div>
    </div>`;
  const input = $('#paleta-buscar');
  if (input) {
    input.oninput = () => {
      estado.paleta.indice = 0;
      pintarResultadosPaleta(input.value);
    };
    input.onkeydown = manejarTeclasPaleta;
    setTimeout(() => input.focus(), 0);
  }
  fondo.onclick = (ev) => {
    if (ev.target === fondo) cerrarPaleta();
  };
  pintarResultadosPaleta('');
}

function pintarResultadosPaleta(texto) {
  const contenedor = $('#paleta-resultados');
  if (!contenedor) return;
  const q = normalizarTexto(texto).trim();
  const todos = comandosDisponibles();
  const resultados = (q ? todos.filter((r) => normalizarTexto(`${r.etiqueta} ${r.detalle || ''}`).includes(q)) : todos).slice(0, 12);
  estado.paleta.resultados = resultados;
  if (estado.paleta.indice >= resultados.length) estado.paleta.indice = 0;
  contenedor.innerHTML = resultados.length
    ? resultados
        .map(
          (r, i) => `<button type="button" class="paleta-item ${i === estado.paleta.indice ? 'activo' : ''}" data-paleta="${i}">
            <span class="paleta-icono">${esc(r.icono)}</span>
            <span class="paleta-texto"><strong>${esc(r.etiqueta)}</strong><small>${esc(r.detalle || '')}</small></span>
          </button>`,
        )
        .join('')
    : '<div class="paleta-vacio">Nada por aquí. Prueba con otro nombre.</div>';
  $$('[data-paleta]').forEach((b) => {
    b.onclick = () => ejecutarPaleta(Number(b.dataset.paleta));
  });
}

function moverSeleccionPaleta(texto) {
  const total = estado.paleta.resultados.length;
  if (!total) return;
  pintarResultadosPaleta(texto);
}

function manejarTeclasPaleta(ev) {
  const total = estado.paleta.resultados.length;
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    ev.preventDefault();
    if (!total) return;
    const paso = ev.key === 'ArrowDown' ? 1 : -1;
    estado.paleta.indice = (estado.paleta.indice + paso + total) % total;
    moverSeleccionPaleta(ev.target.value);
    return;
  }
  if (ev.key === 'Enter') {
    ev.preventDefault();
    ejecutarPaleta(estado.paleta.indice);
    return;
  }
  if (ev.key === 'Escape') {
    ev.preventDefault();
    cerrarPaleta();
  }
}

function ejecutarPaleta(indice) {
  const resultado = estado.paleta.resultados[indice];
  if (!resultado) return;
  cerrarPaleta();
  try {
    resultado.accion();
  } catch (error) {
    aviso(error.message, 'error');
  }
}

function cerrarPaleta() {
  estado.paleta.abierta = false;
  const fondo = $('#paleta-fondo');
  if (fondo) {
    fondo.hidden = true;
    fondo.innerHTML = '';
  }
}

/**
 * Atajos globales. Se ignoran al escribir en un campo para no secuestrar el
 * teclado, y tambien cuando hay una paleta abierta (ella gestiona sus teclas).
 */
function manejarAtajos(ev) {
  if (!ev || !ev.key) return;
  const modal = $('#modal-fondo');
  if (modal && modal.hidden === false) return;
  const tecla = String(ev.key).toLowerCase();
  const activo = document.activeElement;
  const escribiendo = Boolean(activo && (activo.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(String(activo.tagName || ''))));

  if ((ev.ctrlKey || ev.metaKey) && tecla === 'k') {
    ev.preventDefault();
    if (estado.paleta.abierta) cerrarPaleta();
    else abrirPaleta();
    return;
  }
  if (tecla === 'escape' && estado.paleta.abierta) {
    cerrarPaleta();
    return;
  }
  if (estado.paleta.abierta) return;
  if (escribiendo || ev.ctrlKey || ev.metaKey || ev.altKey) return;

  if (tecla === 'k' || tecla === '/') {
    ev.preventDefault();
    abrirPaleta();
    return;
  }
  if (tecla === 'n') {
    ev.preventDefault();
    abrirModalTarea(null);
    return;
  }
  if (tecla === 't') {
    estado.vista = 'hoy';
    pintar();
  }
}

/* --------------------------------------------------------------- arranque */

function enlazarInterfaz() {
  $$('.menu-item').forEach((b) => {
    b.onclick = () => {
      estado.vista = b.dataset.vista || 'hoy';
      pintar();
    };
  });

  const refrescar = $('#btn-refrescar');
  if (refrescar) {
    refrescar.onclick = async () => {
      refrescar.disabled = true;
      try {
        await api('/api/refrescar', { method: 'POST' });
        await cargar(true);
        aviso('Horario actualizado', 'bien');
      } catch (error) {
        aviso(error.message, 'error');
      } finally {
        refrescar.disabled = false;
      }
    };
  }

  const buscar = $('#btn-buscar');
  if (buscar) buscar.onclick = abrirPaleta;
  const enfoque = $('#btn-enfoque');
  if (enfoque) enfoque.onclick = alternarEnfoquePanel;
  const btnTutorial = $('#btn-tutorial');
  if (btnTutorial) btnTutorial.onclick = () => iniciarTutorial(true);
  document.addEventListener('keydown', manejarAtajos);
  actualizarBotonEnfoque();
}


/* ---------------------------------------------------------------- tutorial */
const TUTORIAL_CLAVE = 'unicalender_tutorial_visto';

function pasosTutorial() {
  return [
    {
      selector: '.marca',
      titulo: '¡Hola! Bienvenido a UniCalendario 🎓',
      texto: 'Este es tu espacio para organizar clases, tareas y estudio. Por defecto todo se guarda en este equipo: sin cuentas ni publicación en la nube. Te lo enseño en un minuto.',
    },
    {
      selector: '#btn-nube',
      titulo: 'Conectar el móvil (opcional)',
      texto: 'Pulsa ☁ Nube → Crear cuenta con email y contraseña; después Inicia sesión con lo mismo en el móvil o en otro PC. Así ves el mismo calendario aunque este ordenador esté apagado. Sin cuenta, la app sigue siendo 100 % local.',
    },
    {
      selector: '.menu-item[data-vista="calendario"]',
      vista: 'calendario',
      titulo: 'Calendario',
      texto: 'Aquí ves tu semana, mes o año. Puedes crear tareas pinchando en un hueco y revisar tus clases y entregas.',
    },
    {
      selector: '.menu-item[data-vista="tareas"]',
      vista: 'tareas',
      titulo: 'Primero tus asignaturas',
      texto: 'Crea tus asignaturas aquí: nombre, color y semestre. Después puedes entrar en cada una para ver sus temas y tareas.',
    },
    {
      selector: '#btn-anadir',
      vista: 'calendario',
      titulo: 'Tareas a mano',
      texto: 'Pulsa «+ Añadir» (o la tecla N) para crear una tarea: título, asignatura, fecha, hora, duración y prioridad. También puedes pinchar directamente en un hueco del calendario.',
    },
    {
      selector: '#sembrar2',
      vista: 'ajustes',
      titulo: 'Tareas en grandes bloques',
      texto: 'En Ajustes, «Regenerar desde el horario» crea de golpe objetivos y repasos a partir de tus clases. Marca «auto»: no toca las tareas que has escrito tú y puedes borrarlas todas de una vez.',
    },
    {
      selector: '#url-universidad',
      vista: 'ajustes',
      titulo: 'El horario de tu universidad',
      texto: 'Pega aquí la URL iCal pública de tu centro (o usa Google Calendar) y guarda: las clases se filtran por tus asignaturas activas. Con ↻ Refrescar traes los cambios. En modo nube, refrescar se hace desde la app de escritorio.',
    },
    {
      selector: '#marca-sub',
      titulo: 'Tu calendario, a tu gusto',
      texto: 'En Ajustes → Apariencia puedes cambiar el nombre que aparece aquí arriba: «Mi calendario», «2º DAW», lo que quieras. El nombre se guarda y también se sincroniza si usas la nube.',
    },
    {
      selector: '.menu-item[data-vista="hoy"]',
      vista: 'hoy',
      titulo: 'Hoy',
      texto: 'Un resumen rápido de lo que toca hoy: tareas pendientes, clases y lo importante del día.',
    },
    {
      selector: '.menu-item[data-vista="metas"]',
      vista: 'metas',
      titulo: 'Metas',
      texto: 'Define objetivos grandes y hábitos de estudio. Sirve para ver el rumbo, no solo las tareas sueltas.',
    },
    {
      selector: '.menu-item[data-vista="progreso"]',
      vista: 'progreso',
      titulo: 'Progreso',
      texto: 'Mide cómo vas: horas, notas, racha y constancia. Te ayuda a detectar si vas al día.',
    },
    {
      selector: '#btn-buscar',
      titulo: 'Buscar y enfoque',
      texto: 'Con Buscar (Ctrl+K) encuentras tareas, clases o asignaturas al momento. Con Enfoque activas un temporizador de concentración.',
    },
    {
      selector: '#btn-refrescar',
      titulo: 'Refrescar horario',
      texto: 'Si conectas un iCal de tu universidad o Google, este botón vuelve a descargar los cambios. Tus datos se guardan en local.',
    },
    {
      selector: '.contenido',
      vista: 'ajustes',
      titulo: 'Todo listo',
      texto: 'Puedes volver a ver este tutorial cuando quieras desde el botón "? Tutorial". En Ajustes está el nombre de tu calendario y la versión de la app. ¡A por la semana!',
    },
  ];
}

let tutorialEstado = { indice: 0, pasos: [], activo: false };

function iniciarTutorial(manual = false) {
  tutorialEstado = { indice: 0, pasos: pasosTutorial(), activo: true };
  const fondo = $('#tutorial-fondo');
  if (!fondo) return;
  fondo.hidden = false;
  pintarPasoTutorial();
}

function cerrarTutorial(marcarVisto = true) {
  const fondo = $('#tutorial-fondo');
  if (fondo) fondo.hidden = true;
  tutorialEstado.activo = false;
  if (marcarVisto) {
    try { localStorage.setItem(TUTORIAL_CLAVE, '1'); } catch {}
  }
}

function pintarPasoTutorial() {
  const { pasos, indice } = tutorialEstado;
  const paso = pasos[indice];
  if (!paso) return cerrarTutorial();

  if (paso.vista && estado.vista !== paso.vista) {
    estado.vista = paso.vista;
    pintar();
  }

  const total = pasos.length;
  $('#tutorial-paso').textContent = `Paso ${indice + 1} de ${total}`;
  $('#tutorial-titulo').textContent = paso.titulo;
  $('#tutorial-texto').textContent = paso.texto;
  $('#tutorial-atras').style.visibility = indice === 0 ? 'hidden' : 'visible';
  $('#tutorial-siguiente').textContent = indice === total - 1 ? 'Empezar' : 'Siguiente';

  posicionarTutorial(paso.selector);
}

function posicionarTutorial(selector) {
  const foco = $('#tutorial-foco');
  const card = $('#tutorial-card');
  const objetivo = selector ? document.querySelector(selector) : null;
  if (!foco || !card) return;

  if (!objetivo) {
    foco.style.opacity = '0';
    card.style.top = '50%';
    card.style.left = '50%';
    card.style.transform = 'translate(-50%, -50%)';
    return;
  }

  const r = objetivo.getBoundingClientRect();
  const pad = 8;
  foco.style.opacity = '1';
  foco.style.top = Math.max(8, r.top - pad) + 'px';
  foco.style.left = Math.max(8, r.left - pad) + 'px';
  foco.style.width = Math.min(window.innerWidth - 16, r.width + pad * 2) + 'px';
  foco.style.height = Math.min(window.innerHeight - 16, r.height + pad * 2) + 'px';

  card.style.transform = 'none';
  const cardW = Math.min(380, window.innerWidth - 32);
  const espacioDerecha = window.innerWidth - r.right;
  const espacioIzquierda = r.left;
  const espacioAbajo = window.innerHeight - r.bottom;

  let top;
  let left;
  if (espacioDerecha > cardW + 40) {
    left = r.right + 20;
    top = Math.min(window.innerHeight - 260, Math.max(16, r.top - 10));
  } else if (espacioIzquierda > cardW + 40) {
    left = r.left - cardW - 20;
    top = Math.min(window.innerHeight - 260, Math.max(16, r.top - 10));
  } else if (espacioAbajo > 220) {
    left = Math.min(window.innerWidth - cardW - 16, Math.max(16, r.left));
    top = r.bottom + 20;
  } else {
    left = Math.min(window.innerWidth - cardW - 16, Math.max(16, r.left));
    top = Math.max(16, r.top - 240);
  }
  card.style.left = left + 'px';
  card.style.top = top + 'px';
}

function enlazarTutorial() {
  const sig = $('#tutorial-siguiente');
  const atras = $('#tutorial-atras');
  const saltar = $('#tutorial-saltar');
  if (sig) sig.onclick = () => {
    if (tutorialEstado.indice >= tutorialEstado.pasos.length - 1) return cerrarTutorial(true);
    tutorialEstado.indice += 1;
    pintarPasoTutorial();
  };
  if (atras) atras.onclick = () => {
    tutorialEstado.indice = Math.max(0, tutorialEstado.indice - 1);
    pintarPasoTutorial();
  };
  if (saltar) saltar.onclick = () => cerrarTutorial(true);
  document.addEventListener('keydown', (e) => {
    if (!tutorialEstado.activo) return;
    if (e.key === 'Escape') cerrarTutorial(true);
    if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); sig && sig.click(); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); atras && atras.click(); }
  });
  window.addEventListener('resize', () => {
    if (!tutorialEstado.activo) return;
    const paso = tutorialEstado.pasos[tutorialEstado.indice];
    if (paso) posicionarTutorial(paso.selector);
  });
}

function maybeTutorialInicial() {
  try {
    if (localStorage.getItem(TUTORIAL_CLAVE) === '1') return;
  } catch { return; }
  setTimeout(() => iniciarTutorial(false), 700);
}

function registrarSW() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* sin SW la app sigue funcionando normal */
    });
  });
}


/* ------------------------------------------------------------------- nube */

function estadoNubeTexto() {
  const c = window.UniCloud;
  if (!c) return 'Nube no disponible.';
  if (!c.configured()) return 'Sin configurar. Pega la URL y anon key de Supabase.';
  if (!c.signedIn()) return 'Configurado, pero sin sesión iniciada.';
  const u = c.user();
  const base = 'Sesión: ' + (u && u.email ? u.email : u.id);
  const st = c.status === 'synced' ? ' (sincronizado)'
    : c.status === 'syncing' ? ' (sincronizando...)'
    : c.status === 'offline' ? ' (sin conexión, se guardará al volver)'
    : c.status === 'error' ? ' (error: ' + (c.lastError || '') + ')'
    : '';
  return base + st;
}

function refrescarUiNube() {
  const c = window.UniCloud;
  const estado = $('#nube-estado');
  const info = $('#nube-info');
  const url = $('#nube-url');
  const key = $('#nube-key');
  if (!c) return;
  if (url && !url.value) url.value = c.supabaseUrl || '';
  if (key && !key.value) key.value = c.supabaseAnonKey || '';
  if (estado) estado.textContent = c.status || '';
  if (info) info.textContent = estadoNubeTexto();
  const btn = $('#btn-nube');
  if (btn) {
    btn.textContent = c.signedIn() ? (c.status === 'offline' ? '☁ Offline' : '☁ Nube') : '☁ Nube';
    btn.title = estadoNubeTexto();
  }
}

async function abrirNube() {
  const fondo = $('#nube-fondo');
  if (!fondo) return;
  refrescarUiNube();
  fondo.hidden = false;
}
function cerrarNube() { const f = $('#nube-fondo'); if (f) f.hidden = true; }

function enlazarNube() {
  const btn = $('#btn-nube');
  if (btn) btn.onclick = abrirNube;
  const cerrar = $('#nube-cerrar');
  if (cerrar) cerrar.onclick = cerrarNube;
  const fondo = $('#nube-fondo');
  if (fondo) fondo.addEventListener('click', (e) => { if (e.target === fondo) cerrarNube(); });

  const guardarCfg = $('#nube-guardar-config');
  if (guardarCfg) guardarCfg.onclick = () => {
    const c = window.UniCloud;
    if (!c) return;
    c.setConfig($('#nube-url').value, $('#nube-key').value);
    aviso('Configuración de nube guardada.', 'ok');
    refrescarUiNube();
  };

  const login = $('#nube-login');
  if (login) login.onclick = async () => {
    const c = window.UniCloud; if (!c) return;
    try {
      c.setConfig($('#nube-url').value, $('#nube-key').value);
      await c.signIn($('#nube-email').value.trim(), $('#nube-pass').value);
      aviso('Sesión iniciada. Sincronizando...', 'ok');
      refrescarUiNube();
      if (window.UniCloudAdapter) {
        await window.UniCloudAdapter.init();
        await window.UniCloudAdapter.syncNow();
        aplicarDatos(await api('/api/estado'));
      }
      refrescarUiNube();
    } catch (e) { aviso(e.message, 'error'); refrescarUiNube(); }
  };

  const reg = $('#nube-registro');
  if (reg) reg.onclick = async () => {
    const c = window.UniCloud; if (!c) return;
    try {
      c.setConfig($('#nube-url').value, $('#nube-key').value);
      const r = await c.signUp($('#nube-email').value.trim(), $('#nube-pass').value);
      if (r && r.access_token) {
        aviso('Cuenta creada y sesión iniciada.', 'ok');
        if (window.UniCloudAdapter) { await window.UniCloudAdapter.init(); await window.UniCloudAdapter.syncNow(); aplicarDatos(await api('/api/estado')); }
      } else {
        aviso('Cuenta creada. Revisa tu email para confirmar (si está activado) y luego inicia sesión.', 'ok');
      }
      refrescarUiNube();
    } catch (e) { aviso(e.message, 'error'); refrescarUiNube(); }
  };

  const logout = $('#nube-logout');
  if (logout) logout.onclick = async () => {
    const c = window.UniCloud; if (!c) return;
    await c.signOut();
    aviso('Sesión cerrada. Vuelves al modo local.', 'ok');
    refrescarUiNube();
  };

  const sync = $('#nube-sync');
  if (sync) sync.onclick = async () => {
    const c = window.UniCloud; if (!c) return;
    try {
      if (!c.signedIn()) return aviso('Inicia sesión primero.', 'error');
      await window.UniCloudAdapter.syncNow();
      aplicarDatos(await api('/api/estado'));
      aviso('Sincronizado.', 'ok');
      refrescarUiNube();
    } catch (e) { aviso(e.message, 'error'); refrescarUiNube(); }
  };

  if (window.UniCloud) window.UniCloud._onStatus = () => refrescarUiNube();
  refrescarUiNube();
}

aplicarTemaInicial();
enlazarNube();

crearBlocDom();
enlazarInterfaz();
cargarSiVale();
enlazarTutorial();
maybeTutorialInicial();
registrarSW();

