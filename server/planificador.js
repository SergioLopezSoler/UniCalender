'use strict';

/**
 * Planificador de sesiones de estudio.
 *
 * Recibe un objetivo grande ("aprobar EDA II": 30 horas antes del 20 de enero,
 * solo lunes/miércoles/viernes) y devuelve las sesiones concretas que caben
 * en el calendario sin pisar nada de lo que ya existe.
 *
 * Reglas, en este orden:
 *  - Solo días de la semana que el usuario ha marcado.
 *  - Nunca la vispera de un examen.
 *  - Nunca encima de una clase, de una sesion de gimnasio ni de otra tarea
 *    que ya tenga hora. Las tareas sin hora ocupan el dia entero pero no
 *    bloquean una franja concreta, asi que no cuentan como ocupado.
 *  - Se reparte para no dejar todo para el final: cada dia recibe la parte que
 *    le toca de lo que queda, y lo que no cabe rueda a los dias siguientes.
 *  - Los dias con mas carga de clase reciben menos sesion, y dentro del dia
 *    se llenan primero los huecos de la manana.
 *
 * Es una funcion pura: no lee ficheros ni toca el estado. Todo lo que decide
 * se lo pasan por parametros, que es lo que la hace facil de testear.
 */

/** Ventana horaria en la que se permite estudiar: de 8:00 a 21:00, en minutos
 *  desde medianoche. Cubre las clases (09:00-18:00) y el gimnasio (08:30-20:30). */
const VENTANA_INICIO = 8 * 60;
const VENTANA_FIN = 21 * 60;

/** Inicio de la "tarde" (15:00). Las semanas sin clase estudian solo por la
 *  tarde, y los domingos no se toca la manana. */
const TARDE_INICIO = 15 * 60;

/** En una semana sin clase (Navidad, estudio de examenes) se ponen 2 h de
 *  estudio cada tarde, en vez de perseguir la meta semanal de horas. */
const SIN_CLASE_MIN = 120;

/** Multiplicador de carga a partir del cual un dia cuenta como "cargado". */
const CARGA_ALTA = 240;
const CARGA_MEDIA = 120;

function aMinutos(hora) {
  const [h, m] = String(hora).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function aHora(minutos) {
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** YYYY-MM-DD en la zona del calendario. */
function fechaLocal(ms, zona) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

/** Minutos desde medianoche de un instante, ya en la zona del calendario. */
function minutosLocales(ms, zona) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: zona, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
  return aMinutos(p);
}

function sumarDias(clave, dias) {
  const [a, m, d] = clave.split('-').map(Number);
  const t = new Date(Date.UTC(a, m - 1, d) + dias * 86400000);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

/** Descanso de comer: entre 13:00 y 16:00 siempre tiene que quedar libre un
 *  hueco contiguo de una hora cuando una tarea se recoloca sola. */
const ALMUERZO_INICIO = 13 * 60;
const ALMUERZO_FIN = 16 * 60;
const ALMUERZO_MIN = 60;

/** 1 = lunes ... 7 = domingo, que es como viene la rejilla del cliente. */
function diaSemana(clave) {
  const [a, m, d] = clave.split('-').map(Number);
  const t = new Date(Date.UTC(a, m - 1, d));
  return t.getUTCDay() === 0 ? 7 : t.getUTCDay();
}

/**
 * Fusiona intervalos y deja solo los huecos libres que quepan enteras dentro
 * de la ventana, ordenados de manana a tarde.
 */
function huecosLibres(ocupados, duracionNecesaria) {
  const libres = [];
  let cursor = VENTANA_INICIO;
  const ordenados = [...ocupados].sort((a, b) => a.inicio - b.inicio);
  for (const tramo of ordenados) {
    if (tramo.fin <= cursor) continue;
    if (tramo.inicio > cursor && tramo.inicio - cursor >= duracionNecesaria) {
      libres.push({ inicio: cursor, fin: tramo.inicio });
    }
    cursor = Math.max(cursor, tramo.fin);
  }
  if (VENTANA_FIN - cursor >= duracionNecesaria) libres.push({ inicio: cursor, fin: VENTANA_FIN });
  return libres;
}

/** Cuantos minutos libres caben en un dia, sin partir ninguna sesion. */
function minutosLibres(ocupados, duracionNecesaria) {
  return huecosLibres(ocupados, duracionNecesaria).reduce((total, h) => total + (h.fin - h.inicio), 0);
}

// --- Reglas de reajuste automatico ----------------------------------------
// Cuando una tarea se pasa sola a otro dia (domingo->lunes u otros reajustes)
// tiene que respetar dos cosas: la hora anterior a la primera clase del dia queda
// libre, y entre 13:00 y 16:00 siempre tiene que seguir habiendo una hora
// entera libre para comer. Luego el usuario la mueve a mano como quiera.

/** Minutos desde medianoche de la primera clase universitaria (clase o
 *  laboratorio) del dia, o null si no hay clases ese dia. */
function primeraClaseDe(eventos, dia, zona) {
  let primera = null;
  for (const ev of eventos) {
    if (!ev || !Number.isFinite(ev.inicio)) continue;
    if (ev.tipo !== 'clase' && ev.tipo !== 'laboratorio') continue;
    if (fechaLocal(ev.inicio, zona) !== dia) continue;
    const m = minutosLocales(ev.inicio, zona);
    if (primera === null || m < primera) primera = m;
  }
  return primera;
}

/** ¿Se solapan dos franjas [inicio, fin)? */
function solapa(a, b) {
  return a.inicio < b.fin && b.inicio < a.fin;
}

/** ¿Aun queda un descanso contiguo de una hora dentro de 13:00-16:00 con la
 *  ocupacion `tramos` y, si se da, la franja `slot`? */
function quedaHuecoComida(tramos, slot = null) {
  const pendientes = [...tramos, ...(slot ? [slot] : [])]
    .map((t) => ({
      inicio: Math.max(t.inicio, ALMUERZO_INICIO),
      fin: Math.min(t.fin, ALMUERZO_FIN),
    }))
    .filter((t) => t.fin > t.inicio)
    .sort((a, b) => a.inicio - b.inicio);
  let cursor = ALMUERZO_INICIO;
  for (const tramo of pendientes) {
    if (tramo.fin <= cursor) continue;
    if (tramo.inicio - cursor >= ALMUERZO_MIN) return true;
    cursor = Math.max(cursor, tramo.fin);
  }
  return ALMUERZO_FIN - cursor >= ALMUERZO_MIN;
}

/**
 * Primer hueco de `duracion` minutos en `dia` que cumple las reglas: no pisa
 * nada de `tramos`, no ocupa la hora previa a la primera clase del dia y deja
 * libre el descanso de comer. Si se pasa `horaPreferida`, se prueba esa hora
 * antes que el barrido, y luego de manana a tarde (paso de 30 minutos).
 * Devuelve { inicio, fin, hora } o null si no hay ningun sitio.
 */
function primerHuecoConReglas(duracion, dia, tramos, eventos, zona, horaPreferida = null, desdeMin = VENTANA_INICIO, hastaMin = VENTANA_FIN) {
  const primera = primeraClaseDe(eventos, dia, zona);
  const prohibida = primera !== null ? { inicio: primera - 60, fin: primera } : null;

  const candidatas = [];
  if (horaPreferida && aMinutos(horaPreferida) >= desdeMin) candidatas.push(aMinutos(horaPreferida));
  for (let m = desdeMin; m + duracion <= hastaMin; m += 30) candidatas.push(m);
  const vistas = new Set();
  for (const inicio of candidatas) {
    if (vistas.has(inicio)) continue;
    vistas.add(inicio);
    const slot = { inicio, fin: inicio + duracion };
    if (prohibida && solapa(slot, prohibida)) continue;
    if (tramos.some((t) => solapa(t, slot))) continue;
    if (!quedaHuecoComida(tramos, slot)) continue;
    return { inicio, fin: inicio + duracion, hora: aHora(inicio) };
  }
  return null;
}

/**
 * Hora valida para colocar `tarea` en `dia` sobre la ocupacion `tramos`:
 * no pisa nada con hora, no ocupa la hora previa a la primera clase del dia y
 * deja libre el descanso de comer. Prefiere la hora original de la tarea y, si
 * no cumple, busca la primera alternativa libre de manana a tarde (paso de 30
 * minutos). Devuelve 'HH:MM' o null si no hay ningun sitio.
 */
function horaConReglas(tarea, dia, tramos, eventos, zona) {
  if (!tarea || !tarea.hora) return null;
  const duracion = Math.max(15, Math.min(480, Math.round(Number(tarea.duracionMin) || 90)));
  const hueco = primerHuecoConReglas(duracion, dia, tramos, eventos, zona, tarea.hora);
  return hueco ? hueco.hora : null;
}

/**
 * Calcula el plan.
 *
 * @param {object} opciones
 * @param {number} [opciones.ahora]            Instante de referencia, en ms.
 * @param {string} [opciones.zona]             Zona horaria del calendario.
 * @param {number} opciones.horasNecesarias    Horas totales de estudio.
 * @param {number} [opciones.minutosSesion]    Formato de sesion (por defecto 90).
 * @param {number} [opciones.topeHorasDia]     Tope diario (por defecto 3).
 * @param {number[]} [opciones.diasPreferidos] 1..7; vacio o ausente = todos.
 * @param {string} opciones.fin                Fecha limite AAAA-MM-DD.
 * @param {Array}  [opciones.eventos]          Ocupado: [{ inicio, fin }] en ms.
 * @param {Array}  [opciones.tareas]           Ocupado: [{ fecha, hora, duracionMin }].
 * @param {string[]} [opciones.fechasExamen]   Fechas con examen.
 * @returns {{bloques: Array, minutosPedidos: number, minutosColocados: number,
 *   minutosSinColocar: number, diasUsados: number, aviso: string|null}}
 */
function planificar(opciones = {}) {
  const {
    ahora = Date.now(),
    zona = 'Europe/Madrid',
    minutosSesion = 90,
    topeHorasDia = 3,
    eventos = [],
    tareas = [],
    fechasExamen = [],
  } = opciones;

  const horas = Number(opciones.horasNecesarias);
  if (!Number.isFinite(horas) || horas <= 0) throw new Error('Indica cuantas horas necesita el objetivo');
  const fin = opciones.fin;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fin))) throw new Error('El objetivo necesita una fecha limite');

  const sesion = Math.max(15, Math.min(480, Math.round(Number(minutosSesion) || 90)));
  const tope = Math.max(sesion, Math.round((Number(topeHorasDia) || 3) * 60));
  const minutosPedidos = Math.round(horas * 60);

  const hoy = fechaLocal(ahora, zona);
  if (fin < hoy) throw new Error('La fecha limite ya ha pasado');

  const preferidos = new Set(
    (Array.isArray(opciones.diasPreferidos) ? opciones.diasPreferidos : [])
      .map(Number)
      .filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)
  );

  // --- Ocupacion por fecha, en minutos desde medianoche ---------------------
  const ocupado = new Map();
  const anotar = (fecha, inicio, fin2) => {
    if (fecha < hoy || fecha > fin) return;
    if (!ocupado.has(fecha)) ocupado.set(fecha, []);
    ocupado.get(fecha).push({
      inicio: Math.max(VENTANA_INICIO, inicio),
      fin: Math.min(VENTANA_FIN, fin2),
    });
  };

  for (const ev of eventos) {
    if (!ev || !Number.isFinite(ev.inicio) || !Number.isFinite(ev.fin)) continue;
    const f0 = fechaLocal(ev.inicio, zona);
    const f1 = fechaLocal(ev.fin, zona);
    // Un evento que cruza medianoche se parte en las fechas que toca.
    for (let f = f0, guardia = 0; f <= f1 && guardia < 400; f = sumarDias(f, 1), guardia++) {
      const desde = f === f0 ? minutosLocales(ev.inicio, zona) : 0;
      const hasta = f === f1 ? minutosLocales(ev.fin, zona) : 24 * 60;
      if (hasta > desde) anotar(f, desde, hasta);
    }
  }

  for (const t of tareas) {
    // Solo bloquean las tareas con hora concreta: las de "todo el dia" no
    // ocupan una franja, y si no, las 328 tareas de la semilla taparian todo.
    if (!t || !/^\d{4}-\d{2}-\d{2}$/.test(String(t.fecha)) || !t.hora) continue;
    const dur = Math.max(15, Math.min(1440, Math.round(Number(t.duracionMin) || sesion)));
    anotar(t.fecha, aMinutos(t.hora), aMinutos(t.hora) + dur);
  }

  // --- Dias candidatos -------------------------------------------------------
  const bloqueados = new Set(fechasExamen.map((f) => sumarDias(f, -1)));
  const candidatos = [];
  for (let f = hoy, guardia = 0; f <= fin && guardia < 1500; f = sumarDias(f, 1), guardia++) {
    if (bloqueados.has(f)) continue;
    if (preferidos.size && !preferidos.has(diaSemana(f))) continue;
    const tramos = ocupado.get(f) || [];
    const capacidad = minutosLibres(tramos, sesion);
    if (capacidad < sesion) continue;
    const carga = tramos.reduce((total, t) => total + (t.fin - t.inicio), 0);
    candidatos.push({ fecha: f, tramos, capacidad, carga });
  }

  if (!candidatos.length) {
    return {
      bloques: [],
      minutosPedidos,
      minutosColocados: 0,
      minutosSinColocar: minutosPedidos,
      diasUsados: 0,
      aviso: 'No queda ningun hueco libre antes de la fecha limite con los dias que has elegido',
    };
  }

  // --- Reparto ---------------------------------------------------------------
  // Reparto por acumulador (tipo Bresenham): cada dia suma su parte de la
  // cuota y solo coloca lo que ya ha "ganado". Asi las sesiones se reparten por
  // todo el horizonte en vez de amontonarse al principio, y lo que un dia no
  // puede poner (porque estaba lleno) queda pendiente para los siguientes.
  // Importante: la cuota puede ser menor que una sesion cuando el plazo es
  // largo; en ese caso se van encadenando dias hasta que la deuda llega a 1.
  const bloques = [];
  let restante = minutosPedidos;
  const cuota = (restante / sesion) / candidatos.length;
  // Si lo que se pide no llega para una sesion entera, el reparto por acumulador
  // nunca llegaria a 1 y no colocaria nada: se arranca con una deuda ya entera y
  // la ultima sesion sale mas corta.
  let deuda = restante < sesion ? 1 : 0;

  for (const dia of candidatos) {
    if (restante <= 0) break;
    deuda += cuota;
    const pendientes = Math.floor(deuda);
    if (pendientes === 0) continue;

    const maxSesiones = Math.min(
      Math.floor(dia.capacidad / sesion),
      Math.floor(tope / sesion),
      Math.ceil(restante / sesion)
    );
    if (maxSesiones === 0) continue;

    let aColocar = Math.min(pendientes, maxSesiones);
    for (const hueco of huecosLibres(dia.tramos, sesion)) {
      if (aColocar === 0) break;
      if (hueco.fin - hueco.inicio < sesion) continue;
      const duracion = Math.min(sesion, restante);
      bloques.push({ fecha: dia.fecha, hora: aHora(hueco.inicio), duracionMin: duracion });
      dia.tramos.push({ inicio: hueco.inicio, fin: hueco.inicio + duracion });
      restante -= duracion;
      aColocar--;
    }
    deuda -= aColocar;
  }

  const colocados = minutosPedidos - restante;
  let aviso = null;
  if (restante > 0) {
    aviso = `Solo caben ${(colocados / 60).toFixed(1).replace('.', ',')} de las ${horas} horas antes de la fecha limite`;
  }

  return {
    bloques,
    minutosPedidos,
    minutosColocados: colocados,
    minutosSinColocar: restante,
    diasUsados: new Set(bloques.map((b) => b.fecha)).size,
    aviso,
  };
}

/**
 * Reagenda las tareas de una fecha a los dias siguientes con hueco.
 *
 * Coge las tareas pendientes de esa fecha y las vuelve a colocar, una a una,
 * en el primer hueco libre de los dias siguientes: sin pisar clases, ni tareas
 * que ya tengan hora, ni las que se van recolocando, ni la vispera de un
 * examen. Las que no caben en el horizonte se quedan pendientes de ti.
 * El dia de descanso ya no usa esta funcion: devuelve las tareas al panel.
 *
 * Igual que planificar(), es pura: no toca ficheros ni estado.
 *
 * @param {object} opciones
 * @param {string} opciones.fecha           Dia de descanso AAAA-MM-DD.
 * @param {Array}  [opciones.tareas]        Todas las tareas conocidas.
 * @param {Array}  [opciones.eventos]       Ocupado: [{ inicio, fin }] en ms.
 * @param {string[]} [opciones.fechasExamen] Examenes; su vispera queda libre.
 * @param {string} [opciones.zona]          Zona horaria del calendario.
 * @param {number} [opciones.ahora]         Instante de referencia, en ms.
 * @param {number} [opciones.horizonteDias] Cuantos dias mirar hacia adelante.
 * @returns {{movidas: Array, sinColocar: Array}}
 */
function reagendarDia(opciones = {}) {
  const {
    fecha,
    tareas = [],
    eventos = [],
    fechasExamen = [],
    zona = 'Europe/Madrid',
    ahora = Date.now(),
    horizonteDias = 30,
  } = opciones;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha))) throw new Error('Dia no valido');
  const hoy = fechaLocal(ahora, zona);

  // Solo las pendientes de ese dia; los examenes no se tocan, un examen no se
  // aplaza por un descanso. Las mas urgentes se recolocan primero para que se
  // lleven los mejores huecos.
  const movibles = tareas
    .filter((t) => t && !t.hecha && t.tipo !== 'examen' && t.fecha === fecha)
    .sort((a, b) => (Number(b.prioridad) || 3) - (Number(a.prioridad) || 3) || (b.duracionMin || 90) - (a.duracionMin || 90));
  if (!movibles.length) return { movidas: [], sinColocar: [] };

  const porId = new Set(movibles.map((t) => t.id));

  // --- Ocupacion por fecha, igual que en planificar() -----------------------
  const ocupado = new Map();
  const anotar = (d, inicio, fin) => {
    if (d < hoy) return;
    if (!ocupado.has(d)) ocupado.set(d, []);
    ocupado.get(d).push({
      inicio: Math.max(VENTANA_INICIO, inicio),
      fin: Math.min(VENTANA_FIN, fin),
    });
  };

  for (const ev of eventos) {
    if (!ev || !Number.isFinite(ev.inicio) || !Number.isFinite(ev.fin)) continue;
    const f0 = fechaLocal(ev.inicio, zona);
    const f1 = fechaLocal(ev.fin, zona);
    for (let f = f0, guardia = 0; f <= f1 && guardia < 400; f = sumarDias(f, 1), guardia++) {
      const desde = f === f0 ? minutosLocales(ev.inicio, zona) : 0;
      const hasta = f === f1 ? minutosLocales(ev.fin, zona) : 24 * 60;
      if (hasta > desde) anotar(f, desde, hasta);
    }
  }

  // Las tareas que se van a mover salen de su dia: solo cuentan las que ya
  // tenian hora y se quedan donde estan.
  for (const t of tareas) {
    if (!t || porId.has(t.id) || !/^\d{4}-\d{2}-\d{2}$/.test(String(t.fecha)) || !t.hora) continue;
    const dur = Math.max(15, Math.min(1440, Math.round(Number(t.duracionMin) || 90)));
    anotar(t.fecha, aMinutos(t.hora), aMinutos(t.hora) + dur);
  }

  // El dia del examen y su vispera se respetan, igual que en planificar(); el
  // propio dia de descanso tampoco recibe nada.
  const prohibidos = new Set(
    fechasExamen
      .filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(String(f)))
      .flatMap((f) => [f, sumarDias(f, -1)]),
  );
  prohibidos.add(fecha);

  // Regla 1: la hora anterior a la primera clase de cada dia candidato queda
  // reservada, igual que una clase mas. Asi eso no se ofrece como hueco.
  for (let salto = 1; salto <= horizonteDias; salto++) {
    const d = sumarDias(fecha, salto);
    const primera = primeraClaseDe(eventos, d, zona);
    if (primera !== null) anotar(d, primera - 60, primera);
  }

  const movidas = [];
  const sinColocar = [];
  for (const tarea of movibles) {
    const duracion = Math.max(15, Math.min(480, Math.round(Number(tarea.duracionMin) || 90)));
    let hueco = null;
    let dia = null;
    for (let salto = 1; salto <= horizonteDias && !hueco; salto++) {
      const candidato = sumarDias(fecha, salto);
      if (prohibidos.has(candidato) || candidato <= fecha) continue;
      const tramosDia = ocupado.get(candidato) || [];
      // Regla 2: solo se puede usar el hueco si no se rompe el descanso de
      // comer; si el primero rompe, se prueba el siguiente de ese mismo dia.
      for (const h of huecosLibres(tramosDia, duracion)) {
        if (quedaHuecoComida(tramosDia, { inicio: h.inicio, fin: h.inicio + duracion })) {
          hueco = h;
          break;
        }
      }
      if (hueco) dia = candidato;
    }
    if (dia && hueco) {
      movidas.push({ id: tarea.id, titulo: tarea.titulo, fecha: dia, hora: aHora(hueco.inicio) });
    } else {
      sinColocar.push({ id: tarea.id, titulo: tarea.titulo });
    }
  }

  return { movidas, sinColocar };
}

/**
 * Mueve unas tareas concretas al dia siguiente (las del domingo caen al lunes)
 * respetando las reglas de reajuste: se conserva la hora original si es
 * valida; si no, se busca la primera alternativa que no pise clases, gimnasio
 * u otras tareas con hora, ni la hora previa a la primera clase, ni el
 * descanso de comer. Si el dia siguiente es un examen o su vispera, o no cabe,
 * se salta a los dias siguientes (horizonteDias) hasta encontrar un dia con
 * hueco: a una tarea siempre se la intenta ubicar una fecha. Solo si en todo
 * el horizonte no hay sitio se reporta en sinColocar.
 *
 * Pura, igual que planificar(): no toca ficheros ni estado. Las tareas sin
 * hora se pasan tal cual (una tarea de todo el dia no ocupa franja).
 *
 * @param {object} opciones
 * @param {string[]} opciones.ids       Ids de las tareas a mover.
 * @param {Array}  [opciones.tareas]    Todas las tareas conocidas.
 * @param {Array}  [opciones.eventos]   Ocupado (clases y gimnasio).
 * @param {string[]} [opciones.fechasExamen] Su dia y vispera no reciben nada.
 * @param {number} [opciones.horizonteDias]  Cuantos dias mirar (por defecto 30).
 * @param {string} [opciones.zona]      Zona horaria del calendario.
 * @param {number} [opciones.ahora]     Instante de referencia, en ms.
 * @returns {{movidas: Array, sinColocar: Array}}
 */
function moverAlSiguiente(opciones = {}) {
  const {
    ids = [],
    tareas = [],
    eventos = [],
    fechasExamen = [],
    horizonteDias = 30,
    zona = 'Europe/Madrid',
    ahora = Date.now(),
  } = opciones;

  const pedidos = new Set(ids.map((x) => String(x)).filter(Boolean));
  if (!pedidos.size) return { movidas: [], sinColocar: [] };

  const movibles = tareas
    .filter((t) => t && pedidos.has(String(t.id)) && !t.hecha)
    .sort((a, b) => (Number(b.prioridad) || 3) - (Number(a.prioridad) || 3) || (b.duracionMin || 90) - (a.duracionMin || 90));
  if (!movibles.length) return { movidas: [], sinColocar: [] };

  const porId = new Set(movibles.map((t) => t.id));
  const hoy = fechaLocal(ahora, zona);

  // --- Ocupacion por fecha, igual que en reagendarDia() ---------------------
  const ocupado = new Map();
  const anotar = (d, inicio, fin) => {
    if (d < hoy) return;
    if (!ocupado.has(d)) ocupado.set(d, []);
    ocupado.get(d).push({
      inicio: Math.max(VENTANA_INICIO, inicio),
      fin: Math.min(VENTANA_FIN, fin),
    });
  };

  for (const ev of eventos) {
    if (!ev || !Number.isFinite(ev.inicio) || !Number.isFinite(ev.fin)) continue;
    const f0 = fechaLocal(ev.inicio, zona);
    const f1 = fechaLocal(ev.fin, zona);
    for (let f = f0, guardia = 0; f <= f1 && guardia < 400; f = sumarDias(f, 1), guardia++) {
      const desde = f === f0 ? minutosLocales(ev.inicio, zona) : 0;
      const hasta = f === f1 ? minutosLocales(ev.fin, zona) : 24 * 60;
      if (hasta > desde) anotar(f, desde, hasta);
    }
  }

  // Lo que se mueve sale de su dia: solo bloquean las tareas con hora que se
  // quedan donde estan (el lunes destino ya puede tener otras cosas fijas).
  for (const t of tareas) {
    if (!t || porId.has(t.id) || !/^\d{4}-\d{2}-\d{2}$/.test(String(t.fecha)) || !t.hora) continue;
    const dur = Math.max(15, Math.min(1440, Math.round(Number(t.duracionMin) || 90)));
    anotar(t.fecha, aMinutos(t.hora), aMinutos(t.hora) + dur);
  }

  // El dia del examen y su vispera no reciben tareas movidas a mano.
  const prohibidos = new Set(
    fechasExamen
      .filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(String(f)))
      .flatMap((f) => [f, sumarDias(f, -1)]),
  );

  const movidas = [];
  const sinColocar = [];
  for (const tarea of movibles) {
    const dur = Math.max(15, Math.min(480, Math.round(Number(tarea.duracionMin) || 90)));
    let colocada = false;
    for (let salto = 1; salto <= horizonteDias && !colocada; salto++) {
      const dia = sumarDias(tarea.fecha, salto);
      if (prohibidos.has(dia)) continue;
      if (!tarea.hora) {
        // Todo el dia: se pasa sin mas, no ocupa ninguna franja. Basta con que
        // el dia no sea examen ni vispera.
        movidas.push({ id: tarea.id, titulo: tarea.titulo, fecha: dia, hora: null });
        colocada = true;
        break;
      }
      const tramos = ocupado.get(dia) || [];
      const hora = horaConReglas(tarea, dia, tramos, eventos, zona);
      if (hora) {
        anotar(dia, aMinutos(hora), aMinutos(hora) + dur);
        movidas.push({ id: tarea.id, titulo: tarea.titulo, fecha: dia, hora });
        colocada = true;
        break;
      }
    }
    if (!colocada) {
      sinColocar.push({ id: tarea.id, titulo: tarea.titulo });
    }
  }

  return { movidas, sinColocar };
}

const DURACION_MIN = 15;
const DURACION_MAX = 480;

/** ¿Cuenta como estudio para el tope diario? Ni examenes (no se estudian) ni
 *  clases/laboratorios (que ya vienen como eventos y ocupan, no suman estudio). */
function esEstudio(t) {
  return Boolean(t) && t.tipo !== 'examen' && t.tipo !== 'clase' && t.tipo !== 'laboratorio';
}

/**
 * Coloca de golpe todas las tareas pendientes que no tienen hora.
 *
 * A cada tarea sin hora se le busca el primer hueco libre a partir de su propio
 * dia (o de hoy, si ya paso) respetando las mismas reglas que moverAlSiguiente:
 * no pisa clases, gimnasio ni tareas que ya tengan hora, no ocupa la hora
 * previa a la primera clase de la universidad, deja libre el descanso de comer
 * y no pasa del tope de horas al dia.
 *
 * Si `rellenar` es true, ademas rellena con sesiones de estudio nuevas los dias
 * que ya tenian tareas pendientes, hasta el tope diario. Es pura: no toca
 * ficheros ni estado; devuelve lo que hay que colocar y lo que hay que crear.
 *
 * @param {object} opciones
 * @param {Array}  [opciones.tareas]        Todas las tareas conocidas.
 * @param {Array}  [opciones.eventos]       Ocupado (clases y gimnasio), en ms.
 * @param {string[]} [opciones.fechasExamen] Su dia y su vispera no reciben nada.
 * @param {string} [opciones.zona]          Zona horaria del calendario.
 * @param {number} [opciones.ahora]         Instante de referencia, en ms.
 * @param {number} [opciones.horizonteDias] Cuantos dias mirar (por defecto 30).
 * @param {number} [opciones.topeHorasDia]  Tope de estudio al dia (por defecto 3).
 * @param {number} [opciones.minutosSesion] Formato de las sesiones nuevas (90).
 * @param {boolean} [opciones.rellenar]     Generar sesiones hasta el tope.
 * @returns {{colocadas: Array, sinColocar: Array, generadas: Array}}
 */
function colocarPendientes(opciones = {}) {
  const {
    tareas = [],
    eventos = [],
    fechasExamen = [],
    zona = 'Europe/Madrid',
    ahora = Date.now(),
    horizonteDias = 30,
    topeHorasDia = 3,
    minutosSesion = 90,
    rellenar = true,
  } = opciones;

  const hoy = fechaLocal(ahora, zona);
  const diasHorizonte = Math.max(0, Math.round(Number(horizonteDias) || 30));

  // El horizonte se cuenta desde la tarea mas lejana, no desde hoy: las tareas
  // apuntadas de aqui a meses (los repasos de la semilla, sin ir mas lejos) se
  // quedan fuera de la ventana de "hoy + horizonte" y no se coloca ninguna.
  const masLejana = tareas.reduce((max, t) => {
    const f = t && /^\d{4}-\d{2}-\d{2}$/.test(String(t.fecha)) ? String(t.fecha) : null;
    return f && f > max ? f : max;
  }, hoy);
  const limite = sumarDias(masLejana > hoy ? masLejana : hoy, diasHorizonte);

  const tope = Math.max(DURACION_MIN, Math.round((Number(topeHorasDia) || 3) * 60));
  const sesion = Math.max(DURACION_MIN, Math.min(DURACION_MAX, Math.round(Number(minutosSesion) || 90)));

  // --- Ocupacion y estudio ya comprometido por fecha, en minutos ------------
  const ocupado = new Map();
  const estudio = new Map();
  const anotar = (d, inicio, fin) => {
    if (d < hoy || d > limite) return;
    if (!ocupado.has(d)) ocupado.set(d, []);
    ocupado.get(d).push({
      inicio: Math.max(VENTANA_INICIO, inicio),
      fin: Math.min(VENTANA_FIN, fin),
    });
  };

  for (const ev of eventos) {
    if (!ev || !Number.isFinite(ev.inicio) || !Number.isFinite(ev.fin)) continue;
    const f0 = fechaLocal(ev.inicio, zona);
    const f1 = fechaLocal(ev.fin, zona);
    for (let f = f0, guardia = 0; f <= f1 && guardia < 400; f = sumarDias(f, 1), guardia++) {
      const desde = f === f0 ? minutosLocales(ev.inicio, zona) : 0;
      const hasta = f === f1 ? minutosLocales(ev.fin, zona) : 24 * 60;
      if (hasta > desde) anotar(f, desde, hasta);
    }
  }

  for (const t of tareas) {
    if (!t || !t.hora || !/^\d{4}-\d{2}-\d{2}$/.test(String(t.fecha))) continue;
    const dur = Math.max(DURACION_MIN, Math.min(1440, Math.round(Number(t.duracionMin) || 90)));
    anotar(t.fecha, aMinutos(t.hora), aMinutos(t.hora) + dur);
    if (esEstudio(t)) estudio.set(t.fecha, (estudio.get(t.fecha) || 0) + dur);
  }

  const prohibidos = new Set(
    fechasExamen
      .filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(String(f)))
      .flatMap((f) => [f, sumarDias(f, -1)]),
  );

  const cabeDia = (d, dur) => {
    const usado = estudio.get(d) || 0;
    // Una tarea mas larga que el tope solo cabe si el dia esta vacio: no se
    // puede partir, y dejarla sin colocar seria peor que pasarse ese dia.
    return usado === 0 ? dur <= Math.max(tope, dur) : usado + dur <= tope;
  };

  // --- Tareas pendientes sin hora: se les busca hueco ----------------------
  // Las del panel de asignaturas esperan a que las coloques a mano: no las
  // aparta el boton "Colocar pendientes".
  const movibles = tareas
    .filter((t) => t && !t.hecha && t.tipo !== 'examen' && !t.hora && !t.enPanel)
    .sort(
      (a, b) =>
        String(a.fecha || '').localeCompare(String(b.fecha || '')) ||
        (Number(b.prioridad) || 3) - (Number(a.prioridad) || 3) ||
        (b.duracionMin || 90) - (a.duracionMin || 90),
    );

  const colocadas = [];
  const sinColocar = [];
  const diasColocados = new Set();

  for (const t of movibles) {
    const dur = Math.max(DURACION_MIN, Math.min(DURACION_MAX, Math.round(Number(t.duracionMin) || sesion)));
    const desde = /^\d{4}-\d{2}-\d{2}$/.test(String(t.fecha)) && t.fecha > hoy ? t.fecha : hoy;
    let puesta = null;
    for (let salto = 0; salto <= horizonteDias && !puesta; salto++) {
      const d = sumarDias(desde, salto);
      if (d > limite || prohibidos.has(d) || !cabeDia(d, dur)) continue;
      const hueco = primerHuecoConReglas(dur, d, ocupado.get(d) || [], eventos, zona);
      if (!hueco) continue;
      colocadas.push({ id: t.id, titulo: t.titulo, fecha: d, hora: hueco.hora, desde: t.fecha || null });
      if (!ocupado.has(d)) ocupado.set(d, []);
      ocupado.get(d).push({ inicio: hueco.inicio, fin: hueco.fin });
      estudio.set(d, (estudio.get(d) || 0) + dur);
      diasColocados.add(d);
      puesta = hueco;
    }
    if (!puesta) sinColocar.push({ id: t.id, titulo: t.titulo });
  }

  // --- Sesiones de estudio nuevas hasta el tope, en los dias que ya tienen
  // trabajo. Solo en esos dias para no llenar semanas enteras de tarjetas.
  const generadas = [];
  if (rellenar) {
    const diasTrabajo = new Set(diasColocados);
    for (const t of tareas) {
      if (!t || t.hecha || t.tipo === 'examen') continue;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(t.fecha))) continue;
      if (t.fecha >= hoy && t.fecha <= limite) diasTrabajo.add(t.fecha);
    }
    for (const d of [...diasTrabajo].sort()) {
      if (prohibidos.has(d)) continue;
      const ref = tareas.find((t) => t && t.fecha === d && t.tipo !== 'examen' && t.asignaturaId) || null;
      while ((estudio.get(d) || 0) + sesion <= tope) {
        const hueco = primerHuecoConReglas(sesion, d, ocupado.get(d) || [], eventos, zona);
        if (!hueco) break;
        generadas.push({ fecha: d, hora: hueco.hora, duracionMin: sesion, asignaturaId: ref ? ref.asignaturaId : null });
        if (!ocupado.has(d)) ocupado.set(d, []);
        ocupado.get(d).push({ inicio: hueco.inicio, fin: hueco.fin });
        estudio.set(d, (estudio.get(d) || 0) + sesion);
      }
    }
  }

  return { colocadas, sinColocar, generadas };
}

/** Lunes de la semana a la que pertenece `clave` (AAAA-MM-DD). */
function lunesDe(clave) {
  return sumarDias(clave, -(diaSemana(clave) - 1));
}

/** Peso de carga por dia de la semana (lunes..domingo). Entre semana mas y el
 *  fin de semana ligero: el plan busca dejar descanso y vida fuera. */
const PESO_DIA = [1.15, 1.2, 1.05, 1.2, 1.0, 0.5, 0.35];

/** Ruido determinista en 0,85..1,15 a partir de una clave. Reparte de forma
 *  irregular (cada semana y cada dia cargan distinto) pero estable: repetir el
 *  plan sin cambios da exactamente el mismo resultado. */
function ruidoPlan(clave) {
  let h = 2166136261;
  for (let i = 0; i < clave.length; i++) {
    h ^= clave.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 0.85 + ((h >>> 0) / 4294967296) * 0.3;
}

/**
 * Reparte `total` minutos entre los dias segun `pesos`, en enteros que suman
 * exactamente `total` (metodo del resto mayor, para no perder ni ganar minutos).
 */
function repartirPorPesos(total, pesos) {
  const suma = pesos.reduce((a, b) => a + b, 0) || 1;
  const brutos = pesos.map((p) => (total * p) / suma);
  const base = brutos.map((x) => Math.floor(x));
  let resto = total - base.reduce((a, b) => a + b, 0);
  const orden = brutos
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < orden.length && resto > 0; k++, resto--) base[orden[k].i]++;
  return base;
}

/**
 * Plan de estudio semana a semana.
 *
 * Para que cada semana llegue a `metaHorasSemana` horas CONTANDO las clases, no
 * solo el estudio: a cada semana se le calcula lo que aportan sus clases y se
 * generan las sesiones de estudio que faltan hasta la meta. Cubre de la semana
 * de hoy a la semana del ultimo examen (`hasta`). El reparto es irregular
 * (cada dia y cada semana cargan distinto) y el fin de semana va ligero para
 * dejar descanso. Respeta las mismas reglas que el resto del planificador: no
 * pisa clases, gimnasio ni tareas con hora, no ocupa la hora previa a la
 * primera clase, deja libre el descanso de comer, no toca el dia del examen ni
 * su vispera y no pasa del tope diario.
 *
 * Es una funcion pura: no lee ficheros ni toca el estado.
 *
 * @param {object} opciones
 * @param {number} [opciones.ahora]            Instante de referencia, en ms.
 * @param {string} [opciones.zona]             Zona horaria del calendario.
 * @param {number} opciones.metaHorasSemana    Horas objetivo por semana (clases + estudio).
 * @param {string} [opciones.hasta]            Ultimo dia del plan (AAAA-MM-DD); por defecto, el ultimo examen.
 * @param {string[]} [opciones.fechasExamen]   Fechas con examen.
 * @param {Array}  [opciones.eventos]          Clases, laboratorios y gimnasio (ms).
 * @param {Array}  [opciones.tareas]           Tareas conocidas: [{ fecha, hora, duracionMin, tipo }].
 * @param {number} [opciones.minutosSesion]    Formato de las sesiones nuevas (90).
 * @param {number} [opciones.topeHorasDia]     Tope de estudio al dia (por defecto 5).
 * @returns {{sesiones: Array, semanas: Array, metaHorasSemana: number, desde: string, hasta: string}}
 */
function planificarSemanas(opciones = {}) {
  const {
    ahora = Date.now(),
    zona = 'Europe/Madrid',
    eventos = [],
    tareas = [],
    fechasExamen = [],
    minutosSesion = 90,
    topeHorasDia = 5,
  } = opciones;

  const metaHoras = Number(opciones.metaHorasSemana);
  if (!Number.isFinite(metaHoras) || metaHoras <= 0) throw new Error('Indica la meta de horas semanales');
  const sesion = Math.max(DURACION_MIN, Math.min(DURACION_MAX, Math.round(Number(minutosSesion) || 90)));
  const tope = Math.max(sesion, Math.round((Number(topeHorasDia) || 5) * 60));
  const objetivo = Math.round(metaHoras * 60);

  const hoy = fechaLocal(ahora, zona);
  const examenes = fechasExamen.filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(String(f)));

  let hasta = opciones.hasta;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(hasta))) {
    const futuros = examenes.filter((f) => f >= hoy).sort();
    if (!futuros.length) throw new Error('No hay ningun examen proximo para fijar el final del plan');
    hasta = futuros[futuros.length - 1];
  }
  if (hasta < hoy) throw new Error('La fecha final del plan ya ha pasado');

  // Semanas de lunes a domingo, de la de hoy a la del ultimo examen.
  const desde = lunesDe(hoy);
  const ultimaSemana = lunesDe(hasta);
  const luneses = [];
  for (let l = desde, guardia = 0; l <= ultimaSemana && guardia < 260; l = sumarDias(l, 7), guardia++) {
    luneses.push(l);
  }

  // --- Ocupacion (eventos + tareas con hora), limitada a [hoy, hasta] --------
  const ocupado = new Map();
  const anotar = (d, inicio, fin) => {
    if (d < hoy || d > hasta) return;
    if (!ocupado.has(d)) ocupado.set(d, []);
    ocupado.get(d).push({
      inicio: Math.max(VENTANA_INICIO, inicio),
      fin: Math.min(VENTANA_FIN, fin),
    });
  };

  for (const ev of eventos) {
    if (!ev || !Number.isFinite(ev.inicio) || !Number.isFinite(ev.fin)) continue;
    const f0 = fechaLocal(ev.inicio, zona);
    const f1 = fechaLocal(ev.fin, zona);
    for (let f = f0, guardia = 0; f <= f1 && guardia < 400; f = sumarDias(f, 1), guardia++) {
      const d1 = f === f0 ? minutosLocales(ev.inicio, zona) : 0;
      const d2 = f === f1 ? minutosLocales(ev.fin, zona) : 24 * 60;
      if (d2 > d1) anotar(f, d1, d2);
    }
  }

  // Minutos de estudio ya comprometidos por dia (tareas con hora de tipo estudio).
  // Las sesiones del propio plan (planSemanal) no cuentan: se van a sustituir,
  // asi que recalcular da siempre el mismo resultado en vez de ir a menos.
  const estudioDia = new Map();
  for (const t of tareas) {
    if (!t || t.planSemanal || !t.hora || !esEstudio(t)) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(t.fecha))) continue;
    if (t.fecha < hoy || t.fecha > hasta) continue;
    const dur = Math.max(DURACION_MIN, Math.min(1440, Math.round(Number(t.duracionMin) || sesion)));
    anotar(t.fecha, aMinutos(t.hora), aMinutos(t.hora) + dur);
    estudioDia.set(t.fecha, (estudioDia.get(t.fecha) || 0) + dur);
  }

  const prohibidos = new Set(examenes.flatMap((f) => [f, sumarDias(f, -1)]));

  // Asignaturas de interes para repartir: primero las que tienen examen en el
  // horizonte (por orden de examen) y, si no, las que dan clase. Cada sesion
  // coge una, rotando, para que no se mezclen dos asignaturas en la misma.
  const asignaturasInteres = [];
  {
    const vistas = new Set();
    const conExamen = tareas
      .filter((t) => t && t.tipo === 'examen' && t.asignaturaId && /^\d{4}-\d{2}-\d{2}$/.test(String(t.fecha)) && t.fecha >= hoy && t.fecha <= hasta)
      .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
    for (const e of conExamen) {
      if (!vistas.has(e.asignaturaId)) {
        vistas.add(e.asignaturaId);
        asignaturasInteres.push(e.asignaturaId);
      }
    }
    if (!asignaturasInteres.length) {
      for (const ev of eventos) {
        if (!ev || !ev.asignaturaId || vistas.has(ev.asignaturaId)) continue;
        vistas.add(ev.asignaturaId);
        asignaturasInteres.push(ev.asignaturaId);
      }
    }
  }
  let turno = 0;
  const siguienteAsignatura = () => {
    if (!asignaturasInteres.length) return null;
    return asignaturasInteres[turno++ % asignaturasInteres.length];
  };

  // --- Reparto por semana ----------------------------------------------------
  const sesiones = [];
  const semanas = [];

  for (const lunes of luneses) {
    const dias = [];
    for (let i = 0; i < 7; i++) dias.push(sumarDias(lunes, i));

    // Lo que aportan las clases de esta semana, dentro del plan.
    let claseMin = 0;
    for (const ev of eventos) {
      if (!ev || (ev.tipo !== 'clase' && ev.tipo !== 'laboratorio')) continue;
      if (!Number.isFinite(ev.inicio) || !Number.isFinite(ev.fin)) continue;
      const fd = fechaLocal(ev.inicio, zona);
      if (fd < hoy || fd > hasta || !dias.includes(fd)) continue;
      claseMin += Math.max(0, Math.round((ev.fin - ev.inicio) / 60000));
    }

    let yaEstudio = 0;
    for (const d of dias) yaEstudio += estudioDia.get(d) || 0;

    const disponibles = dias.filter((d) => d >= hoy && d <= hasta && !prohibidos.has(d));
    const sinClase = claseMin === 0;

    let objetivoSemana;
    let faltan;
    let colocadas = 0;

    if (sinClase) {
      // Semana sin clase: 2 h por la tarde cada dia, una asignatura por sesion.
      objetivoSemana = SIN_CLASE_MIN * disponibles.length;
      faltan = objetivoSemana;
      for (const d of disponibles) {
        if ((estudioDia.get(d) || 0) >= SIN_CLASE_MIN) continue;
        const hueco = primerHuecoConReglas(SIN_CLASE_MIN, d, ocupado.get(d) || [], eventos, zona, null, TARDE_INICIO, VENTANA_FIN);
        if (!hueco) continue;
        sesiones.push({ fecha: d, hora: hueco.hora, duracionMin: SIN_CLASE_MIN, asignaturaId: siguienteAsignatura() });
        if (!ocupado.has(d)) ocupado.set(d, []);
        ocupado.get(d).push({ inicio: hueco.inicio, fin: hueco.fin });
        estudioDia.set(d, (estudioDia.get(d) || 0) + SIN_CLASE_MIN);
        colocadas += SIN_CLASE_MIN;
      }
    } else {
      objetivoSemana = objetivo;
      faltan = Math.max(0, objetivo - claseMin - yaEstudio);
      const pesos = dias.map((d) => PESO_DIA[diaSemana(d) - 1] * ruidoPlan(`${d}|plan`));
      const cuotas = repartirPorPesos(faltan, pesos);

      let carry = 0;
      for (let i = 0; i < 7; i++) {
        const d = dias[i];
        const objetivoDia = cuotas[i] + carry;
        let puesto = 0;
        if (d >= hoy && d <= hasta && !prohibidos.has(d)) {
          // Los domingos solo se estudia por la tarde (manana libre).
          const desde = diaSemana(d) === 7 ? TARDE_INICIO : VENTANA_INICIO;
          while (puesto + sesion <= objetivoDia) {
            const usado = (estudioDia.get(d) || 0) + puesto;
            if (usado + sesion > tope) break;
            const hueco = primerHuecoConReglas(sesion, d, ocupado.get(d) || [], eventos, zona, null, desde, VENTANA_FIN);
            if (!hueco) break;
            sesiones.push({ fecha: d, hora: hueco.hora, duracionMin: sesion, asignaturaId: siguienteAsignatura() });
            if (!ocupado.has(d)) ocupado.set(d, []);
            ocupado.get(d).push({ inicio: hueco.inicio, fin: hueco.fin });
            puesto += sesion;
          }
        }
        carry = objetivoDia - puesto;
        colocadas += puesto;
      }
    }

    semanas.push({
      lunes,
      sinClase,
      minutosClase: claseMin,
      minutosEstudioYa: yaEstudio,
      minutosObjetivo: objetivoSemana,
      minutosFaltan: faltan,
      minutosColocados: colocadas,
      alcanzada: faltan - colocadas < (sinClase ? SIN_CLASE_MIN : sesion),
    });
  }

  return { sesiones, semanas, metaHorasSemana: metaHoras, desde, hasta };
}

module.exports = {
  planificar,
  planificarSemanas,
  reagendarDia,
  moverAlSiguiente,
  colocarPendientes,
  huecosLibres,
  minutosLibres,
  aMinutos,
  aHora,
  diaSemana,
  primeraClaseDe,
  quedaHuecoComida,
  horaConReglas,
  primerHuecoConReglas,
  VENTANA_INICIO,
  VENTANA_FIN,
  TARDE_INICIO,
  SIN_CLASE_MIN,
};
