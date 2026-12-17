'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { Store, TIPOS_TAREA, calcularProgreso } = require('./store');
const feeds = require('./feeds');
const { construirSemilla, construirEstudioExamen } = require('./semilla');
const gimnasio = require('./gimnasio');
const { planificar, planificarSemanas, moverAlSiguiente, colocarPendientes } = require('./planificador');
const academico = require('./academico');
const instantanea = require('./instantanea');
const { leerAssetBuffer, leerAssetTexto } = require('./sea');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

/** Oculta el token de la URL iCal de Google: es un enlace privado, no hace falta
 *  que aparezca entero en pantalla ni en un informe de error. */
function enmascararUrl(url) {
  if (!url) return '';
  try {
    const u = new URL(url);
    const trozos = u.pathname.split('/').filter(Boolean);
    const ultimo = trozos[trozos.length - 1] || '';
    return `${u.origin}/${trozos.slice(0, -1).map((t) => t.slice(0, 4) + '…').join('/')}/${'•'.repeat(6)}${ultimo.slice(-8)}`;
  } catch {
    return '(url no válida)';
  }
}

function leerCuerpo(req, limite = 5 * 1024 * 1024) {
  return new Promise((resolver, rechazar) => {
    let datos = '';
    let bytes = 0;
    req.on('data', (trozo) => {
      bytes += trozo.length;
      if (bytes > limite) {
        rechazar(new Error('Cuerpo demasiado grande'));
        req.destroy();
        return;
      }
      datos += trozo;
    });
    req.on('end', () => {
      if (!datos) return resolver({});
      try {
        resolver(JSON.parse(datos));
      } catch {
        rechazar(new Error('El cuerpo no es JSON válido'));
      }
    });
    req.on('error', rechazar);
  });
}

function responderJson(res, codigo, datos) {
  const cuerpo = JSON.stringify(datos);
  res.writeHead(codigo, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(cuerpo),
    'Cache-Control': 'no-store',
  });
  res.end(cuerpo);
}

function servirEstatico(res, dirPublic, rutaPeticion) {
  // Sin decodificar, path.resolve no ve los %2F y un /..%2f..%2f pasaria el
  // chequeo de contencion con el nombre literal. Decodificar primero hace que el
  // chequeo opere sobre la ruta de verdad.
  let relativa;
  try {
    relativa = decodeURIComponent(rutaPeticion);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('URL no válida');
    return;
  }
  if (relativa.includes('\0')) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('URL no válida');
    return;
  }
  const relativo = relativa === '/' ? 'index.html' : relativa.replace(/^\/+/, '');
  const raiz = path.resolve(dirPublic);
  const destino = path.resolve(dirPublic, relativo);
  if (destino !== path.join(raiz, 'index.html') && !destino.startsWith(raiz + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Prohibido');
    return;
  }
  fs.readFile(destino, (error, datos) => {
    if (error) {
      // En el ejecutable empaquetado (SEA) los ficheros van embebidos como assets.
      const embebido = leerAssetBuffer(`public/${relativo}`);
      if (embebido) {
        res.writeHead(200, {
          'Content-Type': MIME[path.extname(relativo).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'no-cache',
        });
        res.end(embebido);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('No encontrado');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(destino).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(datos);
  });
}

function crearServidor({ dirRaiz, dirDatos, dirPublic: dirPublicOpt, dirCache, log = () => {} }) {
  const baseDatos = dirDatos || path.join(dirRaiz, 'data');
  const dirPublic = dirPublicOpt || path.join(dirRaiz, 'public');
  const store = new Store(baseDatos).inicializar();
  let config = feeds.cargarConfig(path.join(baseDatos, 'config.json'));
  store.guardarConfig(config);

  let refrescando = null;
  let ultimoError = null;

  async function refrescar(motivo = 'manual') {
    if (refrescando) return refrescando;
    refrescando = (async () => {
      const inicio = Date.now();
      try {
        const resultado = await feeds.refrescar(config, dirCache);
        const fuentesRojas = Object.entries(resultado.fuentes).filter(([, info]) => !info.ok && info.error);
        const aviso = fuentesRojas.length ? ` · ${fuentesRojas.map(([nombre]) => nombre).join(', ')} en caché` : '';
        log(`refresco (${motivo}) en ${Date.now() - inicio} ms · ${resultado.eventos.length} eventos${aviso}`);
        for (const [nombre, info] of fuentesRojas) log(`  aviso ${nombre}: ${info.error}`);
        return resultado;
      } catch (error) {
        ultimoError = error.message;
        log(`refresco (${motivo}) FALLÓ: ${error.message}`);
        return feeds.leerEventosGuardados(dirCache);
      }
    })();
    try {
      return await refrescando;
    } finally {
      refrescando = null;
    }
  }

  function estadoCompleto() {
    const guardados = feeds.leerEventosGuardados(dirCache);
    const tareas = store.listarTareas();
    const objetivos = store.listarObjetivos();
    const ahora = Date.now();
    const zona = config.zona || 'Europe/Madrid';

    // El gimnasio no se guarda en el cache del feed: se expande aqui, al vuelo,
    // para que llegue al cliente con la misma forma que una clase y la rejilla
    // pueda pintarlo sin saber de donde viene. Solo genera las franjas marcadas.
    const gim = gimnasio.leer(store.dir);
    const eventos = [...guardados.eventos, ...gimnasio.eventos(gim, ahora, zona).eventos];

    // Los eventos escondidos no se envian. Los de alcance semanal solo se quitan
    // de su semana, asi que el mismo evento vuelve a salir la siguiente.
    const ignorados = academico.leerIgnorados(store.dir);
    const visibles = academico.quitarIgnorados(ignorados, eventos);

    // A cada clase se le engancha su asistencia y sus estrellas propias, para
    // que el bloque del calendario y la lista de Progreso cuenten lo mismo.
    const asistencia = academico.leerAsistencia(store.dir);
    const eventosConEstado = visibles.map((ev) => ({ ...ev, asistencia: academico.estadoDe(asistencia, ev.uid) }));

    // Las gráficas de horas se recortan desde la primera vez que fuiste a clase
    // (primera asistencia 'si'): todo lo anterior no distorsiona el porcentaje
    // de avance.
    const primeraAsistencia = (() => {
      let clave = null;
      for (const ev of visibles) {
        const est = academico.estadoDe(asistencia, ev.uid);
        if (est.estado === 'si') {
          const c = claveFechaLocal(ev.inicio);
          if (!clave || c < clave) clave = c;
        }
      }
      return clave;
    })();

    return {
      ahora,
      tipos: TIPOS_TAREA,
      config: {
        ...config,
        googleIcalUrl: enmascararUrl(config.googleIcalUrl),
        googleIcalUrlConfigurada: Boolean(config.googleIcalUrl),
      },
      objetivos,
      miniObjetivos: store.listarMiniObjetivos(),
      metas: store.listarMetas(),
      tareas,
      gimnasio: { ventana: gim.ventana, franjas: gimnasio.franjas(gim.ventana), color: gimnasio.COLOR },
      eventos: eventosConEstado,
      eventosActualizados: guardados.generado,
      fuentes: guardados.fuentes,
      ultimoError,
      progreso: calcularProgreso(tareas, objetivos, config.asignaturas, { desde: primeraAsistencia }),
      asistencia: academico.resumenAsistencia(asistencia, eventos),
      notas: academico.evaluarTodas(academico.leerNotas(store.dir), config.asignaturas),
      ignorados: {
        permanentes: ignorados.permanentes,
        semanas: ignorados.semanas,
        total: ignorados.permanentes.length + Object.values(ignorados.semanas).reduce((s, l) => s + l.length, 0),
      },
    };
  }

  /**
   * Calcula el plan de sesiones de un objetivo. Lo que se le pasa por el
   * cuerpo (horas, dias, formato) gana sobre lo que tiene guardado, para poder
   * previsualizar con otros numeros sin tocar el objetivo.
   *
   * Al planificador se le pasan las clases del feed Y los eventos de gimnasio
   * ya expandidos, mas las tareas que ya tienen hora: asi nunca propone estudio
   * encima de un hueco que en realidad esta ocupado.
   */
  function calcularPlan(objetivoId, cuerpo = {}) {
    const objetivo = store.listarObjetivos().find((o) => o.id === objetivoId);
    if (!objetivo) throw new Error('No existe ese objetivo');

    const ahora = Date.now();
    const zona = config.zona || 'Europe/Madrid';
    const guardados = feeds.leerEventosGuardados(dirCache);
    const gim = gimnasio.leer(store.dir);

    const horas = cuerpo.horasNecesarias ?? objetivo.horasNecesarias;
    if (!horas) throw new Error('Dile al objetivo cuantas horas necesita');

    const dias = cuerpo.diasPreferidos !== undefined ? cuerpo.diasPreferidos : objetivo.diasPreferidos;
    const minutosSesion = cuerpo.minutosSesion ?? objetivo.minutosSesion;
    const topeHorasDia = cuerpo.topeHorasDia ?? objetivo.topeHorasDia;

    // La vispera de un examen es sacredo: no se propone nada ese dia.
    const fechasExamen = store
      .listarTareas()
      .filter((t) => t.tipo === 'examen' && t.fecha)
      .map((t) => t.fecha);

    const plan = planificar({
      ahora,
      zona,
      horasNecesarias: horas,
      minutosSesion,
      topeHorasDia,
      diasPreferidos: dias,
      fin: objetivo.fin,
      eventos: [...guardados.eventos, ...gimnasio.eventos(gim, ahora, zona).eventos],
      tareas: store.listarTareas(),
      fechasExamen,
    });

    return {
      objetivoId,
      horasNecesarias: plan.minutosPedidos / 60,
      minutosSesion,
      topeHorasDia,
      diasPreferidos: dias,
      bloques: plan.bloques,
      minutosColocados: plan.minutosColocados,
      minutosSinColocar: plan.minutosSinColocar,
      diasUsados: plan.diasUsados,
      aviso: plan.aviso,
    };
  }

  /* ----------------------------------------------------------- academico */

  /** Busca un evento del feed por uid. Los del gimnasio no se tocan. */
  function eventoPorUid(uid) {
    return feeds.leerEventosGuardados(dirCache).eventos.find((ev) => ev.uid === uid) || null;
  }

  function asignaturaDe(ev) {
    return config.asignaturas.find((a) => a.id === ev.asignaturaId) || null;
  }

  /**
   * Pone la clase en 'si' o en 'no' y deja el trabajo de casa en consecuencia.
   *
   * Faltar a una clase no se queda en un rojo: ademas se crea una tarea para
   * recuperar ese mismo contenido en casa. Al completarla, la clase pasa de roja
   * a amarilla, que es como se ve "perdida pero ya la has recuperado".
   */
  function aplicarAsistencia(uid, estado) {
    const ev = eventoPorUid(uid);
    if (!ev) throw new Error('No existe ese evento en el feed, no se puede marcar asistencia');

    const datos = academico.leerAsistencia(store.dir);
    const antes = academico.estadoDe(datos, uid);
    const resultado = academico.marcarAsistencia(datos, uid, estado);
    academico.guardarAsistencia(store.dir, datos);

    // Si ya no consta como falta, la tarea de recuperacion sobra.
    const quitarRecuperacion = resultado.estado !== 'no' && antes.estado === 'no';
    const limpieza = quitarRecuperacion ? store.borrarRecuperacion(uid) : { borradas: 0 };

    let recuperacion = null;
    if (resultado.estado === 'no') {
      const asig = asignaturaDe(ev);
      const duracion = Math.max(15, Math.min(240, Math.round((ev.fin - ev.inicio) / 60000)));
      recuperacion = store.tareaDeRecuperacion(uid);
      if (!recuperacion) {
        recuperacion = store.crearTarea({
          titulo: `Recuperar clase de ${asig ? asig.corto : 'la clase'}`,
          tipo: 'repaso',
          asignaturaId: ev.asignaturaId || null,
          fecha: claveFechaLocal(ev.inicio),
          duracionMin: duracion,
          prioridad: antes.prioridad,
          notas: `Te has perdido la clase del ${claveFechaLocal(ev.inicio)}. Recupérala en casa y márcala hecha.`,
          recuperacionUid: uid,
        });
      }
    }

    return { ...resultado, antes: antes.estado, recuperacion, recuperacionBorrada: limpieza.borradas };
  }

  /**
   * Una tarea de recuperacion manda sobre su clase: al completarla la clase
   * pasa a 'recuperada' y al desmarcarla vuelve a 'no'. Si el usuario ya ha
   * contestado que si asisto, la recuperacion no toca nada.
   */
  function sincronizarRecuperacion(uid, hecha) {
    if (!uid) return;
    const datos = academico.leerAsistencia(store.dir);
    const actual = academico.estadoDe(datos, uid).estado;
    let destino = null;
    if (hecha && actual === 'no') destino = 'recuperada';
    if (!hecha && actual === 'recuperada') destino = 'no';
    if (!destino) return;
    academico.marcarAsistencia(datos, uid, destino);
    academico.guardarAsistencia(store.dir, datos);
  }

  /** Fecha YYYY-MM-DD de un instante en la zona del calendario. */
  function claveFechaLocal(ms) {
    const p = new Intl.DateTimeFormat('en-CA', {
      timeZone: config.zona || 'Europe/Madrid',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(ms));
    return p;
  }

  /**
   * Crea la tarjeta "Estudiar examen de X" del dia anterior a un examen, pero
   * solo si no existe ya una igual. Comparar por titulo + asignatura + fecha es
   * suficiente: el titulo lo pone construirEstudioExamen y es determinista.
   */
  function crearEstudioSiFalta(examen) {
    if (!examen || examen.tipo !== 'examen' || !examen.fecha) return null;
    const asig = config.asignaturas.find((a) => a.id === examen.asignaturaId) || null;
    const datos = construirEstudioExamen(examen, asig);
    if (!datos) return null;
    const yaEsta = store
      .listarTareas()
      .some((t) => t.titulo === datos.titulo && t.fecha === datos.fecha && (t.asignaturaId || null) === (datos.asignaturaId || null));
    if (yaEsta) return null;
    return store.crearTarea(datos);
  }

  /** Compara el token de /movil en tiempo constante (evita filtrar por longitud
   *  ni por el tiempo de comparación). Sin token configurado, nada es válido. */
  function tokenValido(dado) {
    const esperado = String(config.tokenAcceso || '');
    if (!esperado) return false;
    const a = Buffer.from(String(dado || ''));
    const b = Buffer.from(esperado);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  /** ¿La petición llega a través de un proxy/túnel y no directa a localhost?
   *  Un túnel (Cloudflare, ngrok…) añade estas cabeceras; el uso local no. */
  function peticionExterna(req) {
    return Boolean(req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip'] || req.headers['x-real-ip']);
  }

  const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${config.puerto}`);
    const ruta = url.pathname;
    const metodo = req.method.toUpperCase();

    try {
      // Si hay token configurado y la petición llega por un túnel, se exige el
      // token para todo menos /api/salud: así exponer el puerto no deja la API
      // de edición abierta a cualquiera. En localhost nunca se pide.
      if (config.tokenAcceso && ruta !== '/api/salud' && peticionExterna(req) && !tokenValido(url.searchParams.get('token'))) {
        res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Token incorrecto');
        return;
      }

      // Instantánea de solo lectura para el móvil. Va antes del estático porque
      // no empieza por /api/, y solo sale con el token correcto.
      if (ruta === '/movil' && metodo === 'GET') {
        if (!config.tokenAcceso) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('No hay token configurado. Genera uno con: node server/index.js --token');
          return;
        }
        if (!tokenValido(url.searchParams.get('token'))) {
          res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Token incorrecto');
          return;
        }
        const html = instantanea.generarHtml({ dirPublic, datos: estadoCompleto() });
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(html);
        return;
      }

      if (!ruta.startsWith('/api/')) {
        if (metodo !== 'GET' && metodo !== 'HEAD') {
          res.writeHead(405).end('Método no permitido');
          return;
        }
        servirEstatico(res, dirPublic, ruta);
        return;
      }

      // --- salud -----------------------------------------------------------
      if (ruta === '/api/salud' && metodo === 'GET') {
        responderJson(res, 200, { ok: true, pid: process.pid, puerto: config.puerto });
        return;
      }

      // --- lectura ---------------------------------------------------------
      if (ruta === '/api/estado' && metodo === 'GET') {
        responderJson(res, 200, estadoCompleto());
        return;
      }

      // --- tareas ----------------------------------------------------------
      if (ruta === '/api/tareas' && metodo === 'POST') {
        const cuerpo = await leerCuerpo(req);
        // Si se pide repetir ("todas las proximas"), se crea una serie de tareas
        // hasta la ultima clase del calendario UAL.
        if (cuerpo.alcance === 'todas') {
          // Hasta la ultima clase del calendario UAL (clave ISO: orden
          // lexicografico = orden cronologico). Sin feed, 6 meses.
          const zona = config.zona || 'Europe/Madrid';
          const claves = feeds.leerEventosGuardados(dirCache).eventos
            .filter((e) => e.tipo === 'clase' || e.tipo === 'laboratorio')
            .map((e) => gimnasio.claveFecha(e.fin, zona))
            .sort();
          const hasta = claves.length ? claves[claves.length - 1] : gimnasio.sumarDias(gimnasio.claveFecha(Date.now(), zona), 182);
          const creadas = store.crearSerie(cuerpo, hasta);
          // Si la primera es un examen, se le crea tarjeta de estudio.
          let estudio = null;
          if (creadas[0] && creadas[0].tipo === 'examen' && cuerpo.estudio !== false) {
            estudio = crearEstudioSiFalta(creadas[0]);
            if (estudio) log(`examen "${creadas[0].titulo}": creada la tarjeta de estudio del ${estudio.fecha}`);
          }
          responderJson(res, 201, { serie: true, tareas: creadas, estudio, hasta });
          return;
        }
        const tarea = store.crearTarea(cuerpo);
        let estudio = null;
        if (cuerpo.estudio !== false) {
          estudio = crearEstudioSiFalta(tarea);
          if (estudio) log(`examen "${tarea.titulo}": creada la tarjeta de estudio del ${estudio.fecha}`);
        }
        responderJson(res, 201, { ...tarea, estudio });
        return;
      }

      // Prioridad a todas las tareas con el mismo titulo. Antes que el patron de
      // una sola tarea, que tambien se comeria este nombre.
      if (ruta === '/api/tareas/prioridad-por-titulo' && (metodo === 'POST' || metodo === 'PUT')) {
        const cuerpo = await leerCuerpo(req);
        const resultado = store.prioridadPorTitulo(
          cuerpo.titulo,
          cuerpo.prioridad,
          cuerpo.excluirId ? decodeURIComponent(cuerpo.excluirId) : null,
        );
        log(`prioridad ${resultado.prioridad} a ${resultado.cambiadas} tareas «${resultado.titulo}»`);
        responderJson(res, 200, resultado);
        return;
      }

      const tareaId = /^\/api\/tareas\/([^/]+)$/.exec(ruta);
      if (tareaId) {
        const id = decodeURIComponent(tareaId[1]);
        if (metodo === 'PATCH' || metodo === 'PUT') {
          const cambios = await leerCuerpo(req);
          const tarea = store.editarTarea(id, cambios);
          if (tarea.recuperacionUid && 'hecha' in cambios) {
            sincronizarRecuperacion(tarea.recuperacionUid, tarea.hecha);
          }
          responderJson(res, 200, tarea);
          return;
        }
        if (metodo === 'DELETE') {
          const antes = store.listarTareas().find((t) => t.id === id);
          const resultado = store.borrarTarea(id);
          // Si te llevabas la tarea de recuperar, la clase vuelve a estar
          // pendiente de recuperar, no "recuperada".
          if (antes && antes.recuperacionUid) sincronizarRecuperacion(antes.recuperacionUid, false);
          responderJson(res, 200, resultado);
          return;
        }
      }

      // Quitar las siguientes tareas de una serie (las posteriores a 'desde').
      if (ruta === '/api/tareas/quitar-serie' && metodo === 'POST') {
        const cuerpo = await leerCuerpo(req);
        if (!cuerpo.serieId) throw new Error('Quitar las siguientes necesita un serieId');
        const resultado = store.quitarSerieSiguientes(cuerpo.serieId, cuerpo.desde || null);
        responderJson(res, 200, { ok: true, ...resultado });
        return;
      }

      if (ruta === '/api/tareas-plantillas/limpiar' && metodo === 'POST') {
        responderJson(res, 200, store.borrarPlantillas());
        return;
      }

      // --- gimnasio ---------------------------------------------------------
      // El gim se lee aparte de /api/estado porque la rejilla necesita poder
      // pedir cualquier semana concreta, no solo la actual.
      if (ruta === '/api/gimnasio' && metodo === 'GET') {
        const zona = config.zona || 'Europe/Madrid';
        const actual = gimnasio.leer(store.dir);
        const hoy = gimnasio.claveFecha(Date.now(), zona);
        const semana = url.searchParams.get('semana') || gimnasio.lunesDe(hoy);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(semana)) throw new Error('Semana no valida');
        const lunes = gimnasio.lunesDe(semana);
        responderJson(res, 200, { config: actual, semana: lunes, hoy, lunesActual: gimnasio.lunesDe(hoy), ...gimnasio.rejilla(actual, lunes) });
        return;
      }

      if (ruta === '/api/gimnasio/alternar' && metodo === 'POST') {
        const cuerpo = await leerCuerpo(req);
        const actual = gimnasio.leer(store.dir);
        let siguiente;
        if (cuerpo.alcance === 'todas') {
          siguiente = gimnasio.alternarPlantilla(actual, cuerpo.dia, cuerpo.franja);
          log(`gimnasio: franja ${cuerpo.franja} del dia ${cuerpo.dia} en PLANTILLA`);
        } else {
          siguiente = gimnasio.alternar(actual, cuerpo.semana, cuerpo.dia, cuerpo.franja);
          log(`gimnasio: franja ${cuerpo.franja} del dia ${cuerpo.dia} en la semana ${cuerpo.semana}`);
        }
        gimnasio.guardar(store.dir, siguiente);
        responderJson(res, 200, { config: siguiente, ...gimnasio.rejilla(siguiente, cuerpo.semana) });
        return;
      }

      // Mover o quitar una sesion suelta desde el calendario. No toca la
      // plantilla: solo esa fecha, asi que el resto de semanas sigue igual.
      if (ruta === '/api/gimnasio/mover' && metodo === 'POST') {
        const cuerpo = await leerCuerpo(req);
        const actual = gimnasio.leer(store.dir);
        const siguiente = gimnasio.mover(actual, cuerpo.origen, cuerpo.destino);
        gimnasio.guardar(store.dir, siguiente);
        log(`gimnasio: ${cuerpo.origen.franja} del ${cuerpo.origen.fecha} -> ${cuerpo.destino.franja} del ${cuerpo.destino.fecha}`);
        responderJson(res, 200, { ok: true, config: siguiente });
        return;
      }

      if (ruta === '/api/gimnasio/quitar' && metodo === 'POST') {
        const cuerpo = await leerCuerpo(req);
        const actual = gimnasio.leer(store.dir);
        const siguiente = gimnasio.quitar(actual, cuerpo.fecha, cuerpo.franja);
        gimnasio.guardar(store.dir, siguiente);
        log(`gimnasio: quitada la franja ${cuerpo.franja} del ${cuerpo.fecha}`);
        responderJson(res, 200, { ok: true, config: siguiente });
        return;
      }

      if (ruta === '/api/gimnasio/aplicar' && metodo === 'POST') {
        const cuerpo = await leerCuerpo(req);
        const actual = gimnasio.leer(store.dir);
        const dias = Array.isArray(cuerpo.dias) ? cuerpo.dias : [];
        const siguiente = gimnasio.aplicarADias(actual, cuerpo.semana, cuerpo.diaOrigen ?? cuerpo.dia, dias);
        gimnasio.guardar(store.dir, siguiente);
        log(`gimnasio: patron aplicado a ${dias.length} dia(s), se repite todas las semanas`);
        responderJson(res, 200, { config: siguiente, ...gimnasio.rejilla(siguiente, cuerpo.semana), ...gimnasio.eventos(siguiente, Date.now(), config.zona || 'Europe/Madrid') });
        return;
      }

      // --- objetivos -------------------------------------------------------
      if (ruta === '/api/objetivos' && metodo === 'POST') {
        responderJson(res, 201, store.crearObjetivo(await leerCuerpo(req)));
        return;
      }
      const objetivoId = /^\/api\/objetivos\/([^/]+)$/.exec(ruta);
      if (objetivoId) {
        const id = decodeURIComponent(objetivoId[1]);
        if (metodo === 'PATCH' || metodo === 'PUT') {
          responderJson(res, 200, store.editarObjetivo(id, await leerCuerpo(req)));
          return;
        }
        if (metodo === 'DELETE') {
          responderJson(res, 200, store.borrarObjetivo(id));
          return;
        }
      }

      // --- mini objetivos (el bloc) -----------------------------------------
      // Los "pequeños objetivos": pendientes con fecha opcional. Va antes que el
      // patron de /api/objetivos/:id/... pero los prefijos no se pisan, asi que
      // el orden aqui solo es por leer el codigo en el orden de la app.
      if (ruta === '/api/mini-objetivos' && metodo === 'POST') {
        responderJson(res, 201, store.crearMiniObjetivo(await leerCuerpo(req)));
        return;
      }
      const miniObjetivoId = /^\/api\/mini-objetivos\/([^/]+)$/.exec(ruta);
      if (miniObjetivoId) {
        const id = decodeURIComponent(miniObjetivoId[1]);
        if (metodo === 'PATCH' || metodo === 'PUT') {
          responderJson(res, 200, store.editarMiniObjetivo(id, await leerCuerpo(req)));
          return;
        }
        if (metodo === 'DELETE') {
          responderJson(res, 200, store.borrarMiniObjetivo(id));
          return;
        }
      }

      // --- metas (grandes metas personales) --------------------------------
      if (ruta === '/api/metas' && metodo === 'POST') {
        responderJson(res, 201, store.crearMeta(await leerCuerpo(req)));
        return;
      }
      const metaId = /^\/api\/metas\/([^/]+)$/.exec(ruta);
      if (metaId) {
        const id = decodeURIComponent(metaId[1]);
        if (metodo === 'PATCH' || metodo === 'PUT') {
          responderJson(res, 200, store.editarMeta(id, await leerCuerpo(req)));
          return;
        }
        if (metodo === 'DELETE') {
          responderJson(res, 200, store.borrarMeta(id));
          return;
        }
      }

      // --- planificador ----------------------------------------------------
      const planificarRuta = /^\/api\/objetivos\/([^/]+)\/planificar$/.exec(ruta);
      if (planificarRuta && metodo === 'POST') {
        const cuerpo = await leerCuerpo(req);
        const id = decodeURIComponent(planificarRuta[1]);
        const resultado = calcularPlan(id, cuerpo);
        if (cuerpo.guardar) {
          const guardado = store.reemplazarSesionesObjetivo(id, resultado.bloques);
          log(`planificador: ${guardado.creadas} sesiones para el objetivo ${id} (${guardado.quitadas} sustituidas)`);
          responderJson(res, 200, { ...resultado, ...guardado });
        } else {
          responderJson(res, 200, resultado);
        }
        return;
      }

      const limpiarRuta = /^\/api\/objetivos\/([^/]+)\/sesiones$/.exec(ruta);
      if (limpiarRuta && metodo === 'DELETE') {
        const resultado = store.borrarSesionesObjetivo(decodeURIComponent(limpiarRuta[1]));
        log(`planificador: ${resultado.borradas} sesiones retiradas`);
        responderJson(res, 200, resultado);
        return;
      }

      // --- dia de descanso ----------------------------------------------------
      // Te tomas un dia libre: las tareas pendientes de esa fecha vuelven a la
      // bandeja de Asignaturas, sin fecha ni hora, para arrastrarlas cuando
      // quieras. El examen no se mueve.
      if (ruta === '/api/dia-descanso' && metodo === 'POST') {
        const cuerpo = await leerCuerpo(req);
        const fecha = String(cuerpo.fecha || '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Error('Dia no valido');

        const movidas = store
          .listarTareas()
          .filter((t) => t.fecha === fecha && !t.hecha && t.tipo !== 'examen')
          .map((t) => {
            store.editarTarea(t.id, { enPanel: true, fecha: null, hora: null });
            return { id: t.id, titulo: t.titulo };
          });
        log(`dia de descanso ${fecha}: ${movidas.length} tarea(s) pasadas al panel de asignaturas`);
        responderJson(res, 200, { dia: fecha, movidas, sinColocar: [] });
        return;
      }

      // Mueve tareas al dia siguiente (las del domingo caen al lunes) con las
      // reglas de reajuste automatico: se conserva la hora si es valida y, si
      // no, se busca un hueco que no pise la hora previa a la primera clase ni
      // el descanso de comer. Lo normal es que el usuario luego lo retoque a
      // mano. Se pasa una tarea (id) o todas las pendientes de un dia (fecha).
      if (ruta === '/api/tareas/mover-dia' && metodo === 'POST') {
        const cuerpo = await leerCuerpo(req);
        const tareasConocidas = store.listarTareas();
        let ids;
        if (cuerpo.id !== undefined && cuerpo.id !== null && String(cuerpo.id) !== '') {
          const t = tareasConocidas.find((x) => x.id === String(cuerpo.id));
          if (!t) throw new Error('No existe la tarea');
          ids = [t.id];
        } else if (cuerpo.fecha) {
          const fecha = String(cuerpo.fecha);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Error('Dia no valido');
          ids = tareasConocidas
            .filter((x) => x.fecha === fecha && !x.hecha && x.tipo !== 'examen')
            .map((x) => x.id);
        } else {
          throw new Error('Mover necesita un id o una fecha');
        }
        if (!ids.length) {
          responderJson(res, 200, { movidas: [], sinColocar: [] });
          return;
        }

        const ahora = Date.now();
        const zona = config.zona || 'Europe/Madrid';
        const guardados = feeds.leerEventosGuardados(dirCache);
        const gim = gimnasio.leer(store.dir);
        const fechasExamen = tareasConocidas
          .filter((t) => t.tipo === 'examen' && t.fecha)
          .map((t) => t.fecha);

        const resultado = moverAlSiguiente({
          ids,
          tareas: tareasConocidas,
          eventos: [...guardados.eventos, ...gimnasio.eventos(gim, ahora, zona).eventos],
          fechasExamen,
          zona,
          ahora,
        });
        for (const m of resultado.movidas) {
          store.editarTarea(m.id, { fecha: m.fecha, hora: m.hora });
        }
        log(
          `mover dia: ${resultado.movidas.length} tarea(s) al dia siguiente` +
          (resultado.sinColocar.length ? `, ${resultado.sinColocar.length} sin hueco` : ''),
        );
        responderJson(res, 200, { ...resultado });
        return;
      }

      // Cierre del dia: propone a donde mover las tareas pendientes de una
      // fecha y, si se confirma, las mueve. Con simular:false aplica. Respeta
      // examenes, descansos y huecos porque usa el mismo motor que mover-dia.
      if (ruta === '/api/cierre-dia' && metodo === 'POST') {
        const cuerpo = await leerCuerpo(req);
        const fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(cuerpo.fecha || ''))
          ? String(cuerpo.fecha)
          : claveFechaLocal(Date.now());
        const tareas = store.listarTareas();
        const candidatas = tareas.filter((t) => t.fecha === fecha && !t.hecha && t.tipo !== 'examen');
        const fijas = tareas
          .filter((t) => t.fecha === fecha && !t.hecha && t.tipo === 'examen')
          .map((t) => ({ id: t.id, titulo: t.titulo }));
        if (!candidatas.length) {
          responderJson(res, 200, { simular: cuerpo.simular !== false, fecha, movidas: [], sinColocar: [], antes: [], fijas });
          return;
        }

        const ahora = Date.now();
        const zona = config.zona || 'Europe/Madrid';
        const guardados = feeds.leerEventosGuardados(dirCache);
        const gim = gimnasio.leer(store.dir);
        const fechasExamen = tareas.filter((t) => t.tipo === 'examen' && t.fecha).map((t) => t.fecha);
        const resultado = moverAlSiguiente({
          ids: candidatas.map((t) => t.id),
          tareas,
          eventos: [...guardados.eventos, ...gimnasio.eventos(gim, ahora, zona).eventos],
          fechasExamen,
          zona,
          ahora,
        });
        const antes = resultado.movidas
          .map((m) => tareas.find((t) => t.id === m.id))
          .filter(Boolean)
          .map((t) => ({ id: t.id, fecha: t.fecha, hora: t.hora }));
        const respuesta = { simular: cuerpo.simular !== false, fecha, ...resultado, antes, fijas };

        if (cuerpo.simular !== false) {
          responderJson(res, 200, respuesta);
          return;
        }
        for (const m of resultado.movidas) store.editarTarea(m.id, { fecha: m.fecha, hora: m.hora });
        log(`cierre del dia ${fecha}: ${resultado.movidas.length} tarea(s) recolocada(s)`);
        responderJson(res, 200, respuesta);
        return;
      }

      // Coloca de golpe las tareas pendientes sin hora y, si se pide, rellena
      // los dias con trabajo hasta el tope con sesiones de estudio nuevas.
      // Respeta la hora previa a la primera clase, el descanso de comer y el
      // maximo de horas al dia. Se puede pedir sin rellenar con {rellenar:false}.
      if (ruta === '/api/tareas/colocar-pendientes' && metodo === 'POST') {
        const cuerpo = await leerCuerpo(req);
        const tareas = store.listarTareas();
        const ahora = Date.now();
        const zona = config.zona || 'Europe/Madrid';
        const guardados = feeds.leerEventosGuardados(dirCache);
        const gim = gimnasio.leer(store.dir);
        const fechasExamen = tareas.filter((t) => t.tipo === 'examen' && t.fecha).map((t) => t.fecha);

        const resultado = colocarPendientes({
          tareas,
          eventos: [...guardados.eventos, ...gimnasio.eventos(gim, ahora, zona).eventos],
          fechasExamen,
          zona,
          ahora,
          horizonteDias: Number(cuerpo.horizonteDias) || 30,
          topeHorasDia: Number(cuerpo.topeHorasDia) || 3,
          minutosSesion: Number(cuerpo.minutosSesion) || 90,
          rellenar: cuerpo.rellenar !== false,
        });
        for (const c of resultado.colocadas) {
          store.editarTarea(c.id, { fecha: c.fecha, hora: c.hora });
        }
        for (const g of resultado.generadas) {
          store.crearTarea({
            titulo: 'Sesión de estudio',
            tipo: 'repaso',
            asignaturaId: g.asignaturaId || null,
            fecha: g.fecha,
            hora: g.hora,
            duracionMin: g.duracionMin,
            notas: 'Sesión de estudio generada al colocar las tareas pendientes.',
            generada: true,
          });
        }
        log(
          `colocar pendientes: ${resultado.colocadas.length} tarea(s) colocada(s), ` +
          `${resultado.generadas.length} sesion(es) nueva(s)` +
          (resultado.sinColocar.length ? `, ${resultado.sinColocar.length} sin hueco` : ''),
        );
        responderJson(res, 200, resultado);
        return;
      }

      // Plan de estudio semanal: genera las sesiones necesarias para que cada
      // semana llegue a la meta de horas CONTANDO las clases, de hoy a la semana
      // del ultimo examen. Reparto irregular y fin de semana ligero. Sustituye
      // el plan anterior (marca planSemanal) sin tocar el resto de tareas.
      if (ruta === '/api/plan-estudio' && metodo === 'POST') {
        const cuerpo = await leerCuerpo(req);
        const tareas = store.listarTareas();
        const ahora = Date.now();
        const zona = config.zona || 'Europe/Madrid';
        const guardados = feeds.leerEventosGuardados(dirCache);
        const gim = gimnasio.leer(store.dir);
        const fechasExamen = tareas.filter((t) => t.tipo === 'examen' && t.fecha).map((t) => t.fecha);

        const resultado = planificarSemanas({
          ahora,
          zona,
          metaHorasSemana: Number(cuerpo.metaHorasSemana) || Number(config.metaHorasSemana) || 50,
          hasta: cuerpo.hasta,
          eventos: [...guardados.eventos, ...gimnasio.eventos(gim, ahora, zona).eventos],
          tareas,
          fechasExamen,
          minutosSesion: Number(cuerpo.minutosSesion) || 90,
          topeHorasDia: Number(cuerpo.topeHorasDia) || 5,
        });
        const guardado = store.replacePlanSemanal(resultado.sesiones);
        log(
          `plan de estudio: ${guardado.creadas} sesion(es) en ${resultado.semanas.length} semana(s) ` +
          `(${guardado.quitadas} sustituidas)`,
        );
        responderJson(res, 200, { ...resultado, creadas: guardado.creadas, quitadas: guardado.quitadas });
        return;
      }

      // --- asignaturas -----------------------------------------------------
      if (ruta === '/api/asignaturas' && metodo === 'POST') {
        const asignatura = store.crearAsignatura(await leerCuerpo(req));
        log(`asignatura creada: ${asignatura.nombre}`);
        responderJson(res, 201, asignatura);
        return;
      }

      const asignaturaRuta = /^\/api\/asignaturas\/([^/]+)$/.exec(ruta);
      if (asignaturaRuta) {
        const id = decodeURIComponent(asignaturaRuta[1]);
        if (metodo === 'PATCH' || metodo === 'PUT') {
          const asignatura = store.editarAsignatura(id, await leerCuerpo(req));
          log(`asignatura editada: ${asignatura.nombre}`);
          responderJson(res, 200, asignatura);
          return;
        }
        if (metodo === 'DELETE') {
          const resultado = store.borrarAsignatura(id);
          log(
            `asignatura borrada · ${resultado.plantillasBorradas} plantillas fuera, ` +
              `${resultado.tareasSueltas} tareas y ${resultado.objetivosSueltos} objetivos sin asignatura`,
          );
          responderJson(res, 200, resultado);
          return;
        }
      }

      // --- temas y partes de las asignaturas -------------------------------
      if (ruta === '/api/temas' && metodo === 'GET') {
        responderJson(res, 200, store.listarPartes());
        return;
      }
      if (ruta === '/api/temas/orden' && (metodo === 'POST' || metodo === 'PUT')) {
        const cuerpo = await leerCuerpo(req);
        responderJson(res, 200, { ok: true, partes: store.ordenarPartes(cuerpo.ids || cuerpo.orden) });
        return;
      }
      const parteRuta = /^\/api\/temas\/([^/]+)$/.exec(ruta);
      if (parteRuta && (metodo === 'PATCH' || metodo === 'PUT')) {
        const id = decodeURIComponent(parteRuta[1]);
        const cuerpo = await leerCuerpo(req);
        responderJson(res, 200, store.marcarParte(id, Boolean(cuerpo.hecha)));
        return;
      }

      // --- asistencia ------------------------------------------------------
      // Prioridad a todas las clases que se llamen igual. Va antes que la ruta
      // de un solo evento, porque /api/asistencia/prioridad-por-titulo tambien
      // encaja con el patron de una sola clase.
      if (ruta === '/api/asistencia/prioridad-por-titulo' && (metodo === 'POST' || metodo === 'PUT')) {
        const cuerpo = await leerCuerpo(req);
        const datos = academico.leerAsistencia(store.dir);
        const resultado = academico.prioridadPorTitulo(
          datos,
          feeds.leerEventosGuardados(dirCache).eventos,
          cuerpo.titulo,
          cuerpo.prioridad,
          cuerpo.excluirUid ? decodeURIComponent(cuerpo.excluirUid) : null,
        );
        academico.guardarAsistencia(store.dir, datos);
        log(`prioridad ${resultado.prioridad} a ${resultado.cambiadas} clases «${resultado.titulo}»`);
        responderJson(res, 200, resultado);
        return;
      }

      const asistenciaRuta = /^\/api\/asistencia\/([^/]+)$/.exec(ruta);
      if (asistenciaRuta) {
        const uid = decodeURIComponent(asistenciaRuta[1]);
        if (metodo === 'POST') {
          const cuerpo = await leerCuerpo(req);
          const resultado = aplicarAsistencia(uid, cuerpo.estado);
          log(`asistencia ${uid} -> ${resultado.estado || 'sin marcar'}`);
          responderJson(res, 200, resultado);
          return;
        }
        if (metodo === 'PATCH' || metodo === 'PUT') {
          const cuerpo = await leerCuerpo(req);
          const datos = academico.leerAsistencia(store.dir);
          if ('prioridad' in cuerpo) academico.ponerPrioridad(datos, uid, cuerpo.prioridad);
          if ('nota' in cuerpo) academico.ponerNota(datos, uid, cuerpo.nota);
          academico.guardarAsistencia(store.dir, datos);
          responderJson(res, 200, { uid, ...academico.estadoDe(datos, uid) });
          return;
        }
      }

      // --- eventos ignorados ------------------------------------------------
      const ignorarRuta = /^\/api\/eventos\/([^/]+)\/ignorar$/.exec(ruta);
      if (ignorarRuta) {
        const uid = decodeURIComponent(ignorarRuta[1]);
        const datos = academico.leerIgnorados(store.dir);
        if (metodo === 'POST') {
          const cuerpo = await leerCuerpo(req);
          const alcance = cuerpo.alcance === 'semana' ? 'semana' : 'siempre';
          // Si no dicen que semana, la del propio evento: es la unica que tiene
          // sentido para "solo esta semana".
          const semana = cuerpo.semana || (eventoPorUid(uid) ? academico.semanaDe(eventoPorUid(uid)) : null);
          if (!semana) throw new Error('No se sabe a que semana pertenece ese evento');
          const resultado = academico.ignorar(datos, uid, semana, alcance);
          academico.guardarIgnorados(store.dir, datos);
          log(`evento ${uid} escondido (${alcance}${alcance === 'semana' ? ` ${resultado.semana}` : ''})`);
          responderJson(res, 200, resultado);
          return;
        }
        if (metodo === 'DELETE') {
          const resultado = academico.restaurar(datos, uid, new URL(req.url, 'http://x').searchParams.get('semana') || undefined);
          academico.guardarIgnorados(store.dir, datos);
          responderJson(res, 200, resultado);
          return;
        }
      }

      // --- notas ------------------------------------------------------------
      const notasRuta = /^\/api\/notas\/([^/]+)$/.exec(ruta);
      if (notasRuta) {
        const asignaturaId = decodeURIComponent(notasRuta[1]);
        const datos = academico.leerNotas(store.dir);
        if (metodo === 'PUT' || metodo === 'PATCH' || metodo === 'POST') {
          const cuerpo = await leerCuerpo(req);
          const ficha = academico.guardarAsignatura(datos, asignaturaId, cuerpo);
          academico.guardarNotas(store.dir, datos);
          responderJson(res, 200, ficha);
          return;
        }
        if (metodo === 'DELETE') {
          const respuesta = academico.borrarAsignatura(datos, asignaturaId);
          academico.guardarNotas(store.dir, datos);
          responderJson(res, 200, respuesta);
          return;
        }
      }

      // --- configuración ---------------------------------------------------
      if (ruta === '/api/config' && metodo === 'PUT') {
        const cuerpo = await leerCuerpo(req);
        const anterior = config;
        const siguiente = { ...anterior };
        if ('puerto' in cuerpo) {
          const p = Number(cuerpo.puerto);
          if (!Number.isInteger(p) || p < 1024 || p > 65535) {
            responderJson(res, 400, { error: 'El puerto debe ser un número entero entre 1024 y 65535' });
            return;
          }
          siguiente.puerto = p;
        }
        if ('zona' in cuerpo) {
          try {
            new Intl.DateTimeFormat('es-ES', { timeZone: cuerpo.zona }).format(new Date());
            siguiente.zona = cuerpo.zona;
          } catch {
            responderJson(res, 400, { error: 'Zona horaria no válida' });
            return;
          }
        }
        for (const clave of ['modoVentana', 'navegador', 'refrescoMinutos', 'ualUrl', 'googleIcalUrl']) {
          if (clave in cuerpo && clave !== 'puerto' && clave !== 'zona') siguiente[clave] = cuerpo[clave];
        }
        if (Array.isArray(cuerpo.horasAsignaturas)) {
          siguiente.horasAsignaturas = cuerpo.horasAsignaturas
            .filter((x) => typeof x === 'string' && x.trim())
            .map((x) => x.trim());
        }
        if ('metaHorasSemana' in cuerpo) {
          const valor = Number(cuerpo.metaHorasSemana);
          if (Number.isFinite(valor) && valor > 0) siguiente.metaHorasSemana = Math.round(valor * 10) / 10;
        }
        if (Array.isArray(cuerpo.asignaturas)) {
          siguiente.asignaturas = anterior.asignaturas.map((a) => {
            const cambio = cuerpo.asignaturas.find((x) => x.id === a.id);
            return cambio ? { ...a, activa: Boolean(cambio.activa) } : a;
          });
        }
        if (cuerpo.googleIcalUrl === undefined) {
          siguiente.googleIcalUrl = anterior.googleIcalUrl;
        } else if (String(cuerpo.googleIcalUrl).includes('•')) {
          // Llega la versión enmascarada desde el formulario: no hay nada nuevo que guardar.
          siguiente.googleIcalUrl = anterior.googleIcalUrl;
        } else {
          siguiente.googleIcalUrl = String(cuerpo.googleIcalUrl).trim();
        }
        config = siguiente;
        store.guardarConfig(config);
        log(`config actualizada · ${config.asignaturas.filter((a) => a.activa).length} asignaturas activas`);
        responderJson(res, 200, { ok: true, config: estadoCompleto().config });
        return;
      }

      // --- refresco --------------------------------------------------------
      if (ruta === '/api/refrescar' && metodo === 'POST') {
        const resultado = await refrescar('manual');
        responderJson(res, 200, { ok: true, eventos: resultado.eventos.length, fuentes: resultado.fuentes });
        return;
      }

      // --- semilla ---------------------------------------------------------
      if (ruta === '/api/semilla' && metodo === 'POST') {
        const guardados = feeds.leerEventosGuardados(dirCache);
        if (!guardados.eventos.length) {
          responderJson(res, 409, {
            error: 'No hay horario descargado todavía. Pulsa Refrescar y vuelve a intentarlo.',
          });
          return;
        }
        const cuerpo = await leerCuerpo(req);
        const reemplazar = Boolean(cuerpo.reemplazar);
        // Al regenerar, fuera las tarjetas de asistencia antiguas: la asistencia
        // ya no son tareas, se marca en el bloque de la clase. Se hace de una
        // vez para no escribir el state.json una por una.
        const fueraAsistencia = store.borrarTareasConTitulo(/^(Asistir a clase|Ir al laboratorio) de /, true);
        if (fueraAsistencia) log(`semilla: ${fueraAsistencia} tarjetas de asistencia retiradas`);
        let creadas = 0;
        for (const asignatura of config.asignaturas) {
          if (!asignatura.activa) continue;
          if (reemplazar) store.borrarPlantillasDeAsignatura(asignatura.id);
          const semilla = construirSemilla(guardados.eventos, { ...config, asignaturas: [asignatura] });
          if (semilla.objetivos.length === 0) {
            log(`  ${asignatura.nombre}: sin eventos en el feed, no hay nada que generar`);
            continue;
          }
          // Un objetivo por asignatura. Si ya existe con ese título, reutilizo su id
          // para que las tareas plantilla queden colgadas de él y el progreso sume.
          const idPorTitulo = new Map();
          for (const o of semilla.objetivos) {
            const existente = store.listarObjetivos().find((x) => x.titulo === o.titulo);
            if (existente) {
              idPorTitulo.set(o.titulo, existente.id);
              continue;
            }
            idPorTitulo.set(o.titulo, store.crearObjetivo(o).id);
          }
          const objetivoId = idPorTitulo.get(semilla.objetivos[0].titulo) || null;
          store.reemplazarPlantillas(
            asignatura.id,
            semilla.tareas.map((t) => ({ ...t, objetivoId, plantilla: true })),
          );
          creadas += semilla.tareas.length;
        }
        // Cada examen que tengas apuntado se lleva su tarjeta de estudio del
        // dia anterior, que es lo que se puede arrastrar al calendario.
        let estudios = 0;
        for (const examen of store.listarTareas().filter((t) => t.tipo === 'examen')) {
          if (crearEstudioSiFalta(examen)) estudios++;
        }
        log(`semilla generada · ${creadas} tareas plantilla · ${estudios} tarjetas de estudio`);
        responderJson(res, 200, { ok: true, creadas, estudios, asistenciaRetirada: fueraAsistencia });
        return;
      }

      // --- importar / exportar ---------------------------------------------
      if (ruta === '/api/exportar' && metodo === 'GET') {
        const cuerpo = store.exportar();
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="uni-calendario-${new Date().toISOString().slice(0, 10)}.json"`,
        });
        res.end(cuerpo);
        return;
      }
      if (ruta === '/api/importar' && metodo === 'POST') {
        responderJson(res, 200, store.importar(await leerCuerpo(req)));
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: `Ruta desconocida: ${metodo} ${ruta}` }));
    } catch (error) {
      // Lo que el usuario tiene que corregir (no existe, no es válido, ya hay
      // algo ahí) es un 400; lo demás es un fallo del servidor. "valid" en vez de
      // "valido" para que entre también "no es válida", como en las rutas del
      // gimnasio.
      const esCliente = /necesita|demasiado grande|no es JSON|No existe|valid|ya hay|ya esta ahi/.test(error.message);
      log(`${metodo} ${ruta} -> ${esCliente ? '400' : '500'}: ${error.message}`);
      if (!res.headersSent) responderJson(res, esCliente ? 400 : 500, { error: error.message });
      else res.end();
    }
  });

  servidor.refrescar = refrescar;
  servidor.store = store;
  servidor.configActual = () => config;
  servidor.estadoCompleto = estadoCompleto;
  return servidor;
}

module.exports = { crearServidor, enmascararUrl };
