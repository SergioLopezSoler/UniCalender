'use strict';

// Parser iCalendar (RFC 5545) sin dependencias externas.
// Cubre lo que necesitan los feeds que usamos: VTIMEZONE, VEVENT, DTSTART con
// TZID o UTC o VALUE=DATE, RRULE con FREQ=DAILY/WEEKLY/MONTHLY/YEARLY,
// INTERVAL, COUNT, UNTIL y BYDAY.

const MAX_OCURRENCIAS = 2000;
const MAX_PASOS = 20000;

const DIAS_SEMANA = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

/** Despliega las líneas: RFC 5545 dice que una línea que empieza por espacio o tabulador
 *  es la continuación de la anterior. Sin esto, las LOCATION largas se parten y el
 *  parser lee basura. */
function desplegar(texto) {
  const normalizado = texto.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const salida = [];
  for (const linea of normalizado.split('\n')) {
    if ((linea.startsWith(' ') || linea.startsWith('\t')) && salida.length > 0) {
      salida[salida.length - 1] += linea.slice(1);
    } else {
      salida.push(linea);
    }
  }
  return salida.filter((l) => l.trim() !== '');
}

/** Devuelve {nombre, params, valor} de una línea de contenido iCal. */
function parseLinea(linea) {
  let comillas = false;
  let corte = -1;
  for (let i = 0; i < linea.length; i++) {
    const c = linea[i];
    if (c === '"') comillas = !comillas;
    else if (c === ':' && !comillas) {
      corte = i;
      break;
    }
  }
  if (corte === -1) return { nombre: linea.toUpperCase(), params: {}, valor: '' };
  const cabeza = linea.slice(0, corte);
  const valor = linea.slice(corte + 1);
  const trozos = cabeza.split(';');
  const nombre = trozos[0].toUpperCase();
  const params = {};
  for (const trozo of trozos.slice(1)) {
    const eq = trozo.indexOf('=');
    if (eq === -1) continue;
    params[trozo.slice(0, eq).toUpperCase()] = trozo.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { nombre, params, valor };
}

/** Desescapa los valores de texto de iCal. */
function desescapar(valor) {
  return valor
    .replace(/\\n/gi, ' ')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

/** Desplaza una fecha UTC los milisegundos necesarios para que la hora de reloj en
 *  la zona indicada sea la misma. Se usa el truco de dos pasadas porque el offset
 *  depende del propio instante (verano/invierno). */
function offsetZona(msUtc, zona) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: zona,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const partes = {};
  for (const p of dtf.formatToParts(new Date(msUtc))) partes[p.type] = p.value;
  let hora = Number(partes.hour);
  if (hora === 24) hora = 0;
  const comoUtc = Date.UTC(
    Number(partes.year),
    Number(partes.month) - 1,
    Number(partes.day),
    hora,
    Number(partes.minute),
    Number(partes.second),
  );
  return comoUtc - msUtc;
}

/** Convierte una fecha/hora "de reloj" de una zona concreta al instante UTC. */
function zonificadaAUtc({ anio, mes, dia, hora = 0, minuto = 0, segundo = 0 }, zona) {
  const ingenua = Date.UTC(anio, mes - 1, dia, hora, minuto, segundo);
  let instante = ingenua - offsetZona(ingenua, zona);
  instante = ingenua - offsetZona(instante, zona);
  return instante;
}

/** Lee un valor de fecha iCal. Devuelve {ms, fecha, flotante} en ms UTC. */
function parseFecha(valor, params, zonaPorDefecto) {
  const soloFecha = params.VALUE === 'DATE' || /^\d{8}$/.test(valor);
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(valor);
  if (!m) return null;
  const [, anio, mes, dia, hora = '0', minuto = '0', segundo = '0', zulu] = m;
  const base = {
    anio: Number(anio),
    mes: Number(mes),
    dia: Number(dia),
    hora: Number(hora),
    minuto: Number(minuto),
    segundo: Number(segundo),
  };
  if (zulu === 'Z') {
    return { ms: Date.UTC(base.anio, base.mes - 1, base.dia, base.hora, base.minuto, base.segundo), fecha: true, flotante: false };
  }
  if (soloFecha) {
    return { ms: zonificadaAUtc({ ...base, hora: 0, minuto: 0, segundo: 0 }, zonaPorDefecto), fecha: true, flotante: true };
  }
  const zona = params.TZID || zonaPorDefecto;
  return { ms: zonificadaAUtc(base, zona), fecha: false, flotante: true };
}

const DIA_MS = 86400000;

function parseRRule(valor) {
  const regla = {};
  for (const parte of valor.split(';')) {
    const eq = parte.indexOf('=');
    if (eq === -1) continue;
    regla[parte.slice(0, eq).toUpperCase()] = parte.slice(eq + 1).toUpperCase();
  }
  return regla;
}

function sumarMeses({ anio, mes, dia }, meses) {
  const total = anio * 12 + (mes - 1) + meses;
  const nuevoAnio = Math.floor(total / 12);
  const nuevoMes = (total % 12) + 1;
  const ultimoDia = new Date(Date.UTC(nuevoAnio, nuevoMes, 0)).getUTCDate();
  return { anio: nuevoAnio, mes: nuevoMes, dia: Math.min(dia, ultimoDia) };
}

function sumarDias({ anio, mes, dia }, dias) {
  const base = Date.UTC(anio, mes - 1, dia) + dias * DIA_MS;
  const d = new Date(base);
  return { anio: d.getUTCFullYear(), mes: d.getUTCMonth() + 1, dia: d.getUTCDate() };
}

/** Descompone un instante UTC en fecha/hora civil dentro de una zona. */
function utcACivil(msUtc, zona) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: zona,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const p = {};
  for (const parte of dtf.formatToParts(new Date(msUtc))) p[parte.type] = parte.value;
  let hora = Number(p.hour);
  if (hora === 24) hora = 0;
  return {
    anio: Number(p.year),
    mes: Number(p.month),
    dia: Number(p.day),
    hora,
    minuto: Number(p.minute),
    segundo: Number(p.second),
    diaSemana: new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day))).getUTCDay(),
  };
}

/** Lee los VEVENT de un texto iCal, expandiendo RRULE dentro de la ventana dada. */
function leerEventos(texto, opciones = {}) {
  const zona = opciones.zona || 'Europe/Madrid';
  const desdeMs = opciones.desdeMs ?? Date.now() - 30 * DIA_MS;
  const hastaMs = opciones.hastaMs ?? Date.now() + 365 * DIA_MS;
  const lineas = desplegar(texto);

  const eventos = [];
  let enEvento = false;
  let actual = null;
  let enTimezone = false;

  for (const linea of lineas) {
    const mayus = linea.toUpperCase();
    if (mayus.startsWith('BEGIN:VTIMEZONE')) {
      enTimezone = true;
      continue;
    }
    if (mayus.startsWith('END:VTIMEZONE')) {
      enTimezone = false;
      continue;
    }
    if (enTimezone) continue;

    if (mayus.startsWith('BEGIN:VEVENT')) {
      enEvento = true;
      actual = {};
      continue;
    }
    if (mayus.startsWith('END:VEVENT')) {
      if (actual) expandirEvento(actual, eventos, { desdeMs, hastaMs, zona });
      enEvento = false;
      actual = null;
      continue;
    }
    if (!enEvento) continue;

    const { nombre, params, valor } = parseLinea(linea);
    switch (nombre) {
      case 'UID': actual.uid = valor; break;
      case 'SUMMARY': actual.titulo = desescapar(valor); break;
      case 'LOCATION': actual.lugar = desescapar(valor); break;
      case 'DESCRIPTION': actual.descripcion = desescapar(valor); break;
      case 'DTSTART': actual.inicio = parseFecha(valor, params, zona); break;
      case 'DTEND': actual.fin = parseFecha(valor, params, zona); break;
      case 'DURATION': actual.duracion = valor; break;
      case 'RRULE': actual.rrule = parseRRule(valor); break;
      case 'RECURRENCE-ID': actual.recurrenceId = parseFecha(valor, params, zona); break;
      case 'STATUS': actual.estado = valor.toUpperCase(); break;
      default: break;
    }
  }

  return eventos;
}

function duracionPorDefecto(evento, zona) {
  if (evento.fin) return Math.max(evento.fin.ms - evento.inicio.ms, 0);
  if (evento.inicio.fecha) return DIA_MS;
  return (evento.duracion === undefined ? null : parseDuracion(evento.duracion)) ?? 3600000;
}

function parseDuracion(valor) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(valor.trim());
  if (!m) return null;
  const signo = m[1] === '-' ? -1 : 1;
  const semanas = Number(m[2] || 0);
  const dias = Number(m[3] || 0);
  const horas = Number(m[4] || 0);
  const minutos = Number(m[5] || 0);
  const segundos = Number(m[6] || 0);
  return signo * (((semanas * 7 + dias) * 24 + horas) * 3600 + minutos * 60 + segundos) * 1000;
}

function expandirEvento(evento, salida, { desdeMs, hastaMs, zona }) {
  if (!evento.inicio) return;
  if (evento.estado === 'CANCELLED') return;

  const duracion = duracionPorDefecto(evento, zona);
  const inicioUtc = evento.inicio.ms;
  const civil = utcACivil(inicioUtc, zona);

  const emitir = (msInicio) => {
    const msFin = msInicio + duracion;
    if (msFin < desdeMs || msInicio > hastaMs) return;
    salida.push({
      uid: evento.uid || `${msInicio}`,
      titulo: evento.titulo || '(sin título)',
      lugar: evento.lugar || '',
      descripcion: evento.descripcion || '',
      inicio: msInicio,
      fin: msFin,
      todoElDia: Boolean(evento.inicio.fecha),
      recurrente: Boolean(evento.rrule),
    });
  };

  if (!evento.rrule) {
    emitir(inicioUtc);
    return;
  }

  const regla = evento.rrule;
  const frecuencia = regla.FREQ;
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(frecuencia)) {
    emitir(inicioUtc);
    return;
  }
  const intervalo = Math.max(1, Number(regla.INTERVAL || 1));
  const limite = regla.UNTIL ? parseFecha(regla.UNTIL, {}, zona)?.ms ?? Infinity : Infinity;
  const maximo = regla.COUNT ? Number(regla.COUNT) : Infinity;

  const byDay = (regla.BYDAY || '')
    .split(',')
    .map((d) => d.trim())
    .filter((d) => d in DIAS_SEMANA)
    .map((d) => ({ pos: Number(d.replace(/\D/g, '')) || 0, dia: DIAS_SEMANA[d] }));
  // Orden ascendente: el corte por UNTIL/fin de ventana dentro del bucle de días
  // solo es correcto si los días van de menor a mayor.
  const diasSemana = byDay.length > 0 ? [...new Set(byDay.map((d) => d.dia))].sort((a, b) => a - b) : [civil.diaSemana];

  let emitidas = 0;
  let pasos = 0;

  if (frecuencia === 'WEEKLY') {
    // weekStart: el lunes de la semana del DTSTART.
    const desplazamientoLunes = (civil.diaSemana + 6) % 7;
    const base = sumarDias(civil, -desplazamientoLunes);
    for (let semana = 0; ; semana += intervalo) {
      if (++pasos > MAX_PASOS) break;
      const lunesSemana = sumarDias(base, semana * 7);
      if (zonificadaAUtc({ ...lunesSemana, hora: civil.hora, minuto: civil.minuto, segundo: civil.segundo }, zona) > limite) break;
      for (const dia of diasSemana) {
        // `dia` va de 0 (domingo) a 6 (sabado) y la base ya es el lunes de esa
        // semana, asi que el desplazamiento es dia - 1.
        const fecha = sumarDias(lunesSemana, dia - 1);
        const ms = zonificadaAUtc({ ...fecha, hora: civil.hora, minuto: civil.minuto, segundo: civil.segundo }, zona);
        if (ms < inicioUtc) continue;
        if (ms > limite) break;
        emitidas++;
        if (emitidas > maximo) return;
        if (emitidas > MAX_OCURRENCIAS) return;
        emitir(ms);
      }
      if (zonificadaAUtc({ ...sumarDias(lunesSemana, 7), hora: civil.hora, minuto: civil.minuto, segundo: civil.segundo }, zona) > hastaMs) break;
    }
    return;
  }

  // DAILY / MONTHLY / YEARLY: se avanza de periodo en periodo.
  let cursor = { anio: civil.anio, mes: civil.mes, dia: civil.dia };
  for (let i = 0; ; i++) {
    if (++pasos > MAX_PASOS) break;
    let fecha;
    if (frecuencia === 'DAILY') fecha = sumarDias(cursor, i * intervalo);
    else if (frecuencia === 'MONTHLY') fecha = sumarMeses(cursor, i * intervalo);
    else {
      const desplazado = sumarMeses({ anio: civil.anio, mes: civil.mes, dia: civil.dia }, i * intervalo * 12);
      fecha = desplazado;
    }

    const ms = zonificadaAUtc({ ...fecha, hora: civil.hora, minuto: civil.minuto, segundo: civil.segundo }, zona);
    if (ms > limite) break;
    if (ms > hastaMs) break;
    if (ms >= inicioUtc) {
      emitidas++;
      if (emitidas > maximo) return;
      if (emitidas > MAX_OCURRENCIAS) return;
      emitir(ms);
    }
  }
}

module.exports = {
  leerEventos,
  desplegar,
  parseLinea,
  desescapar,
  parseFecha,
  parseRRule,
  utcACivil,
  zonificadaAUtc,
  offsetZona,
  parseDuracion,
  DIA_MS,
};
