/* UniCalender cloud sync (Supabase) — sin dependencias.
 * Guarda state/config por usuario en Supabase y cachea en IndexedDB para offline.
 * Conflicto: last-write-wins por updated_at (el último guardado gana).
 */
(function (root) {
  'use strict';

  const LS_KEY = 'unicalender_cloud';

  // Configuración pública del proyecto gratuito de UniCalender. La anon key
  // es pública: la seguridad la garantiza RLS (auth.uid() = user_id).
  const SUPABASE_URL = 'https://tnvweqfgdxpbtrivkpys.supabase.co';
  const SUPABASE_ANON_KEY = 'sb_publishable_AmghlO594I0AinVWCn3wTw_dBSWH77y';

  function loadLocalConfig() {
    try { return JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch { return null; }
  }
  function saveLocalConfig(cfg) {
    localStorage.setItem(LS_KEY, JSON.stringify(cfg || {}));
  }
  function clearLocalConfig() { localStorage.removeItem(LS_KEY); }

  function uid() {
    if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'dev-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  // ---------- IndexedDB (caché local) ----------
  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('unicalender', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function idbGet(key) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readonly');
      const req = tx.objectStore('kv').get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function idbSet(key, val) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // ---------- Cliente Supabase mínimo (REST) ----------
  class Cloud {
    constructor() {
      const saved = loadLocalConfig() || {};
      this.supabaseUrl = (saved.supabaseUrl || SUPABASE_URL).replace(/\/+$/, '');
      this.supabaseAnonKey = saved.supabaseAnonKey || SUPABASE_ANON_KEY;
      this.session = saved.session || null; // {access_token, refresh_token, user}
      this.deviceId = saved.deviceId || uid();
      this.status = 'local'; // local | signed-out | syncing | synced | error | offline
      this.lastError = null;
      this._pushTimer = null;
      this._pendingPush = false;
      this._onStatus = null;
    }

    configured() {
      return Boolean(this.supabaseUrl && this.supabaseAnonKey);
    }
    signedIn() {
      return this.configured() && this.session && this.session.access_token && this.session.user;
    }
    user() { return this.session && this.session.user ? this.session.user : null; }

    persist() {
      saveLocalConfig({
        supabaseUrl: this.supabaseUrl,
        supabaseAnonKey: this.supabaseAnonKey,
        session: this.session,
        deviceId: this.deviceId,
      });
    }

    setConfig(url, anonKey) {
      this.supabaseUrl = String(url || '').trim().replace(/\/+$/, '');
      this.supabaseAnonKey = String(anonKey || '').trim();
      this.persist();
    }

    setStatus(s, err) {
      this.status = s;
      this.lastError = err || null;
      if (this._onStatus) try { this._onStatus(s, err); } catch {}
    }

    headers(auth) {
      const h = {
        'apikey': this.supabaseAnonKey,
        'Content-Type': 'application/json',
      };
      if (auth && this.session && this.session.access_token) {
        h['Authorization'] = 'Bearer ' + this.session.access_token;
      }
      return h;
    }

    async authFetch(path, options) {
      const res = await fetch(this.supabaseUrl + path, options);
      if (res.status === 401 && this.session && this.session.refresh_token) {
        const refreshed = await this.refreshSession();
        if (refreshed) {
          options.headers = { ...(options.headers || {}), 'Authorization': 'Bearer ' + this.session.access_token };
          return fetch(this.supabaseUrl + path, options);
        }
      }
      return res;
    }

    async signUp(email, password) {
      const res = await fetch(this.supabaseUrl + '/auth/v1/signup', {
        method: 'POST',
        headers: this.headers(false),
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error_description || data.msg || data.error || 'No se pudo crear la cuenta');
      if (data.access_token) {
        this.session = { access_token: data.access_token, refresh_token: data.refresh_token, user: data.user };
        this.persist();
      }
      return data;
    }

    async signIn(email, password) {
      const res = await fetch(this.supabaseUrl + '/auth/v1/token?grant_type=password', {
        method: 'POST',
        headers: this.headers(false),
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error_description || data.msg || data.error || 'No se pudo iniciar sesión');
      this.session = { access_token: data.access_token, refresh_token: data.refresh_token, user: data.user };
      this.persist();
      return data;
    }

    async signOut() {
      try {
        if (this.session && this.session.access_token) {
          await fetch(this.supabaseUrl + '/auth/v1/logout', {
            method: 'POST',
            headers: this.headers(true),
          });
        }
      } catch { /* local signout igual */ }
      this.session = null;
      this.persist();
      this.setStatus('signed-out');
    }

    async refreshSession() {
      if (!this.session || !this.session.refresh_token) return false;
      try {
        const res = await fetch(this.supabaseUrl + '/auth/v1/token?grant_type=refresh_token', {
          method: 'POST',
          headers: this.headers(false),
          body: JSON.stringify({ refresh_token: this.session.refresh_token }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return false;
        this.session = { access_token: data.access_token, refresh_token: data.refresh_token, user: data.user || this.session.user };
        this.persist();
        return true;
      } catch { return false; }
    }

    async getRemote() {
      const user = this.user();
      if (!user) throw new Error('No hay sesión');
      const url = this.supabaseUrl + '/rest/v1/user_data?select=state,config,updated_at,state_updated_at,config_updated_at&user_id=eq.' + encodeURIComponent(user.id);
      const res = await this.authFetch(url, { method: 'GET', headers: this.headers(true) });
      const data = await res.json().catch(() => ([]));
      if (!res.ok) throw new Error((data && data.message) || 'No se pudo leer la nube');
      return Array.isArray(data) ? data[0] || null : data;
    }

    async pushRemote(state, config) {
      const user = this.user();
      if (!user) throw new Error('No hay sesión');
      const body = {
        user_id: user.id,
        state: state,
        config: config,
        device_id: this.deviceId,
      };
      const url = this.supabaseUrl + '/rest/v1/user_data?on_conflict=user_id';
      const res = await this.authFetch(url, {
        method: 'POST',
        headers: { ...this.headers(true), 'Prefer': 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ([]));
      if (!res.ok) throw new Error((data && data.message) || 'No se pudo guardar en la nube');
      return Array.isArray(data) ? data[0] || null : data;
    }

    // ---------- Sync ----------
    async pullAndMerge(localState, localConfig) {
      if (!this.signedIn()) return { state: localState, config: localConfig, source: 'local' };
      this.setStatus('syncing');
      try {
        const remote = await this.getRemote();
        if (!remote) {
          // No hay nada en nube: subir local
          await this.pushRemote(localState, localConfig);
          await this.cacheLocal(localState, localConfig);
          this.setStatus('synced');
          return { state: localState, config: localConfig, source: 'pushed-local' };
        }
        const remoteState = remote.state && Object.keys(remote.state).length ? remote.state : null;
        const remoteConfig = remote.config && Object.keys(remote.config).length ? remote.config : null;
        const cached = await this.getCached();
        const localDirty = cached && cached.dirty;

        // Si hay cambios locales sin subir, preferimos local (last-write local).
        // Si no, preferimos remoto.
        if (localDirty) {
          await this.pushRemote(localState, localConfig);
          await this.cacheLocal(localState, localConfig, false);
          this.setStatus('synced');
          return { state: localState, config: localConfig, source: 'pushed-local-dirty' };
        }

        const mergedState = remoteState || localState;
        const mergedConfig = remoteConfig || localConfig;
        await this.cacheLocal(mergedState, mergedConfig, false, remote.updated_at);
        this.setStatus('synced');
        return { state: mergedState, config: mergedConfig, source: 'remote' };
      } catch (e) {
        // Offline o error: usar caché/local
        const cached = await this.getCached();
        if (cached && cached.state) {
          this.setStatus('offline', e.message);
          return { state: cached.state, config: cached.config || localConfig, source: 'cache' };
        }
        this.setStatus('error', e.message);
        return { state: localState, config: localConfig, source: 'local-error' };
      }
    }

    async cacheLocal(state, config, dirty, remoteUpdatedAt) {
      await idbSet('cache', {
        state,
        config,
        dirty: Boolean(dirty),
        savedAt: new Date().toISOString(),
        remoteUpdatedAt: remoteUpdatedAt || null,
      });
    }
    async getCached() {
      try { return await idbGet('cache'); } catch { return null; }
    }

    schedulePush(getState, getConfig) {
      this._pendingPush = true;
      this._getState = getState;
      this._getConfig = getConfig;
      clearTimeout(this._pushTimer);
      this._pushTimer = setTimeout(() => this.flushPush(), 1500);
    }

    async flushPush() {
      if (!this._pendingPush || !this.signedIn()) return;
      const state = this._getState ? this._getState() : null;
      const config = this._getConfig ? this._getConfig() : null;
      if (!state) return;
      this._pendingPush = false;
      this.setStatus('syncing');
      try {
        await this.pushRemote(state, config);
        await this.cacheLocal(state, config, false);
        this.setStatus('synced');
      } catch (e) {
        await this.cacheLocal(state, config, true);
        this.setStatus('offline', e.message);
      }
    }

    async pushNow(state, config) {
      if (!this.signedIn()) {
        await this.cacheLocal(state, config, false);
        return { ok: false, reason: 'not-signed-in' };
      }
      this.setStatus('syncing');
      try {
        await this.pushRemote(state, config);
        await this.cacheLocal(state, config, false);
        this.setStatus('synced');
        return { ok: true };
      } catch (e) {
        await this.cacheLocal(state, config, true);
        this.setStatus('offline', e.message);
        return { ok: false, reason: e.message };
      }
    }
  }

  root.UniCloud = new Cloud();
})(typeof window !== 'undefined' ? window : globalThis);
