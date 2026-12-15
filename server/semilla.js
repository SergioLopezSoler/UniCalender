'use strict';

const { utcACivil, DIA_MS } = require('./ical');

const DIAS_SEMANA_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** Fecha civil YYYY-MM-DD de un instante, en la zona del calendario. */
function fechaLocal(ms, zona) {
  const c = utcACivil(ms, zona);
  return `${c.anio}-${String(c.mes).padStart(2, '0')}-${String(c.dia).padStart(2, '0')}`;
}

function diaSemanaDeFecha(fecha) {
  const [a, m, d] = fecha.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d)).getUTCDay();
}

function sumarDiasAFecha(fecha, dias) {
  const [a, m, d] = fecha.split('-').map(Number);
  const t = new Date(Date.UTC(a, m - 1, d) + dias * DIA_MS);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

/** Lunes de la semana a la que pertenece una fecha. */
function lunesDe(fecha) {
  const dow = diaSemanaDeFecha(fecha);
  const delta = dow === 0 ? -6 : 1 - dow;
  return sumarDiasAFecha(fecha, delta);
}

/**
 * Genera la semillla a partir del horario real ya descargado. No inventa
 * asignaturas ni fechas: solo agrupa lo que hay en el feed.
 *
 *  - un objetivo por asignatura, con fecha fin = último evento del feed
 *  - "Preparar clase de X": el día antes de su primera clase, 10 semanas
 *  - "Repaso de X": al día siguiente de la primera clase de cada semana
 *  - "Repaso semanal de X": cada domingo, 10 semanas
 *
 * Ya NO se generan "Asistir a clase de X" ni "Ir al laboratorio de X": la
 * asistencia se lleva dentro del propio bloque de la clase, que es donde se
 * pincha para decir si has ido o no. Duplicarlo en una tarea aparte solo
 * ocupaba espacio.
 */
const SEMANAS_REPASO = 10;
const SEMANAS_REPASO_SIGUIENTE_DIA = 6;

function construirSemilla(eventos, config, ahora = Date.now()) {
  const zona = config.zona;
  const hoy = fechaLocal(ahora, zona);
  const porAsignatura = new Map();

  for (const ev of eventos) {
    if (ev.fuente !== 'ual' || !ev.asignaturaId) continue;
    if (!porAsignatura.has(ev.asignaturaId)) porAsignatura.set(ev.asignaturaId, []);
    porAsignatura.get(ev.asignaturaId).push(ev);
  }

  const objetivos = [];
  const tareas = [];
  const resumen = [];

  for (const asignatura of config.asignaturas) {
    if (!asignatura.activa) continue;
    const suyos = (porAsignatura.get(asignatura.id) || []).sort((a, b) => a.inicio - b.inicio);
    if (suyos.length === 0) {
      resumen.push({ asignatura: asignatura.nombre, eventos: 0, tareas: 0, aviso: 'sin eventos en el feed' });
      continue;
    }

    const ultimo = fechaLocal(suyos[suyos.length - 1].inicio, zona);
    const objetivo = {
      titulo: `Aprobar ${asignatura.nombre}`,
      asignaturaId: asignatura.id,
      fin: ultimo,
      notas: `Última clase del feed: ${ultimo}. Los exámenes todavía no están metidos: añádelos como tareas tipo "Examen".`,
    };
    objetivos.push(objetivo);

    // Primera clase de cada semana, para colgar el "preparar clase" del día anterior.
    const semanas = new Map();
    for (const ev of suyos) {
      const fecha = fechaLocal(ev.inicio, zona);
      const semana = lunesDe(fecha);
      if (!semanas.has(semana)) semanas.set(semana, []);
      semanas.get(semana).push(ev);
    }

    // El repaso del dia siguiente solo se siembra a unas semanas vista: metido en
    // las 10 semanas del resto serian cientos de tarjetas que solo molestan.
    const estaSemana = lunesDe(hoy);
    const semanasRepaso = new Set();
    for (let i = 0; i < SEMANAS_REPASO_SIGUIENTE_DIA; i++) {
      semanasRepaso.add(sumarDiasAFecha(estaSemana, i * 7));
    }

    let creadas = 0;
    for (const [semana, clases] of [...semanas.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      // La semana solo se descarta si ya ha terminado entera (su domingo es
      // anterior a hoy). Comparar el lunes con la fecha rompe martes-domingo:
      // se perderian el "Preparar clase" de una clase de manana y el "Repaso"
      // de la de ayer, que es justo lo que toca hoy.
      if (sumarDiasAFecha(semana, 6) < hoy) continue;
      const primera = [...clases].sort((a, b) => a.inicio - b.inicio)[0];
      const diaClase = fechaLocal(primera.inicio, zona);
      const elDiaAntes = sumarDiasAFecha(diaClase, -1);
      if (elDiaAntes >= hoy) {
        tareas.push({
          titulo: `Preparar clase de ${asignatura.corto}`,
          tipo: 'lectura',
          asignaturaId: asignatura.id,
          fecha: elDiaAntes,
          notas: `Clase el ${diaClase} a las ${horaDe(primera.inicio, zona)} en ${lugarDe(primera)}`,
        });
        creadas++;
      }

      // Al dia siguiente de esa clase: repaso de lo visto. Sin hora, para que
      // se pueda arrastrar al hueco que te venga bien.
      const alDiaSiguiente = sumarDiasAFecha(diaClase, 1);
      if (alDiaSiguiente >= hoy && semanasRepaso.has(semana)) {
        tareas.push({
          titulo: `Repaso de ${asignatura.corto}`,
          tipo: 'repaso',
          asignaturaId: asignatura.id,
          fecha: alDiaSiguiente,
          duracionMin: 60,
          notas: `Repaso de la clase del ${diaClase} (${lugarDe(primera)}). Arrástralo al calendario cuando sepas cuándo.`,
        });
        creadas++;
      }
    }

    // Repaso dominical de lo dado ESA semana: solo en semanas donde la
    // asignatura imparte clase, así las del segundo cuatrimestre no reciben
    // repasos cuando aún no han empezado (ni al revés al re-sembrar en el
    // segundo: sus semanas ya han pasado). Además se corta en el mismo
    // horizonte calendario, así una asignatura que empieza en el otro
    // cuatrimestre no se siembra con fechas de meses sin clase.
    const tope = sumarDiasAFecha(estaSemana, SEMANAS_REPASO * 7);
    let sembrados = 0;
    for (const [semana, clases] of [...semanas.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (semana >= tope) break;
      if (semana < estaSemana) continue;
      const domingo = sumarDiasAFecha(semana, 6);
      if (domingo < hoy) continue;
      tareas.push({
        titulo: `Repaso semanal de ${asignatura.corto}`,
        tipo: 'repaso',
        asignaturaId: asignatura.id,
        fecha: domingo,
        notas: `Repasa lo visto esta semana (${clases.length} clases de ${asignatura.nombre}) y apunta lo que no hayas entendido.`,
      });
      creadas++;
      sembrados++;
    }

    // Aquí ya no se siembra "Asistir a clase de X": la asistencia se marca
    // pinchando el bloque de la clase en el calendario.

    resumen.push({ asignatura: asignatura.nombre, eventos: suyos.length, tareas: creadas });
  }

  return { objetivos, tareas, resumen };
}

/**
 * Tarjeta de estudio de un examen, el día antes de celebrarse.
 *
 * Solo se generan para exámenes: el feed de la UAL no trae eventos de examen,
 * así que salen de las tareas que hayas apuntado a mano. La tarjeta va sin hora
 * para que la arrastres donde quieras, y dura una hora.
 */
function construirEstudioExamen(examen, asignatura) {
  if (!examen || !examen.fecha) return null;
  const diaAntes = sumarDiasAFecha(examen.fecha, -1);
  const nombre = asignatura ? asignatura.corto : 'la asignatura';
  return {
    titulo: `Estudiar examen de ${nombre}`,
    tipo: 'repaso',
    asignaturaId: asignatura ? asignatura.id : null,
    fecha: diaAntes,
    duracionMin: 60,
    notas: `Repaso del examen del ${examen.fecha}. Arrástralo al hueco que te venga bien.`,
  };
}

function horaDe(ms, zona) {
  const c = utcACivil(ms, zona);
  return `${String(c.hora).padStart(2, '0')}:${String(c.minuto).padStart(2, '0')}`;
}

function lugarDe(ev) {
  const limpio = String(ev.lugar || '').replace(/\s+/g, ' ').trim();
  if (!limpio || limpio === '-') return 'sin aula asignada';
  return limpio;
}

function nombreDia(diaSemana) {
  return DIAS_SEMANA_ES[diaSemana];
}

module.exports = { construirSemilla, construirEstudioExamen, fechaLocal, lunesDe, sumarDiasAFecha, diaSemanaDeFecha, nombreDia };
