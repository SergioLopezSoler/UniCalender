(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); }
  else { root.UniStore = factory(); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const fs = typeof require !== 'undefined' ? require('node:fs') : null;
  const path = typeof require !== 'undefined' ? require('node:path') : null;
  const cryptoMod = typeof require !== 'undefined' ? require('node:crypto') : null;
const VERSION = 1;
const NUM_BACKUPS = 10;

const TIPOS_TAREA = [
  { id: 'clase', nombre: 'Clase', icono: 'â–£' },
  { id: 'laboratorio', nombre: 'Laboratorio', icono: 'âš—' },
  { id: 'lectura', nombre: 'Lectura', icono: 'â–¤' },
  { id: 'ejercicios', nombre: 'Ejercicios', icono: 'âˆ‘' },
  { id: 'repaso', nombre: 'Repaso', icono: 'â†»' },
  { id: 'entrega', nombre: 'Entrega', icono: 'â†¥' },
  { id: 'examen', nombre: 'Examen', icono: 'âœŽ' },
  { id: 'proyecto', nombre: 'Proyecto', icono: 'â—ˆ' },
  { id: 'personal', nombre: 'Personal', icono: 'â˜…' },
];

const COLOR_ASIGNATURA_POR_DEFECTO = '#7c9cff';

function idAleatorio() {
  if (cryptoMod && cryptoMod.randomBytes) return cryptoMod.randomBytes(9).toString('base64url');
  const bytes = new Uint8Array(9);
  (globalThis.crypto || window.crypto).getRandomValues(bytes);
  let s = '';
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  for (let i = 0; i < bytes.length; i++) s += chars[bytes[i] % 64];
  return s;
}

/** Suma/restar dias a una clave YYYY-MM-DD (no usa zona horaria, es pura). */
function sumarClavesFecha(clave, dias) {
  const [a, m, d] = clave.split('-').map(Number);
  const t = new Date(Date.UTC(a, m - 1, d) + dias * 86400000);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

function estadoVacio() {
  return { version: VERSION, objetivos: [], miniObjetivos: [], metas: [], tareas: [], creado: new Date().toISOString() };
}

const LARGO_TEMA = 80;
const LARGO_PARTE = 120;

/**
 * Limpia los temas de una asignatura. Cada tema tiene partes, y cada parte
 * guarda su sitio en la cola global de prioridad (`orden`) y si ya esta hecha.
 * Se conservan los ids que llegan para que las tareas que apuntan a una parte
 * no se queden colgando al editar el nombre.
 */
function normalizarTemas(temas, ordenBase = 0) {
  const usados = new Set();
  let siguienteOrden = ordenBase;
  const unico = (id) => {
    let candidato = id ? String(id) : idAleatorio();
    while (usados.has(candidato)) candidato = idAleatorio();
    usados.add(candidato);
    return candidato;
  };
  return (Array.isArray(temas) ? temas : [])
    .map((tema) => {
      const partes = (Array.isArray(tema && tema.partes) ? tema.partes : [])
        .map((parte) => {
          const orden = Number(parte && parte.orden);
          const ordenFinal = Number.isFinite(orden) && orden > 0 ? Math.round(orden) : siguienteOrden + 1;
          siguienteOrden = Math.max(siguienteOrden, ordenFinal);
          return {
            id: unico(parte && parte.id),
            nombre: String((parte && parte.nombre) || '').trim().slice(0, LARGO_PARTE),
            hecha: Boolean(parte && parte.hecha),
            orden: ordenFinal,
          };
        })
        .filter((parte) => parte.nombre);
      return {
        id: unico(tema && tema.id),
        nombre: String((tema && tema.nombre) || '').trim().slice(0, LARGO_TEMA),
        partes,
      };
    })
    .filter((tema) => tema.nombre || tema.partes.length);
}

/** Mayor `orden` de todas las partes, para que las nuevas vayan al final. */
function maxOrdenPartes(asignaturas, excluirId = null) {
  let max = 0;
  for (const a of asignaturas || []) {
    if (!a || a.id === excluirId) continue;
    for (const tema of a.temas || []) {
      for (const parte of tema.partes || []) {
        const n = Number(parte.orden);
        if (Number.isFinite(n) && n > max) max = n;
      }
    }
  }
  return max;
}

/** Todas las partes de una asignatura, con su tema, en orden de prioridad. */
function partesDeAsignatura(asignatura) {
  const partes = [];
  for (const tema of (asignatura && asignatura.temas) || []) {
    for (const parte of tema.partes || []) {
      partes.push({ ...parte, temaId: tema.id, tema: tema.nombre, asignaturaId: asignatura.id });
    }
  }
  return partes.sort((a, b) => (Number(a.orden) || 0) - (Number(b.orden) || 0) || a.nombre.localeCompare(b.nombre));
}

/** Lee JSON tolerando la BOM de UTF-8 que aÃ±aden algunos editores de Windows. */
function leerJson(ruta) {
  let texto = fs.readFileSync(ruta, 'utf8');
  if (texto.charCodeAt(0) === 0xfeff) texto = texto.slice(1);
  return JSON.parse(texto);
}

function leerSiExiste(ruta) {
  try {
    return leerJson(ruta);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** Escribe a un temporal y renombra: si el proceso muere a medias, el fichero
 *  bueno sigue intacto. Nunca dejamos un state.json truncado. */
function escribirAtomico(ruta, contenido) {
  const dir = path.dirname(ruta);
  fs.mkdirSync(dir, { recursive: true });
  const temporal = path.join(dir, `.${path.basename(ruta)}.${process.pid}.tmp`);
  fs.writeFileSync(temporal, contenido, 'utf8');
  fs.renameSync(temporal, ruta);
}

/**
 * Borra los temporales que dejo una escritura a medias (el proceso murio entre
 * el write y el rename). Son ficheros ".<nombre>.<pid>.tmp" y solo se limpian al
 * arrancar: mientras el proceso vive no hay ninguno suyo en el disco, porque
 * el write y el rename son seguidos y sincronos.
 */
function limpiarTemporales(dir) {
  let nombres;
  try {
    nombres = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const borrados = [];
  for (const nombre of nombres) {
    if (!/^\..+\.\d+\.tmp$/.test(nombre)) continue;
    const ruta = path.join(dir, nombre);
    try {
      fs.unlinkSync(ruta);
      borrados.push(nombre);
    } catch {
      /* si no se puede borrar, se deja: no es grave */
    }
  }
  return borrados;
}

class Store {
  constructor(dirDatosOpcion) {
    const opts = (dirDatosOpcion && typeof dirDatosOpcion === 'object' && !Array.isArray(dirDatosOpcion))
      ? dirDatosOpcion : { dirDatos: dirDatosOpcion };
    this.browser = Boolean(opts.browser || !fs);
    this.dir = opts.dirDatos || null;
    this.rutaEstado = (this.dir && path) ? path.join(this.dir, 'state.json') : null;
    this.rutaConfig = (this.dir && path) ? path.join(this.dir, 'config.json') : null;
    this.dirBackups = (this.dir && path) ? path.join(this.dir, 'backups') : null;
    this.onSave = typeof opts.onSave === 'function' ? opts.onSave : null;
    this.onSaveConfig = typeof opts.onSaveConfig === 'function' ? opts.onSaveConfig : null;
    this.estado = opts.state || (this.rutaEstado ? leerSiExiste(this.rutaEstado) : null);
    this.config = opts.config !== undefined ? opts.config : (this.rutaConfig ? leerSiExiste(this.rutaConfig) : null);
    this.ultimoBackup = 0;
  }

  inicializar() {
    if (!this.browser && fs && this.dirBackups) {
      fs.mkdirSync(this.dirBackups, { recursive: true });
      limpiarTemporales(this.dir);
    }
    if (!this.estado) this.estado = estadoVacio();
    if (!Array.isArray(this.estado.objetivos)) this.estado.objetivos = [];
    if (!Array.isArray(this.estado.miniObjetivos)) this.estado.miniObjetivos = [];
    if (!Array.isArray(this.estado.metas)) this.estado.metas = [];
    if (!Array.isArray(this.estado.tareas)) this.estado.tareas = [];
    completarEstado(this.estado);
    if (!this.config) this.config = null;
    this.guardar();
    return this;
  }

  guardar() {
    this.estado.version = VERSION;
    if (this.browser || !fs) {
      if (this.onSave) this.onSave(this.estado);
      return;
    }
    escribirAtomico(this.rutaEstado, JSON.stringify(this.estado, null, 2));
    this.rotarBackup();
  }

  guardarConfig(config) {
    this.config = config;
    if (this.browser || !fs) {
      if (this.onSaveConfig) this.onSaveConfig(this.config);
      return;
    }
    escribirAtomico(this.rutaConfig, JSON.stringify(config, null, 2));
  }

  /** Copia de seguridad giratoria, como mucho una cada 30 segundos para no llenar
   *  la carpeta de copias identicas cuando marcas varias tareas seguidas. */
  rotarBackup() {
    if (this.browser || !fs || !this.dirBackups) return;
    const ahora = Date.now();
    if (ahora - this.ultimoBackup < 30000) return;
    this.ultimoBackup = ahora;
    const sello = new Date(ahora).toISOString().replace(/[:.]/g, '-');
    const destino = path.join(this.dirBackups, `state-${sello}.json`);
    try {
      fs.copyFileSync(this.rutaEstado, destino);
    } catch {
      return;
    }
    const ficheros = fs
      .readdirSync(this.dirBackups)
      .filter((n) => n.startsWith('state-') && n.endsWith('.json'))
      .sort();
    while (ficheros.length > NUM_BACKUPS) {
      try {
        fs.unlinkSync(path.join(this.dirBackups, ficheros.shift()));
      } catch {
        /* si no se puede borrar, seguimos */
      }
    }
  }

  listarObjetivos() {
    return this.estado.objetivos;
  }

  /**
   * El objetivo grande de una asignatura (el "Aprobar X" que crea la semilla),
   * si existe. Se usa al crear una tarea para que sume al progreso del objetivo
   * sin tener que elegirlo a mano. Si hay varios, gana el primero: la semilla
   * crea uno por asignatura.
   */
  objetivoDeAsignatura(asignaturaId) {
    if (!asignaturaId) return null;
    const objetivo = (this.estado.objetivos || []).find((o) => o.asignaturaId === asignaturaId);
    return objetivo ? objetivo.id : null;
  }

  listarTareas() {
    return this.estado.tareas;
  }

  crearTarea(datos) {
    const ahora = new Date().toISOString();
    const asignaturaId = this.asignaturaValida(datos.asignaturaId);
    const tarea = {
      id: idAleatorio(),
      titulo: String(datos.titulo || '').trim(),
      tipo: TIPOS_TAREA.some((t) => t.id === datos.tipo) ? datos.tipo : 'personal',
      asignaturaId,
      parteId: this.parteValida(asignaturaId, datos.parteId),
      objetivoId: ((datos.objetivoId && (this.estado.objetivos || []).some((o) => o.id === datos.objetivoId)) ? datos.objetivoId : null) || this.objetivoDeAsignatura(asignaturaId),
      fecha: fechaValida(datos.fecha),
      hora: horaValida(datos.hora),
      duracionMin: duracionValida(datos.duracionMin, 90),
      prioridad: prioridadValida(datos.prioridad, PRIORIDAD_POR_DEFECTO),
      hecha: false,
      notas: String(datos.notas || ''),
      plantilla: Boolean(datos.plantilla),
      generada: Boolean(datos.generada),
      // Las sesiones del plan semanal (llegar a la meta de horas hasta los
      // examenes) llevan esta marca para poder sustituirlas en bloque al
      // recalcular, sin tocar ninguna tarea tuya.
      planSemanal: Boolean(datos.planSemanal),
      // Tareas esperando en el panel de asignaturas: sin fecha ni hora hasta
      // que se arrastran al calendario. panelFila es una de las dos franjas.
      enPanel: Boolean(datos.enPanel),
      panelFila: panelFilaValida(datos.panelFila),
      // Si esta tarea es la recuperacion de una clase a la que no se fue, aqui
      // va el uid del evento. Es lo que permite poner la clase en amarillo al
      // completar el trabajo en casa.
      recuperacionUid: datos.recuperacionUid || null,
      // Las tareas que se repiten cada semana comparten serie. Es lo que permite
      // quitar las siguientes o editarlas sin tocar el resto.
      serieId: datos.serieId || null,
      creada: ahora,
      completada: null,
    };
    if (!tarea.titulo) throw new Error('La tarea necesita un tÃ­tulo');
    if (tarea.enPanel) {
      tarea.fecha = null;
      tarea.hora = null;
    } else {
      tarea.panelFila = 1;
    }
    this.estado.tareas.push(tarea);
    this.guardar();
    return tarea;
  }

  /**
   * Crea una tarea y la repite cada semana, en el mismo dia de la semana y a la
   * misma hora, hasta la fecha `hasta` (inclusive). Todas las copias comparten
   * `serieId`, asi que se pueden quitar o editar en bloque.
   *
   * Devuelve la lista de tareas creadas, no solo la primera.
   */
  crearSerie(datos, hasta) {
    const fecha = datos.fecha;
    if (!fecha) throw new Error('Una tarea que se repite necesita fecha: no se a que dia volver');
    const limite = String(hasta || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(limite)) throw new Error('La serie necesita una fecha limite valida');
    if (limite < fecha) return [];

    const serieId = idAleatorio();
    const creadas = [];
    for (let clave = fecha, guardia = 0; clave <= limite && guardia < 120; guardia++) {
      creadas.push(this.crearTarea({ ...datos, fecha: clave, serieId }));
      clave = sumarClavesFecha(clave, 7);
    }
    return creadas;
  }

  /**
   * Quita de una serie las tareas posteriores a `desde` (sin incluirla). Es lo que
   * hace el boton "quitar las siguientes" del modal: si has movido la primera al
   * dia 12, disappearsn las de las semanas siguientes que quedarian descuadradas.
   */
  quitarSerieSiguientes(serieId, desde) {
    if (!serieId) return { borradas: 0 };
    if (!desde || !/^\d{4}-\d{2}-\d{2}$/.test(desde)) throw new Error('Falta la fecha desde la que quitar las siguientes');
    const antes = this.estado.tareas.length;
    this.estado.tareas = this.estado.tareas.filter((t) => !(t.serieId === serieId && t.fecha && t.fecha > desde));
    const borradas = antes - this.estado.tareas.length;
    if (borradas) this.guardar();
    return { borradas };
  }

  /** Las tareas que comparten serie con esta, ordenadas por fecha. */
  serieDe(tarea) {
    if (!tarea || !tarea.serieId) return [];
    return this.estado.tareas.filter((t) => t.serieId === tarea.serieId).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
  }

  editarTarea(id, cambios) {
    const tarea = this.estado.tareas.find((t) => t.id === id);
    if (!tarea) throw new Error('No existe esa tarea');
    if ('titulo' in cambios) {
      const titulo = String(cambios.titulo ?? '').trim();
      if (!titulo) throw new Error('La tarea necesita un tÃ­tulo');
      tarea.titulo = titulo;
    }
    if ('tipo' in cambios && TIPOS_TAREA.some((t) => t.id === cambios.tipo)) tarea.tipo = cambios.tipo;
    if ('asignaturaId' in cambios) tarea.asignaturaId = this.asignaturaValida(cambios.asignaturaId);
    if ('asignaturaId' in cambios || 'parteId' in cambios) {
      tarea.parteId = this.parteValida(tarea.asignaturaId, 'parteId' in cambios ? cambios.parteId : tarea.parteId);
    }
    if ('objetivoId' in cambios) tarea.objetivoId = (cambios.objetivoId && (this.estado.objetivos || []).some((o) => o.id === cambios.objetivoId)) ? cambios.objetivoId : null;
    if ('notas' in cambios) tarea.notas = String(cambios.notas ?? '');
    if ('enPanel' in cambios) tarea.enPanel = Boolean(cambios.enPanel);
    if (('fecha' in cambios && cambios.fecha) || ('hora' in cambios && cambios.hora)) tarea.enPanel = false;
    if ('panelFila' in cambios) tarea.panelFila = panelFilaValida(cambios.panelFila);
    if ('fecha' in cambios) tarea.fecha = fechaValida(cambios.fecha);
    if ('hora' in cambios) tarea.hora = horaValida(cambios.hora);
    if ('duracionMin' in cambios) tarea.duracionMin = duracionValida(cambios.duracionMin, tarea.duracionMin || 90);
    if ('prioridad' in cambios) tarea.prioridad = prioridadValida(cambios.prioridad, tarea.prioridad ?? PRIORIDAD_POR_DEFECTO);
    if ('hecha' in cambios) {
      const hecha = Boolean(cambios.hecha);
      tarea.hecha = hecha;
      tarea.completada = hecha ? new Date().toISOString() : null;
    }
    if ('recuperacionUid' in cambios) tarea.recuperacionUid = cambios.recuperacionUid || null;
    // Una tarea del panel no puede tener fecha ni hora, y una tarea del
    // calendario no guarda fila: asi un PATCH con solo fecha la saca del panel.
    if (tarea.enPanel) {
      tarea.fecha = null;
      tarea.hora = null;
    } else {
      tarea.panelFila = 1;
    }
    this.guardar();
    return tarea;
  }

  /** Busca la tarea de recuperacion de una clase perdida, si sigue viva. */
  tareaDeRecuperacion(uid) {
    return this.estado.tareas.find((t) => t.recuperacionUid === uid) || null;
  }

  /** Quita la tarea de recuperacion de una clase, sin tocar el resto. */
  borrarRecuperacion(uid) {
    const antes = this.estado.tareas.length;
    this.estado.tareas = this.estado.tareas.filter((t) => t.recuperacionUid !== uid);
    const borradas = antes - this.estado.tareas.length;
    if (borradas) this.guardar();
    return { borradas };
  }

  /**
   * Cambia la prioridad de golpe a todas las tareas que se llamen igual.
   *
   * "Repaso de mates" son 12 tareas sueltas en 12 semanas: bajarlas una a una
   * es absurdo. El titulo se compara tal cual, sin regex, porque aqui el
   * usuario pone texto y no un patron.
   */
  prioridadPorTitulo(titulo, prioridad, excluirId = null) {
    const limpio = String(titulo ?? '').trim();
    if (!limpio) throw new Error('Necesito el tÃ­tulo de las tareas a las que aplicar la prioridad');
    const nuevo = prioridadValida(prioridad, PRIORIDAD_POR_DEFECTO);
    const cambios = this.estado.tareas.filter((t) => t.titulo === limpio && t.id !== excluirId);
    for (const t of cambios) t.prioridad = nuevo;
    if (cambios.length) this.guardar();
    return { titulo: limpio, prioridad: nuevo, cambiadas: cambios.length };
  }

  /** Cuantas tareas tienen exactamente ese titulo, para ofrecerlo en el modal. */
  contarPorTitulo(titulo, excluirId = null) {
    const limpio = String(titulo ?? '').trim();
    if (!limpio) return 0;
    return this.estado.tareas.filter((t) => t.titulo === limpio && t.id !== excluirId).length;
  }

  borrarTarea(id) {
    const antes = this.estado.tareas.length;
    this.estado.tareas = this.estado.tareas.filter((t) => t.id !== id);
    if (this.estado.tareas.length === antes) throw new Error('No existe esa tarea');
    this.guardar();
    return { borradas: antes - this.estado.tareas.length };
  }

  borrarPlantillas() {
    const antes = this.estado.tareas.length;
    this.estado.tareas = this.estado.tareas.filter((t) => !t.plantilla);
    const borradas = antes - this.estado.tareas.length;
    this.guardar();
    return { borradas };
  }

  /** Borra de una vez todas las tareas cuyo titulo encaja, sin escribir el
   *  estado en cada una. Devuelve cuantas se fueron. */
  borrarTareasConTitulo(patron, soloPlantillas = false) {
    const regex = patron instanceof RegExp ? patron : new RegExp(patron);
    const antes = this.estado.tareas.length;
    this.estado.tareas = this.estado.tareas.filter((t) => !(regex.test(t.titulo) && (!soloPlantillas || t.plantilla)));
    const borradas = antes - this.estado.tareas.length;
    if (borradas) this.guardar();
    return borradas;
  }

  /** Quita solo las plantillas de una asignatura, para poder regenerarlas
   *  sin perder las tareas que hayas creado a mano. */
  borrarPlantillasDeAsignatura(asignaturaId) {
    const antes = this.estado.tareas.length;
    this.estado.tareas = this.estado.tareas.filter((t) => !(t.plantilla && t.asignaturaId === asignaturaId));
    return antes - this.estado.tareas.length;
  }

  crearObjetivo(datos) {
    const objetivo = {
      id: idAleatorio(),
      titulo: String(datos.titulo || '').trim(),
      asignaturaId: datos.asignaturaId || null,
      fin: datos.fin || null,
      horasNecesarias: horasValidas(datos.horasNecesarias),
      diasPreferidos: diasValidos(datos.diasPreferidos),
      minutosSesion: minutosSesionValido(datos.minutosSesion),
      topeHorasDia: topeHorasValido(datos.topeHorasDia),
      notas: String(datos.notas || ''),
      creado: new Date().toISOString(),
    };
    if (!objetivo.titulo) throw new Error('El objetivo necesita un tÃ­tulo');
    this.estado.objetivos.push(objetivo);
    this.guardar();
    return objetivo;
  }

  editarObjetivo(id, cambios) {
    const objetivo = this.estado.objetivos.find((o) => o.id === id);
    if (!objetivo) throw new Error('No existe ese objetivo');
    if ('titulo' in cambios) {
      const titulo = String(cambios.titulo ?? '').trim();
      if (!titulo) throw new Error('El objetivo necesita un tÃ­tulo');
      objetivo.titulo = titulo;
    }
    if ('asignaturaId' in cambios) objetivo.asignaturaId = cambios.asignaturaId || null;
    if ('notas' in cambios) objetivo.notas = String(cambios.notas ?? '');
    if ('fin' in cambios) objetivo.fin = cambios.fin || null;
    if ('horasNecesarias' in cambios) objetivo.horasNecesarias = horasValidas(cambios.horasNecesarias);
    if ('diasPreferidos' in cambios) objetivo.diasPreferidos = diasValidos(cambios.diasPreferidos);
    if ('minutosSesion' in cambios) objetivo.minutosSesion = minutosSesionValido(cambios.minutosSesion);
    if ('topeHorasDia' in cambios) objetivo.topeHorasDia = topeHorasValido(cambios.topeHorasDia);
    this.guardar();
    return objetivo;
  }

  borrarObjetivo(id) {
    const antes = this.estado.objetivos.length;
    this.estado.objetivos = this.estado.objetivos.filter((o) => o.id !== id);
    if (this.estado.objetivos.length === antes) throw new Error('No existe ese objetivo');
    this.estado.tareas = this.estado.tareas.filter((t) => !(t.generada && t.objetivoId === id && t.planSemanal));
    for (const t of this.estado.tareas) {
      if (t.objetivoId === id) t.objetivoId = null;
    }
    this.guardar();
    return { borradas: antes - this.estado.objetivos.length };
  }

  /* --------------------------------------------------- mini objetivos (bloc) */
  // Son los "pequeÃ±os objetivos": un bloc de pendientes con fecha opcional y
  // checkbox, nada que ver con los objetivos grandes del planificador. Viven
  // en el mismo state.json solo porque aprovechan los backups y el exportar.

  listarMiniObjetivos() {
    return this.estado.miniObjetivos;
  }

  crearMiniObjetivo(datos) {
    const titulo = String(datos.titulo || '').trim();
    if (!titulo) throw new Error('El objetivo necesita un tÃ­tulo');
    const item = {
      id: idAleatorio(),
      titulo,
      hecha: false,
      fecha: fechaValida(datos.fecha) ? datos.fecha : null,
      creada: new Date().toISOString(),
    };
    this.estado.miniObjetivos.push(item);
    this.guardar();
    return item;
  }

  editarMiniObjetivo(id, cambios) {
    const item = this.estado.miniObjetivos.find((m) => m.id === id);
    if (!item) throw new Error('No existe ese objetivo');
    if ('titulo' in cambios) {
      const titulo = String(cambios.titulo ?? '').trim();
      if (!titulo) throw new Error('El objetivo necesita un tÃ­tulo');
      item.titulo = titulo;
    }
    if ('fecha' in cambios) item.fecha = fechaValida(cambios.fecha);
    if ('hecha' in cambios) item.hecha = Boolean(cambios.hecha);
    this.guardar();
    return item;
  }

  borrarMiniObjetivo(id) {
    const antes = this.estado.miniObjetivos.length;
    this.estado.miniObjetivos = this.estado.miniObjetivos.filter((m) => m.id !== id);
    if (this.estado.miniObjetivos.length === antes) throw new Error('No existe ese objetivo');
    this.guardar();
    return { borradas: antes - this.estado.miniObjetivos.length };
  }

  /* --------------------------------------------- metas (grandes metas) */
  // Metas personales de largo plazo con progreso numerico (press banca 100 kg,
  // media maraton sub 2 h...). No tienen nada que ver con los objetivos de
  // estudio del planificador: viven en su propia lista para no mezclarse.

  listarMetas() {
    return this.estado.metas;
  }

  crearMeta(datos) {
    const titulo = String(datos.titulo || '').trim();
    if (!titulo) throw new Error('La meta necesita un tÃ­tulo');
    const meta = {
      id: idAleatorio(),
      titulo,
      categoria: categoriaValida(datos.categoria),
      unidad: String(datos.unidad || '').trim().slice(0, 12),
      valorInicial: numeroMeta(datos.valorInicial, 0),
      valorMeta: numeroMeta(datos.valorMeta, 0),
      valorActual: numeroMeta(datos.valorActual, null),
      fin: fechaValida(datos.fin) ? datos.fin : null,
      notas: String(datos.notas || ''),
      conseguida: Boolean(datos.conseguida),
      creada: new Date().toISOString(),
    };
    if (meta.valorActual === null) meta.valorActual = meta.valorInicial;
    this.estado.metas.push(meta);
    this.guardar();
    return meta;
  }

  editarMeta(id, cambios) {
    const meta = this.estado.metas.find((m) => m.id === id);
    if (!meta) throw new Error('No existe esa meta');
    if ('titulo' in cambios) {
      const titulo = String(cambios.titulo ?? '').trim();
      if (!titulo) throw new Error('La meta necesita un tÃ­tulo');
      meta.titulo = titulo;
    }
    if ('categoria' in cambios) meta.categoria = categoriaValida(cambios.categoria);
    if ('unidad' in cambios) meta.unidad = String(cambios.unidad ?? '').trim().slice(0, 12);
    if ('valorInicial' in cambios) meta.valorInicial = numeroMeta(cambios.valorInicial, meta.valorInicial);
    if ('valorMeta' in cambios) meta.valorMeta = numeroMeta(cambios.valorMeta, meta.valorMeta);
    if ('valorActual' in cambios) meta.valorActual = numeroMeta(cambios.valorActual, meta.valorActual);
    if ('fin' in cambios) meta.fin = fechaValida(cambios.fin) ? cambios.fin : null;
    if ('notas' in cambios) meta.notas = String(cambios.notas ?? '');
    if ('conseguida' in cambios) meta.conseguida = Boolean(cambios.conseguida);
    this.guardar();
    return meta;
  }

  borrarMeta(id) {
    const antes = this.estado.metas.length;
    this.estado.metas = this.estado.metas.filter((m) => m.id !== id);
    if (this.estado.metas.length === antes) throw new Error('No existe esa meta');
    this.guardar();
    return { borradas: antes - this.estado.metas.length };
  }

  /** Reemplaza las tareas de plantilla de una asignatura sin tocar las reales. */
  /* ------------------------------------------------------------ asignaturas */

  listarAsignaturas() {
    return this.config && Array.isArray(this.config.asignaturas) ? this.config.asignaturas : [];
  }

  /**
   * Una asignatura solo vale si esta en la configuracion. Si la configuracion
   * aun no tiene asignaturas (primer arranque, importacion o tests) se respeta
   * el id tal cual: las tareas se pueden crear antes de configurar el curso.
   */
  asignaturaValida(asignaturaId) {
    const id = String(asignaturaId || '').trim();
    if (!id) return null;
    const lista = Array.isArray(this.config?.asignaturas) ? this.config.asignaturas : [];
    if (!lista.length) return id;
    return lista.some((a) => a.id === id) ? id : null;
  }

  /** Una parte solo vale si pertenece a la asignatura de la tarea. */
  parteValida(asignaturaId, parteId) {
    const id = String(parteId || '').trim();
    if (!id || !asignaturaId) return null;
    const asignatura = this.listarAsignaturas().find((a) => a.id === asignaturaId);
    if (!asignatura) return null;
    return partesDeAsignatura(asignatura).some((p) => p.id === id) ? id : null;
  }

  /** Cola global de partes (las de todas las asignaturas) ordenada por prioridad. */
  listarPartes() {
    const partes = [];
    for (const asignatura of this.listarAsignaturas()) {
      for (const parte of partesDeAsignatura(asignatura)) {
        partes.push({
          ...parte,
          asignaturaId: asignatura.id,
          asignatura: asignatura.nombre,
          corto: asignatura.corto || asignatura.nombre,
          color: asignatura.color,
        });
      }
    }
    return partes.sort(
      (a, b) =>
        (Number(a.orden) || 0) - (Number(b.orden) || 0) ||
        a.asignatura.localeCompare(b.asignatura) ||
        a.nombre.localeCompare(b.nombre),
    );
  }

  /** Guarda la cola tal cual llega: el primer id queda arriba y el ultimo abajo. */
  ordenarPartes(ids) {
    const lista = Array.isArray(ids) ? ids.map(String) : [];
    let orden = 1;
    for (const id of lista) {
      const parte = this.buscarParte(id);
      if (parte) parte.parte.orden = orden++;
    }
    // Las que no venian en la lista (por ejemplo, creadas desde otra pestaÃ±a)
    // se quedan detras, sin perder su sitio relativo.
    const resto = this.listarPartes().filter((p) => !lista.includes(p.id));
    for (const p of resto) {
      const parte = this.buscarParte(p.id);
      if (parte) parte.parte.orden = orden++;
    }
    this.guardarConfig(this.config);
    return this.listarPartes();
  }

  /** Marca una parte como hecha (o la reabre) y la manda al final de la cola. */
  marcarParte(parteId, hecha) {
    const encontrada = this.buscarParte(parteId);
    if (!encontrada) throw new Error('No existe esa parte de la asignatura');
    encontrada.parte.hecha = Boolean(hecha);
    encontrada.parte.orden = maxOrdenPartes(this.listarAsignaturas()) + 1;
    this.guardarConfig(this.config);
    return encontrada.parte;
  }

  buscarParte(parteId) {
    const id = String(parteId || '');
    for (const asignatura of this.listarAsignaturas()) {
      for (const tema of asignatura.temas || []) {
        const parte = (tema.partes || []).find((p) => p.id === id);
        if (parte) return { asignatura, tema, parte };
      }
    }
    return null;
  }

  /**
   * Alta de una asignatura a mano. Las que vienen del feed de la universidad tambien se
   * pueden editar y borrar desde aqui, asi que no damos por hecho de donde salio.
   */
  crearAsignatura(datos) {
    // No inventamos una config vacia: guardarConfig() reescribe el fichero entero y
    // nos llevariamos por delante ualUrl, puerto, zona o la URL de Google.
    if (!this.config) throw new Error('No hay configuraciÃ³n cargada');
    if (!Array.isArray(this.config.asignaturas)) this.config.asignaturas = [];
    const nombre = String(datos.nombre || '').trim();
    if (!nombre) throw new Error('La asignatura necesita un nombre');
    if (this.config.asignaturas.some((a) => a.nombre.toLowerCase() === nombre.toLowerCase())) {
      throw new Error(`Ya existe la asignatura "${nombre}"`);
    }
    const asignatura = {
      id: idAleatorio(),
      nombre,
      corto: String(datos.corto || '').trim() || nombre,
      color: colorValida(datos.color, this.config.asignaturas.length),
      semestre: String(datos.semestre || '1').trim() || '1',
      activa: datos.activa === undefined ? true : Boolean(datos.activa),
      tipo: tipoValido(datos.tipo),
      enlace: urlValida(datos.enlace),
      temas: normalizarTemas(datos.temas, maxOrdenPartes(this.config.asignaturas)),
    };
    this.config.asignaturas.push(asignatura);
    this.guardarConfig(this.config);
    return asignatura;
  }

  editarAsignatura(id, cambios) {
    const asignatura = this.listarAsignaturas().find((a) => a.id === id);
    if (!asignatura) throw new Error('No existe esa asignatura');
    if ('nombre' in cambios) {
      const nombre = String(cambios.nombre ?? '').trim();
      if (!nombre) throw new Error('La asignatura necesita un nombre');
      const repetida = this.listarAsignaturas().some(
        (a) => a.id !== id && a.nombre.toLowerCase() === nombre.toLowerCase(),
      );
      if (repetida) throw new Error(`Ya existe la asignatura "${nombre}"`);
      asignatura.nombre = nombre;
    }
    if ('corto' in cambios) asignatura.corto = String(cambios.corto ?? '').trim() || asignatura.nombre;
    if ('color' in cambios) asignatura.color = colorValida(cambios.color, 0);
    if ('semestre' in cambios) asignatura.semestre = String(cambios.semestre ?? '1').trim() || '1';
    if ('activa' in cambios) asignatura.activa = Boolean(cambios.activa);
    if ('tipo' in cambios) asignatura.tipo = tipoValido(cambios.tipo, asignatura.tipo || 'campus');
    if ('enlace' in cambios) asignatura.enlace = urlValida(cambios.enlace);
    if ('temas' in cambios) {
      // Los ids se conservan; las partes que hayan desaparecido sueltan sus
      // tareas del subtema, pero la tarea sigue siendo de la asignatura.
      const antes = new Set(partesDeAsignatura(asignatura).map((p) => p.id));
      asignatura.temas = normalizarTemas(cambios.temas, maxOrdenPartes(this.listarAsignaturas(), asignatura.id));
      const despues = new Set(partesDeAsignatura(asignatura).map((p) => p.id));
      for (const t of this.estado.tareas) {
        if (t.parteId && antes.has(t.parteId) && !despues.has(t.parteId) && t.asignaturaId === id) t.parteId = null;
      }
    }
    this.guardarConfig(this.config);
    this.guardar();
    return asignatura;
  }

  /**
   * Borrar una asignatura es DEFINITIVO. Para no dejar tareas colgadas de un id
   * que ya no existe, las sueltas de la asignatura y se llevan sus plantillas
   * (que se pueden volver a generar desde la semilla). Las tareas que hayas
   * creado a mano se conservan, pero sin asignatura.
   */
  borrarAsignatura(id) {
    const asignaturas = this.listarAsignaturas();
    if (!asignaturas.some((a) => a.id === id)) throw new Error('No existe esa asignatura');

    // Primero se_localizan las plantillas y se borran: si primero se sueltan todas
    // las tareas con `asignaturaId = null`, el filtro de plantillas no encontraria
    // ninguna y las plantillas se quedarian colgando sin asignatura.
    const idsPlantilla = new Set(
      this.estado.tareas.filter((t) => t.asignaturaId === id && t.plantilla).map((t) => t.id),
    );
    const antesTareas = this.estado.tareas.length;
    this.estado.tareas = this.estado.tareas.filter((t) => !idsPlantilla.has(t.id));
    const plantillasBorradas = antesTareas - this.estado.tareas.length;

    let tareasSueltas = 0;
    for (const t of this.estado.tareas) {
      if (t.asignaturaId === id) {
        t.asignaturaId = null;
        t.parteId = null;
        tareasSueltas++;
      }
    }

    let objetivosSueltos = 0;
    for (const o of this.estado.objetivos) {
      if (o.asignaturaId === id) {
        o.asignaturaId = null;
        objetivosSueltos++;
      }
    }

    this.config.asignaturas = asignaturas.filter((a) => a.id !== id);
    this.guardarConfig(this.config);
    this.guardar();
    return { plantillasBorradas, tareasSueltas, objetivosSueltos };
  }

  /* ------------------------------------------------------------- plantillas */

  reemplazarPlantillas(asignaturaId, tareas) {
    this.estado.tareas = this.estado.tareas.filter((t) => !(t.plantilla && t.asignaturaId === asignaturaId));
    const ahora = new Date().toISOString();
    for (const datos of tareas) {
      if (!datos.titulo) continue;
      this.estado.tareas.push({
        id: idAleatorio(),
        titulo: datos.titulo,
        tipo: TIPOS_TAREA.some((t) => t.id === datos.tipo) ? datos.tipo : 'lectura',
        asignaturaId: datos.asignaturaId ?? asignaturaId ?? null,
        objetivoId: datos.objetivoId ?? null,
        fecha: fechaValida(datos.fecha),
        hora: horaValida(datos.hora),
        duracionMin: duracionValida(datos.duracionMin, 90),
        prioridad: prioridadValida(datos.prioridad, PRIORIDAD_POR_DEFECTO),
        hecha: false,
        notas: datos.notas || '',
        plantilla: true,
        generada: false,
        creada: ahora,
        completada: null,
      });
    }
    this.guardar();
    return { total: this.estado.tareas.length };
  }

  /**
   * Vuelve a colocar las sesiones de un objetivo. Borra solo las que generate
   * el propio planificador, nunca las que hayas creado a mano, y por eso se
   * puede repetir tantas veces como quieras sin duplicar nada.
   */
  replaceSesionesObjetivo(objetivoId, bloques, { titulo = 'Sesion de estudio', tipo = 'repaso' } = {}) {
    const objetivo = this.estado.objetivos.find((o) => o.id === objetivoId);
    if (!objetivo) throw new Error('No existe ese objetivo');
    const antes = this.estado.tareas.length;
    this.estado.tareas = this.estado.tareas.filter((t) => !(t.generada && t.objetivoId === objetivoId));
    const quitadas = antes - this.estado.tareas.length;

    const ahora = new Date().toISOString();
    let creadas = 0;
    for (const b of bloques) {
      if (!fechaValida(b.fecha) || !horaValida(b.hora)) continue;
      this.estado.tareas.push({
        id: idAleatorio(),
        titulo: `${titulo} Â· ${objetivo.titulo}`,
        tipo: TIPOS_TAREA.some((t) => t.id === tipo) ? tipo : 'repaso',
        asignaturaId: objetivo.asignaturaId || null,
        objetivoId: objetivo.id,
        fecha: b.fecha,
        hora: b.hora,
        duracionMin: duracionValida(b.duracionMin, 90),
        prioridad: prioridadValida(b.prioridad, PRIORIDAD_POR_DEFECTO),
        hecha: false,
        notas: `Sesion generada para "${objetivo.titulo}"`,
        plantilla: false,
        generada: true,
        creada: ahora,
        completada: null,
      });
      creadas++;
    }
    this.guardar();
    return { creadas, quitadas, objetivoId };
  }

  /** Quita las sesiones generadas de un objetivo sin tocar el resto. */
  borrarSesionesObjetivo(objetivoId) {
    const antes = this.estado.tareas.length;
    this.estado.tareas = this.estado.tareas.filter((t) => !(t.generada && t.objetivoId === objetivoId));
    const borradas = antes - this.estado.tareas.length;
    this.guardar();
    return { borradas };
  }

  /**
   * Sustituye el plan de estudio semanal. Borra solo las sesiones que genero el
   * propio plan (planSemanal) y crea las nuevas, asi que se puede recalcular
   * tantas veces como quieras sin duplicar nada ni tocar tus tareas.
   */
  replacePlanSemanal(sesiones) {
    const antes = this.estado.tareas.length;
    this.estado.tareas = this.estado.tareas.filter((t) => !t.planSemanal);
    const quitadas = antes - this.estado.tareas.length;

    const ahora = new Date().toISOString();
    let creadas = 0;
    for (const s of sesiones) {
      if (!fechaValida(s.fecha) || !horaValida(s.hora)) continue;
      this.estado.tareas.push({
        id: idAleatorio(),
        titulo: 'SesiÃ³n de estudio',
        tipo: 'repaso',
        asignaturaId: s.asignaturaId || null,
        objetivoId: null,
        fecha: s.fecha,
        hora: s.hora,
        duracionMin: duracionValida(s.duracionMin, MINUTOS_SESION_POR_DEFECTO),
        prioridad: PRIORIDAD_POR_DEFECTO,
        hecha: false,
        notas: 'SesiÃ³n del plan semanal para llegar a la meta de horas hasta los exÃ¡menes.',
        plantilla: false,
        generada: false,
        planSemanal: true,
        recuperacionUid: null,
        serieId: null,
        creada: ahora,
        completada: null,
      });
      creadas++;
    }
    this.guardar();
    return { creadas, quitadas };
  }

  exportar() {
    return JSON.stringify({ ...this.estado, exportado: new Date().toISOString() }, null, 2);
  }

  /**
   * Importa un estado. No se fia del archivo: un json editado a mano puede traer
   * tareas sin id, sin titulo o con ids repetidos, y eso dejaria la app con
   * tareas que no se pueden editar ni borrar. Aqui se normaliza todo.
   */
  importar(contenido) {
    const datos = typeof contenido === 'string' ? JSON.parse(contenido) : contenido;
    if (!datos || !Array.isArray(datos.tareas) || !Array.isArray(datos.objetivos)) {
      throw new Error('El archivo no tiene la forma de un estado de esta app');
    }

    const usados = new Set();
    const unico = (id) => {
      let candidato = id ? String(id) : idAleatorio();
      while (usados.has(candidato)) candidato = idAleatorio();
      usados.add(candidato);
      return candidato;
    };

    const objetivos = datos.objetivos
      .map((o) => ({
        id: unico(o.id),
        titulo: String(o.titulo ?? '').trim(),
        asignaturaId: o.asignaturaId || null,
        fin: fechaValida(o.fin) ? o.fin : null,
        horasNecesarias: horasValidas(o.horasNecesarias),
        diasPreferidos: diasValidos(o.diasPreferidos),
        minutosSesion: minutosSesionValido(o.minutosSesion),
        topeHorasDia: topeHorasValido(o.topeHorasDia),
        notas: String(o.notas ?? ''),
        creado: o.creado || new Date().toISOString(),
      }))
      .filter((o) => o.titulo);

    const tareas = datos.tareas
      .map((t) => ({
        id: unico(t.id),
        titulo: String(t.titulo ?? '').trim(),
        tipo: TIPOS_TAREA.some((x) => x.id === t.tipo) ? t.tipo : 'personal',
        asignaturaId: t.asignaturaId || null,
        parteId: t.parteId || null,
        objetivoId: t.objetivoId || null,
        fecha: fechaValida(t.fecha),
        hora: horaValida(t.hora),
        duracionMin: duracionValida(t.duracionMin, 90),
        // Sin esta linea, importar una copia dejaba TODAS las tareas en la
        // prioridad por defecto: las estrellas se perdian al restaurar.
        prioridad: prioridadValida(t.prioridad, PRIORIDAD_POR_DEFECTO),
        hecha: Boolean(t.hecha),
        notas: String(t.notas ?? ''),
        plantilla: Boolean(t.plantilla),
        generada: Boolean(t.generada),
        planSemanal: Boolean(t.planSemanal),
        recuperacionUid: t.recuperacionUid || null,
        serieId: t.serieId || null,
        recuperacionUid: t.recuperacionUid || null,
        creada: t.creada || new Date().toISOString(),
        completada: t.completada || null,
      }))
      .filter((t) => t.titulo);

    const miniObjetivos = (Array.isArray(datos.miniObjetivos) ? datos.miniObjetivos : [])
      .map((m) => ({
        id: unico(m.id),
        titulo: String(m.titulo ?? '').trim(),
        hecha: Boolean(m.hecha),
        fecha: fechaValida(m.fecha) ? m.fecha : null,
        creada: m.creada || new Date().toISOString(),
      }))
      .filter((m) => m.titulo);

    const metas = (Array.isArray(datos.metas) ? datos.metas : [])
      .map((m) => ({
        id: unico(m.id),
        titulo: String(m.titulo ?? '').trim(),
        categoria: categoriaValida(m.categoria),
        unidad: String(m.unidad ?? '').trim().slice(0, 12),
        valorInicial: numeroMeta(m.valorInicial, 0),
        valorMeta: numeroMeta(m.valorMeta, 0),
        valorActual: numeroMeta(m.valorActual, null),
        fin: fechaValida(m.fin) ? m.fin : null,
        notas: String(m.notas ?? ''),
        conseguida: Boolean(m.conseguida),
        creada: m.creada || new Date().toISOString(),
      }))
      .filter((m) => m.titulo);
    for (const m of metas) if (m.valorActual === null) m.valorActual = m.valorInicial;

    // Un objetivoId que no existe dejaria la barra de progreso en un id fantasma.
    const idsObjetivo = new Set(objetivos.map((o) => o.id));
    for (const t of tareas) if (t.objetivoId && !idsObjetivo.has(t.objetivoId)) t.objetivoId = null;

    this.estado = {
      version: VERSION,
      objetivos,
      miniObjetivos,
      metas,
      tareas,
      creado: datos.creado || new Date().toISOString(),
    };
    completarEstado(this.estado);
    this.guardar();
    return {
      objetivos: objetivos.length,
      miniObjetivos: miniObjetivos.length,
      metas: metas.length,
      tareas: tareas.length,
      descartados: datos.objetivos.length + datos.tareas.length - objetivos.length - tareas.length
        + ((datos.miniObjetivos || []).length - miniObjetivos.length)
        + ((datos.metas || []).length - metas.length),
    };
  }
}

/** Una fecha solo vale si es AAAA-MM-DD y existe de verdad (rechaza 2026-02-30). */
function fechaValida(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return null;
  const [a, m, d] = valor.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const t = new Date(Date.UTC(a, m - 1, d));
  if (t.getUTCFullYear() !== a || t.getUTCMonth() + 1 !== m || t.getUTCDate() !== d) return null;
  return valor;
}

/** Formato de sesion por defecto: bloques de 90 minutos, 3 horas al dia. */
const MINUTOS_SESION_POR_DEFECTO = 90;
const TOPE_HORAS_DIA_POR_DEFECTO = 3;

/** Prioridad por defecto de una tarea: ni urgente ni olvidable. */
const PRIORIDAD_POR_DEFECTO = 3;

/** El panel de asignaturas solo tiene dos filas. */
function panelFilaValida(valor) {
  const n = Number(valor);
  return Number.isFinite(n) && n >= 2 ? 2 : 1;
}

/** Una hora solo vale si es HH:MM entre 00:00 y 23:59. */
function horaValida(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  if (typeof valor !== 'string' || !/^\d{1,2}:\d{2}$/.test(valor)) return null;
  const [h, m] = valor.split(':').map(Number);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function duracionValida(valor, porDefecto = MINUTOS_SESION_POR_DEFECTO) {
  const n = Math.round(Number(valor));
  if (!Number.isFinite(n)) return porDefecto;
  return Math.max(15, Math.min(480, n));
}

/** Prioridad de la tarea: de 1 (puede esperar) a 5 (urgente). Un valor vacio o
 *  ausente NO es "prioridad minima": Number(null) y Number('') son 0, y sin este
 *  corte un formulario que mande null dejaria la tarea en "puede esperar". */
function prioridadValida(valor, porDefecto = PRIORIDAD_POR_DEFECTO) {
  if (valor === null || valor === undefined || valor === '') return porDefecto;
  const n = Math.round(Number(valor));
  if (!Number.isFinite(n)) return porDefecto;
  return Math.max(1, Math.min(5, n));
}

/** Colores para dar de alta asignaturas nuevas sin que se repitan. */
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

/** Un color solo vale si es #RRGGBB. Si no, se elige de la paleta segun el sitio. */
function colorValida(valor, indice = 0) {
  const color = String(valor || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(color)) return color.toLowerCase();
  return COLORES_ASIGNATURA[Math.abs(indice) % COLORES_ASIGNATURA.length];
}

/**
 * Enlace de una asignatura (aula virtual, repositorio...). Solo se admiten http y
 * https: se pinta en un href y no queremos que un "javascript:" acabe ejecutandose
 * al pincharlo. Si le falta el esquema le ponemos https://, que es lo que espera
 * el 99% de la gente que escribe "moodle.mi-universidad.es".
 */
function urlValida(valor) {
  const texto = String(valor || '').trim();
  if (!texto) return '';
  const conEsquema = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(texto) ? texto : `https://${texto}`;
  let url;
  try {
    url = new URL(conEsquema);
  } catch {
    throw new Error('El enlace no es una URL vÃ¡lida');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('El enlace tiene que empezar por http:// o https://');
  }
  if (!url.hostname.includes('.')) throw new Error('El enlace no parece una direcciÃ³n web (falta el dominio)');
  return url.href;
}

/** Tipo de asignatura: la del campus llega con clases del feed, la externa no. */
const TIPOS_ASIGNATURA = ['campus', 'externa'];

function tipoValido(valor, porDefecto = 'campus') {
  const tipo = String(valor || '').trim().toLowerCase();
  if (!tipo) return porDefecto;
  if (!TIPOS_ASIGNATURA.includes(tipo)) {
    throw new Error(`El tipo de asignatura solo puede ser ${TIPOS_ASIGNATURA.join(' o ')}`);
  }
  return tipo;
}

function horasValidas(valor) {
  const n = Number(valor);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

/** Dias de la semana 1..7 (lunes a domingo), sin repetir y ordenados. */
function diasValidos(valor) {
  const lista = Array.isArray(valor) ? valor : valor === null || valor === undefined || valor === '' ? [] : String(valor).split(',');
  return [...new Set(lista.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort((a, b) => a - b);
}

function minutosSesionValido(valor) {
  const n = Math.round(Number(valor));
  if (!Number.isFinite(n)) return MINUTOS_SESION_POR_DEFECTO;
  return Math.max(15, Math.min(480, n));
}

function topeHorasValido(valor) {
  const n = Number(valor);
  if (!Number.isFinite(n) || n <= 0) return TOPE_HORAS_DIA_POR_DEFECTO;
  return Math.max(0.25, Math.min(12, Math.round(n * 100) / 100));
}

/** Categorias fijas de una gran meta. */
const CATEGORIAS_META = ['salud', 'estudios', 'personal', 'otro'];

function categoriaValida(valor) {
  const c = String(valor || '').trim().toLowerCase();
  return CATEGORIAS_META.includes(c) ? c : 'otro';
}

/** Numero de una meta (inicial, meta o actual). Un valor vacio o no numerico
 *  cae al valor por defecto: Number(null) y Number('') son 0, y no queremos que
 *  un formulario vacio convierta la meta en cero sin querer. */
function numeroMeta(valor, porDefecto = 0) {
  if (valor === null || valor === undefined || valor === '') return porDefecto;
  const n = Number(valor);
  if (!Number.isFinite(n)) return porDefecto;
  return Math.round(n * 100) / 100;
}

/**
 * Rellena los campos que hayan APPEARIDO despues de guardar el estado. Sin esto,
 * un state.json de antes de las horas por tarea se leeria con `undefined` en
 * todos lados y la rejilla semanal no tendria nada que pintar.
 */
function completarEstado(estado) {
  if (!Array.isArray(estado.metas)) estado.metas = [];
  if (!Array.isArray(estado.objetivos)) estado.objetivos = [];
  if (!Array.isArray(estado.tareas)) estado.tareas = [];
  for (const m of estado.metas) {
    if (!('categoria' in m)) m.categoria = 'otro';
    if (!('unidad' in m)) m.unidad = '';
    if (!('valorInicial' in m)) m.valorInicial = 0;
    if (!('valorMeta' in m)) m.valorMeta = 0;
    if (!('valorActual' in m)) m.valorActual = m.valorInicial;
    if (!('fin' in m)) m.fin = null;
    if (!('notas' in m)) m.notas = '';
    if (!('conseguida' in m)) m.conseguida = false;
  }
  for (const o of estado.objetivos) {
    if (!('horasNecesarias' in o)) o.horasNecesarias = null;
    if (!('diasPreferidos' in o)) o.diasPreferidos = [];
    if (!('minutosSesion' in o)) o.minutosSesion = MINUTOS_SESION_POR_DEFECTO;
    if (!('topeHorasDia' in o)) o.topeHorasDia = TOPE_HORAS_DIA_POR_DEFECTO;
  }
  for (const t of estado.tareas) {
    if (!('parteId' in t)) t.parteId = null;
    if (!('hora' in t)) t.hora = null;
    if (!('duracionMin' in t)) t.duracionMin = MINUTOS_SESION_POR_DEFECTO;
    if (!('generada' in t)) t.generada = false;
    if (!('planSemanal' in t)) t.planSemanal = false;
    if (!('prioridad' in t)) t.prioridad = PRIORIDAD_POR_DEFECTO;
    if (!('recuperacionUid' in t)) t.recuperacionUid = null;
    if (!('serieId' in t)) t.serieId = null;
    if (!('enPanel' in t)) t.enPanel = false;
    if (!('panelFila' in t)) t.panelFila = 1;
    if (t.enPanel) {
      t.fecha = null;
      t.hora = null;
    }
  }
  return estado;
}

/**
 * Cuatrimestre al que pertenece una fecha (o en el que estamos). El curso va de
 * septiembre a julio: el primero acaba en enero y el segundo va de febrero a
 * julio. Agosto cuenta como el primero que empieza.
 */
function cuatrimestreDe(hoy) {
  const [anio, mes] = String(hoy).split('-').map(Number);
  if (mes >= 2 && mes <= 7) {
    return { numero: 2, nombre: '2Âº cuatrimestre', desde: `${anio}-02-01`, hasta: `${anio}-07-31` };
  }
  const inicio = mes >= 8 ? anio : anio - 1;
  return { numero: 1, nombre: '1er cuatrimestre', desde: `${inicio}-09-01`, hasta: `${inicio + 1}-01-31` };
}

/** Fecha de hoy (AAAA-MM-DD) en hora local del servidor. */
function hoyLocalClave(ahora = new Date()) {
  return new Date(ahora.getTime() - ahora.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/**
 * Progreso: cuenta tarea hecha/total por objetivo, por asignatura y global.
 *
 * `desde` deja fuera las tareas anteriores al primer dia que fuiste a clase: la
 * siembra inicial del curso no debe hundir el porcentaje. `hoy` decide que
 * cuatrimestre es el actual, para enseÃ±ar el progreso de este cuatri y el total.
 */
function calcularProgreso(tareas, objetivos, asignaturas, { desde = null, hoy = hoyLocalClave() } = {}) {
  const incluidas = desde ? tareas.filter((t) => !t.fecha || t.fecha >= desde) : tareas;
  const porAsignatura = new Map();
  const porObjetivo = new Map();
  const asegurar = (mapa, clave) => {
    if (!mapa.has(clave)) mapa.set(clave, { total: 0, hechas: 0 });
    return mapa.get(clave);
  };

  for (const tarea of incluidas) {
    const filaAsignatura = asegurar(porAsignatura, tarea.asignaturaId || 'sin-asignatura');
    filaAsignatura.total++;
    if (tarea.hecha) filaAsignatura.hechas++;
    if (tarea.objetivoId) {
      const filaObjetivo = asegurar(porObjetivo, tarea.objetivoId);
      filaObjetivo.total++;
      if (tarea.hecha) filaObjetivo.hechas++;
    }
  }

  const conPorcentaje = (fila) => ({
    total: fila.total,
    hechas: fila.hechas,
    porcentaje: fila.total === 0 ? 0 : Math.round((fila.hechas / fila.total) * 100),
  });

  const vacio = { total: 0, hechas: 0 };
  const totalTareas = incluidas.length;
  const hechas = incluidas.filter((t) => t.hecha).length;

  const cuatri = cuatrimestreDe(hoy);
  const delCuatri = incluidas.filter(
    (t) => !t.fecha || (t.fecha >= cuatri.desde && t.fecha <= cuatri.hasta),
  );

  return {
    global: {
      total: totalTareas,
      hechas,
      porcentaje: totalTareas === 0 ? 0 : Math.round((hechas / totalTareas) * 100),
    },
    cuatrimestre: {
      nombre: cuatri.nombre,
      desde: cuatri.desde,
      hasta: cuatri.hasta,
      ...conPorcentaje({ total: delCuatri.length, hechas: delCuatri.filter((t) => t.hecha).length }),
    },
    asignaturas: asignaturas.map((a) => ({
      asignaturaId: a.id,
      nombre: a.nombre,
      color: a.color,
      ...conPorcentaje(porAsignatura.get(a.id) || vacio),
    })),
    sinAsignatura: conPorcentaje(porAsignatura.get('sin-asignatura') || vacio),
    objetivos: objetivos.map((o) => ({
      id: o.id,
      ...conPorcentaje(porObjetivo.get(o.id) || vacio),
    })),
  };
}

  return {
    Store,
    TIPOS_TAREA,
    COLOR_ASIGNATURA_POR_DEFECTO,
    calcularProgreso,
    leerJson,
    escribirAtomico,
    limpiarTemporales,
    estadoVacio,
    idAleatorio,
    completarEstado,
    normalizarTemas,
    partesDeAsignatura,
    horaValida,
    fechaValida,
    diasValidos,
    minutosSesionValido,
    topeHorasValido,
    prioridadValida,
    colorValida,
    COLORES_ASIGNATURA,
    MINUTOS_SESION_POR_DEFECTO,
    TOPE_HORAS_DIA_POR_DEFECTO,
    PRIORIDAD_POR_DEFECTO,
  };
});