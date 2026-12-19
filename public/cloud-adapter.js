/* Adaptador cloud: ejecuta las operaciones del store en el navegador y
 * persiste en Supabase + caché IndexedDB. Permite usar la app sin PC encendido.
 * Solo cubre las operaciones que usa el frontend (CRUD + estado/config). */
(function (root) {
  'use strict';

  const Store = root.UniStore && root.UniStore.Store;
  const Cloud = root.UniCloud;

  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function ok(data) { return Promise.resolve(data); }
  function bad(msg) { return Promise.reject(new Error(msg)); }

  function normalizarConfig(config) {
    // Mínimo para que el frontend no reviente.
    const c = (config && typeof config === 'object') ? config : {};
    if (!Array.isArray(c.asignaturas)) c.asignaturas = [];
    if (!c.zonaHoraria) c.zonaHoraria = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Madrid';
    if (!c.curso) c.curso = { inicio: '', fin: '' };
    if (typeof c.ualUrl !== 'string') c.ualUrl = '';
    if (typeof c.googleCalendarUrl !== 'string') c.googleCalendarUrl = '';
    if (!c.gimnasio || typeof c.gimnasio !== 'object') c.gimnasio = { activo: false, franjas: [] };
    return c;
  }

  class CloudAdapter {
    constructor() {
      this.store = null;
      this.ready = null;
    }

    async init() {
      if (this.ready) return this.ready;
      this.ready = this._init();
      return this.ready;
    }

    async _init() {
      if (!Store) throw new Error('Store no cargado');
      const cached = await Cloud.getCached();
      const state = (cached && cached.state) || { version: 1, objetivos: [], miniObjetivos: [], metas: [], tareas: [], creado: new Date().toISOString() };
      const config = normalizarConfig(cached && cached.config);

      this._applyingRemote = false;
      this.store = new Store({
        browser: true,
        state: clone(state),
        config: clone(config),
        onSave: (s) => {
          if (this._applyingRemote) return;
          Cloud.schedulePush(() => this.store.estado, () => this.store.config);
          Cloud.cacheLocal(clone(s), clone(this.store.config), true).catch(() => {});
        },
        onSaveConfig: (cfg) => {
          if (this._applyingRemote) return;
          Cloud.schedulePush(() => this.store.estado, () => this.store.config);
          Cloud.cacheLocal(clone(this.store.estado), clone(cfg), true).catch(() => {});
        },
      });
      this.store.inicializar();

      // Pull remoto (si hay sesión)
      if (Cloud.signedIn()) {
        const merged = await Cloud.pullAndMerge(this.store.estado, this.store.config);
        if (merged && merged.state) {
          this._applyingRemote = true;
          this.store.estado = merged.state;
          this.store.config = normalizarConfig(merged.config);
          if (!Array.isArray(this.store.estado.objetivos)) this.store.estado.objetivos = [];
          if (!Array.isArray(this.store.estado.miniObjetivos)) this.store.estado.miniObjetivos = [];
          if (!Array.isArray(this.store.estado.metas)) this.store.estado.metas = [];
          if (!Array.isArray(this.store.estado.tareas)) this.store.estado.tareas = [];
          await Cloud.cacheLocal(clone(this.store.estado), clone(this.store.config), false);
          this._applyingRemote = false;
        }
      } else {
        Cloud.setStatus(Cloud.configured() ? 'signed-out' : 'local');
      }

      // Sync al volver online
      window.addEventListener('online', () => this.syncNow());
      document.addEventListener('visibilitychange', () => { if (!document.hidden) this.syncNow(); });
      return this;
    }

    async syncNow() {
      if (!Cloud.signedIn() || !this.store) return;
      const merged = await Cloud.pullAndMerge(this.store.estado, this.store.config);
      if (merged && merged.source === 'remote') {
        this._applyingRemote = true;
        this.store.estado = merged.state;
        this.store.config = normalizarConfig(merged.config);
        await Cloud.cacheLocal(clone(this.store.estado), clone(this.store.config), false);
        this._applyingRemote = false;
        if (root.__uniAplicarEstado) root.__uniAplicarEstado(this.buildEstado());
      } else if (merged && (merged.source === 'pushed-local' || merged.source === 'pushed-local-dirty')) {
        // ya subido
      }
    }

    buildEstado() {
      // Forma compatible con /api/estado que usa el frontend.
      const cfg = normalizarConfig(this.store.config);
      const tareas = this.store.estado.tareas || [];
      const objetivos = this.store.estado.objetivos || [];
      const asignaturas = Array.isArray(cfg.asignaturas) ? cfg.asignaturas : [];
      let progreso = { global: { total: 0, hechas: 0, porcentaje: 0 }, cuatrimestre: { nombre: '', total: 0, hechas: 0, porcentaje: 0 }, asignaturas: [], sinAsignatura: { total: 0, hechas: 0, porcentaje: 0 }, objetivos: [] };
      try {
        const calc = root.UniStore && root.UniStore.calcularProgreso;
        if (calc) progreso = calc(tareas, objetivos, asignaturas, { hoy: new Date().toISOString().slice(0, 10) });
      } catch {}
      const hechas = tareas.filter(t => t.hecha).length;
      return {
        config: cfg,
        tareas,
        objetivos,
        miniObjetivos: this.store.estado.miniObjetivos || [],
        metas: this.store.estado.metas || [],
        asistencia: this.store.estado.asistencia || {},
        notasAsignatura: this.store.estado.notasAsignatura || {},
        eventosIgnorados: this.store.estado.eventosIgnorados || [],
        eventos: this.store.estado.eventos || [],
        semanas: this.store.estado.semanas || [],
        clases: [],
        resumen: { total: tareas.length, hechas, pendientes: tareas.length - hechas },
        progreso,
        ultimaSync: null,
        ultimaSyncGoogle: null,
        fuente: 'cloud',
      };
    }

    // Enruta un "api(ruta, opciones)" al store local.
    async handle(ruta, opciones) {
      await this.init();
      const metodo = (opciones && opciones.method) || 'GET';
      const cuerpo = opciones && opciones.cuerpo;
      const u = new URL(ruta, 'http://local');
      const p = u.pathname;

      // ESTADO
      if (p === '/api/estado' && metodo === 'GET') return clone(this.buildEstado());

      // CONFIG
      if (p === '/api/config' && metodo === 'PUT') {
        // Fusiona: el frontend envia solo el campo cambiado (nombre, URL...).
        const cfg = normalizarConfig({ ...(this.store.config || {}), ...(cuerpo || {}) });
        if (typeof cfg.googleIcalUrl === 'string' && cfg.googleIcalUrl.includes('•')) {
          cfg.googleIcalUrl = (this.store.config && this.store.config.googleIcalUrl) || '';
        }
        this.store.guardarConfig(cfg);
        await this.persistNow();
        return clone({ config: this.store.config });
      }

      // TAREAS
      if (p === '/api/tareas' && metodo === 'GET') return clone(this.store.listarTareas());
      if (p === '/api/tareas' && metodo === 'POST') {
        const t = this.store.crearTarea(cuerpo || {});
        await this.persistNow();
        return clone(t);
      }
      if (p === '/api/tareas/prioridad-por-titulo' && (metodo === 'POST' || metodo === 'PUT')) {
        const r = this.store.prioridadPorTitulo(cuerpo.titulo, cuerpo.prioridad, cuerpo.excluirId || null);
        await this.persistNow(); return clone(r);
      }
      if (p === '/api/tareas/quitar-serie' && metodo === 'POST') {
        const r = this.store.quitarSerieSiguientes(cuerpo.serieId, cuerpo.desde);
        await this.persistNow(); return clone(r);
      }
      if (p === '/api/tareas-plantillas/limpiar' && metodo === 'POST') {
        const r = this.store.borrarPlantillas();
        await this.persistNow(); return clone(r);
      }
      if (p === '/api/tareas/colocar-pendientes' && metodo === 'POST') {
        return clone({ colocadas: 0, mensaje: 'En modo nube coloca las tareas manualmente (la colocación automática usa el servidor local).' });
      }
      if (p === '/api/tareas/mover-dia' && metodo === 'POST') {
        // simplificado: mover tareas del día o por id
        const { fecha, id, aFecha } = cuerpo || {};
        let movidas = 0;
        if (id) {
          const t = this.store.estado.tareas.find(x => x.id === id);
          if (t && aFecha) { t.fecha = aFecha; movidas = 1; this.store.guardar(); await this.persistNow(); }
          return clone({ movidas });
        }
        if (fecha && aFecha) {
          for (const t of this.store.estado.tareas) { if (t.fecha === fecha && !t.hecha) { t.fecha = aFecha; movidas++; } }
          if (movidas) { this.store.guardar(); await this.persistNow(); }
          return clone({ movidas });
        }
        return clone({ movidas: 0 });
      }
      {
        const m = p.match(/^\/api\/tareas\/([^/]+)$/);
        if (m) {
          const id = decodeURIComponent(m[1]);
          if (metodo === 'PATCH' || metodo === 'PUT') { const t = this.store.editarTarea(id, cuerpo || {}); await this.persistNow(); return clone(t); }
          if (metodo === 'DELETE') { const r = this.store.borrarTarea(id); await this.persistNow(); return clone(r); }
        }
      }

      // OBJETIVOS
      if (p === '/api/objetivos' && metodo === 'POST') { const o = this.store.crearObjetivo(cuerpo || {}); await this.persistNow(); return clone(o); }
      {
        const m = p.match(/^\/api\/objetivos\/([^/]+)$/);
        if (m) {
          const id = decodeURIComponent(m[1]);
          if (metodo === 'PATCH' || metodo === 'PUT') { const o = this.store.editarObjetivo(id, cuerpo || {}); await this.persistNow(); return clone(o); }
          if (metodo === 'DELETE') { const r = this.store.borrarObjetivo(id); await this.persistNow(); return clone(r); }
        }
      }

      // MINI OBJETIVOS
      if (p === '/api/mini-objetivos' && metodo === 'POST') { const o = this.store.crearMiniObjetivo(cuerpo || {}); await this.persistNow(); return clone(o); }
      {
        const m = p.match(/^\/api\/mini-objetivos\/([^/]+)$/);
        if (m) {
          const id = decodeURIComponent(m[1]);
          if (metodo === 'PATCH' || metodo === 'PUT') { const o = this.store.editarMiniObjetivo(id, cuerpo || {}); await this.persistNow(); return clone(o); }
          if (metodo === 'DELETE') { const r = this.store.borrarMiniObjetivo(id); await this.persistNow(); return clone(r); }
        }
      }

      // METAS
      if (p === '/api/metas' && metodo === 'POST') { const o = this.store.crearMeta(cuerpo || {}); await this.persistNow(); return clone(o); }
      {
        const m = p.match(/^\/api\/metas\/([^/]+)$/);
        if (m) {
          const id = decodeURIComponent(m[1]);
          if (metodo === 'PATCH' || metodo === 'PUT') { const o = this.store.editarMeta(id, cuerpo || {}); await this.persistNow(); return clone(o); }
          if (metodo === 'DELETE') { const r = this.store.borrarMeta(id); await this.persistNow(); return clone(r); }
        }
      }

      // ASIGNATURAS
      if (p === '/api/asignaturas' && metodo === 'GET') return clone(this.store.listarAsignaturas());
      if (p === '/api/asignaturas' && metodo === 'POST') { const a = this.store.crearAsignatura(cuerpo || {}); await this.persistNow(); return clone(a); }
      {
        const m = p.match(/^\/api\/asignaturas\/([^/]+)$/);
        if (m) {
          const id = decodeURIComponent(m[1]);
          if (metodo === 'PATCH' || metodo === 'PUT') { const a = this.store.editarAsignatura(id, cuerpo || {}); await this.persistNow(); return clone(a); }
          if (metodo === 'DELETE') { const r = this.store.borrarAsignatura(id); await this.persistNow(); return clone(r); }
        }
      }

      // TEMAS / PARTES
      if (p === '/api/temas' && metodo === 'GET') return clone(this.store.listarPartes());
      if (p === '/api/temas/orden' && (metodo === 'POST' || metodo === 'PUT')) {
        const r = this.store.ordenarPartes((cuerpo && cuerpo.ids) || []); await this.persistNow(); return clone(r);
      }
      {
        const m = p.match(/^\/api\/temas\/([^/]+)$/);
        if (m) {
          const id = decodeURIComponent(m[1]);
          if (metodo === 'PATCH' || metodo === 'PUT') { const r = this.store.marcarParte(id, cuerpo && cuerpo.hecha); await this.persistNow(); return clone(r); }
        }
      }

      // GIMNASIO (simplificado en cloud: se guarda en estado)
      if (p.startsWith('/api/gimnasio')) {
        return this.handleGimnasio(p, metodo, cuerpo, u);
      }

      // ASISTENCIA / NOTAS / EVENTOS (estado directo)
      if (p === '/api/asistencia/prioridad-por-titulo' && (metodo === 'POST' || metodo === 'PUT')) {
        if (!this.store.estado.asistencia) this.store.estado.asistencia = {};
        // guardado simple: no rompemos
        this.store.guardar(); await this.persistNow(); return clone({ ok: true });
      }
      {
        const m = p.match(/^\/api\/asistencia\/([^/]+)$/);
        if (m) {
          const uid = decodeURIComponent(m[1]);
          if (!this.store.estado.asistencia) this.store.estado.asistencia = {};
          if (metodo === 'POST') {
            const estado = cuerpo ? cuerpo.estado : null;
            if (estado === null || estado === undefined) delete this.store.estado.asistencia[uid];
            else this.store.estado.asistencia[uid] = { ...(this.store.estado.asistencia[uid] || {}), estado };
            this.store.guardar(); await this.persistNow(); return clone({ uid, estado: this.store.estado.asistencia[uid] || null });
          }
          if (metodo === 'PATCH' || metodo === 'PUT') {
            this.store.estado.asistencia[uid] = { ...(this.store.estado.asistencia[uid] || {}), ...(cuerpo || {}) };
            this.store.guardar(); await this.persistNow(); return clone({ uid, ...this.store.estado.asistencia[uid] });
          }
        }
      }
      {
        const m = p.match(/^\/api\/notas\/([^/]+)$/);
        if (m) {
          const id = decodeURIComponent(m[1]);
          if (!this.store.estado.notasAsignatura) this.store.estado.notasAsignatura = {};
          if (metodo === 'PUT' || metodo === 'POST') { this.store.estado.notasAsignatura[id] = cuerpo || {}; this.store.guardar(); await this.persistNow(); return clone(this.store.estado.notasAsignatura[id]); }
          if (metodo === 'DELETE') { delete this.store.estado.notasAsignatura[id]; this.store.guardar(); await this.persistNow(); return clone({ ok: true }); }
          if (metodo === 'GET') return clone(this.store.estado.notasAsignatura[id] || {});
        }
      }
      {
        const m = p.match(/^\/api\/eventos\/([^/]+)\/ignorar$/);
        if (m) {
          if (!Array.isArray(this.store.estado.eventosIgnorados)) this.store.estado.eventosIgnorados = [];
          this.store.estado.eventosIgnorados.push({ uid: decodeURIComponent(m[1]), alcance: (cuerpo && cuerpo.alcance) || 'uno' });
          this.store.guardar(); await this.persistNow(); return clone({ ok: true });
        }
      }

      // Operaciones que requieren servidor/local
      if (p === '/api/refrescar' && metodo === 'POST') {
        return bad('En modo nube no se puede refrescar el calendario de tu universidad/Google desde el navegador (CORS). Usa la app de escritorio para refrescar y se sincronizará.');
      }
      if (p === '/api/semilla' && metodo === 'POST') return bad('La semilla automática está disponible en la app de escritorio/local.');
      if (p === '/api/plan-estudio' && metodo === 'POST') return bad('La planificación automática está disponible en la app de escritorio/local.');
      if (p === '/api/cierre-dia' && metodo === 'POST') return bad('El cierre de día automático está disponible en la app de escritorio/local.');
      if (p === '/api/exportar' && metodo === 'GET') return clone({ state: this.store.estado, config: this.store.config });
      if (p === '/api/importar' && metodo === 'POST') {
        const data = cuerpo || {};
        if (data.state) this.store.estado = data.state;
        if (data.config) this.store.config = normalizarConfig(data.config);
        this.store.guardar();
        this.store.guardarConfig(this.store.config);
        await this.persistNow();
        return clone({ ok: true });
      }

      return bad('Operación no disponible en modo nube: ' + metodo + ' ' + p);
    }

    async handleGimnasio(p, metodo, cuerpo, u) {
      if (!this.store.estado.gimnasio) this.store.estado.gimnasio = { sesiones: [] };
      const g = this.store.estado.gimnasio;
      if (!Array.isArray(g.sesiones)) g.sesiones = [];
      if (p === '/api/gimnasio' && metodo === 'GET') {
        return clone({ sesiones: g.sesiones, config: (this.store.config && this.store.config.gimnasio) || { activo: false, franjas: [] } });
      }
      if (p === '/api/gimnasio/alternar' && metodo === 'POST') {
        const { fecha, franja } = cuerpo || {};
        const i = g.sesiones.findIndex(s => s.fecha === fecha && s.franja === franja);
        if (i >= 0) g.sesiones.splice(i, 1); else g.sesiones.push({ fecha, franja, hecho: true });
        this.store.guardar(); await this.persistNow(); return clone({ ok: true, sesiones: g.sesiones });
      }
      if (p === '/api/gimnasio/mover' && metodo === 'POST') {
        const { fecha, franja, aFecha, aFranja } = cuerpo || {};
        const s = g.sesiones.find(x => x.fecha === fecha && x.franja === franja);
        if (s) { s.fecha = aFecha; s.franja = aFranja; this.store.guardar(); await this.persistNow(); }
        return clone({ ok: true });
      }
      if (p === '/api/gimnasio/quitar' && metodo === 'POST') {
        const { fecha, franja } = cuerpo || {};
        g.sesiones = g.sesiones.filter(s => !(s.fecha === fecha && s.franja === franja));
        this.store.guardar(); await this.persistNow(); return clone({ ok: true });
      }
      if (p === '/api/gimnasio/aplicar' && metodo === 'POST') {
        this.store.config = normalizarConfig(this.store.config);
        this.store.config.gimnasio = (cuerpo && cuerpo.gimnasio) || this.store.config.gimnasio;
        this.store.guardarConfig(this.store.config); await this.persistNow(); return clone({ ok: true });
      }
      return clone({ ok: true });
    }

    async persistNow() {
      try { await Cloud.pushNow(clone(this.store.estado), clone(this.store.config)); }
      catch { /* queda en caché dirty */ }
    }
  }

  root.UniCloudAdapter = new CloudAdapter();
})(typeof window !== 'undefined' ? window : globalThis);
