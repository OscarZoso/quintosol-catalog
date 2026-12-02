/*!
 * QuintoSolCrossPromo.js · v1.1 · Quinto Sol Studio
 * Promoción cruzada centralizada: lee el catálogo de GitHub Pages y alimenta
 * "Más juegos" y el cameo de cada juego. Sin dependencias.
 *
 * Seguridad:
 *  - Solo descarga DATOS (JSON). Nunca ejecuta código remoto.
 *  - Valida cada campo: los enlaces solo pueden ir a play.google.com o apps.apple.com,
 *    y las imágenes solo pueden ser .webp del mismo repositorio.
 *  - No guarda credenciales ni datos personales.
 *
 * Rendimiento:
 *  - La descarga es asíncrona y arranca unos segundos después de abrir el juego,
 *    así no compite con el arranque ni con AdMob.
 *  - El catálogo se guarda en localStorage y solo se vuelve a pedir cada 6 horas.
 */
(function (root) {
  'use strict';

  var VERSION = '1.1.0';
  var LS_CATALOG = 'qs-cp-catalog-v1';
  var LS_EVENTS = 'qs-cp-events-v1';
  var LS_CAMEO = 'qs-cp-cameo-v1';
  // Reglas del cameo por omisión (el catálogo las puede cambiar con "cameo": {...})
  var CAMEO_DEFAULT = { enabled: true, firstAfter: 3, everyHours: 24, restAfterCloses: 3, restHours: 72 };
  var DEFAULTS = {
    catalogUrl: '',              // https://TU_USUARIO.github.io/quintosol-catalog/catalog.json
    fallbackUrl: '',             // copia local dentro del juego, ej. 'crosspromo/catalog.json'
    fallback: null,              // o el catálogo de respaldo como objeto
    currentId: '',               // id de ESTE juego en el catálogo (para excluirlo)
    currentPackage: '',          // paquete Android de ESTE juego (también lo excluye)
    lang: 'es',
    refreshHours: 6,
    startDelayMs: 4000,          // espera antes de descargar (no estorba el arranque)
    timeoutMs: 8000,
    maxBytes: 200000,
    maxGames: 50,
    onUpdate: null,              // function(games) cuando cambia la lista
    onEvent: null,               // function(type, data) impresiones y clics
    debug: false
  };

  var cfg = {};
  var state = { catalog: null, base: '', from: 'none', ready: null, listeners: [] };
  var resolveReady;

  /* ---------- utilidades seguras ---------- */
  function log() { if (cfg.debug && root.console) { try { console.log.apply(console, ['[QSCP]'].concat([].slice.call(arguments))); } catch (e) {} } }
  function lsGet(k) { try { return root.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { root.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function now() { return Date.now(); }
  function str(v, max) {
    if (typeof v !== 'string') return '';
    // quita caracteres de control y recorta
    v = v.replace(/[\u0000-\u001F\u007F\u2028\u2029]/g, ' ').trim();
    return v.length > max ? v.slice(0, max) : v;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"'`]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c];
    });
  }
  function platform() {
    try {
      var C = root.Capacitor;
      if (C && typeof C.getPlatform === 'function') return C.getPlatform(); // 'android' | 'ios' | 'web'
    } catch (e) {}
    var ua = (root.navigator && navigator.userAgent) || '';
    if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
    if (/Android/i.test(ua)) return 'android';
    return 'web';
  }
  // Solo https (o localhost para pruebas en la compu).
  var RE_ORIGIN = /^(https:\/\/[^\/?#@]+|http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?)(?:[\/?#]|$)/i;
  function originOf(url) { var m = RE_ORIGIN.exec(url || ''); return m ? m[1].toLowerCase() : ''; }
  function localBase() { return cfg.fallbackUrl ? baseOf(cfg.fallbackUrl) : ''; }
  function baseOf(url) { var i = (url || '').lastIndexOf('/'); return i >= 0 ? url.slice(0, i + 1) : ''; }

  /* ---------- validación de enlaces e imágenes ---------- */
  var RE_ID = /^[a-z0-9][a-z0-9_-]{1,39}$/;
  var RE_PKG = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/;
  var RE_PLAY = /^https:\/\/play\.google\.com\/store\/apps\/details\?id=([a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)+)$/;
  var RE_APPSTORE = /^https:\/\/apps\.apple\.com\/[a-z]{2}(?:-[a-z]{2})?\/app\/[a-z0-9-]+\/id\d{5,12}$|^https:\/\/apps\.apple\.com\/app\/(?:[a-z0-9-]+\/)?id\d{5,12}$/;
  var RE_IMG_REL = /^[a-zA-Z0-9_\-\/]+\.webp$/;
  var RE_COLOR = /^#[0-9a-fA-F]{6}$/;

  // Imagen: ruta relativa .webp dentro del repo (o del juego, en el respaldo), o https del MISMO sitio del catálogo.
  function safeImg(v, base, allowedOrigin) {
    v = str(v, 200);
    if (!v) return '';
    if (RE_IMG_REL.test(v) && v.indexOf('..') < 0 && v.charAt(0) !== '/') return base + v;
    if (allowedOrigin && originOf(v) === allowedOrigin && /\.webp$/i.test(v) && v.indexOf('..') < 0) return v;
    return '';
  }

  function cleanGame(g, base, allowedOrigin) {
    if (!g || typeof g !== 'object') return null;
    var id = str(g.id, 40).toLowerCase();
    if (!RE_ID.test(id)) return null;
    var name = str(g.name, 40);
    if (!name) return null;

    var android = str(g.android, 120);
    if (android && !RE_PKG.test(android)) android = '';
    var gp = str(g.googlePlay, 200), m = RE_PLAY.exec(gp);
    if (!m) gp = '';
    else if (android && m[1] !== android) gp = '';      // el link debe ser del mismo paquete
    else if (!android) android = m[1];

    var as = str(g.appStore, 200);
    if (!RE_APPSTORE.test(as)) as = '';
    var ios = str(g.ios, 120);
    if (ios && !RE_PKG.test(ios)) ios = '';

    var d = g.description && typeof g.description === 'object' ? g.description : {};
    var desc = {};
    ['es', 'en', 'pt'].forEach(function (l) { var t = str(d[l], 160); if (t) desc[l] = t; });
    if (!desc.es && !desc.en && !desc.pt) return null;

    var pr = Math.round(Number(g.priority));
    if (!isFinite(pr)) pr = 1;
    pr = Math.max(0, Math.min(100, pr));

    var icon = safeImg(g.icon, base, allowedOrigin);
    if (!icon) return null;                              // sin ícono no se promociona

    return Object.freeze({
      id: id,
      name: name,
      android: android,
      ios: ios,
      description: Object.freeze(desc),
      icon: icon,
      banner: safeImg(g.banner, base, allowedOrigin),
      // ícono guardado dentro del juego (respaldo sin internet), mismo nombre que en el repo
      iconLocal: localBase() ? localBase() + 'img/icons/' + id + '.webp' : '',
      color: RE_COLOR.test(g.color || '') ? g.color : '#f4c54f',
      googlePlay: gp,
      appStore: as,
      priority: pr,
      active: g.active === true,
      featured: g.featured === true
    });
  }

  function cleanCatalog(raw, base, allowedOrigin) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.games)) return null;
    if (raw.schema !== 1) return null;
    var seen = {}, out = [];
    for (var i = 0; i < raw.games.length && out.length < cfg.maxGames; i++) {
      var g = cleanGame(raw.games[i], base, allowedOrigin);
      if (g && !seen[g.id]) { seen[g.id] = 1; out.push(g); }
    }
    if (!out.length) return null;
    return { updated: str(raw.updated, 30), games: out, cameo: cleanCameo(raw.cameo) };
  }

  function num(v, min, max, def) { v = Number(v); return isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : def; }
  function cleanCameo(c) {
    var d = CAMEO_DEFAULT;
    if (!c || typeof c !== 'object') return d;
    return {
      enabled: c.enabled !== false,
      firstAfter: num(c.firstAfter, 1, 50, d.firstAfter),
      everyHours: num(c.everyHours, 1, 24 * 30, d.everyHours),
      restAfterCloses: num(c.restAfterCloses, 1, 20, d.restAfterCloses),
      restHours: num(c.restHours, 1, 24 * 60, d.restHours)
    };
  }

  /* ---------- lista para ESTE juego ---------- */
  function storeLink(g) {
    var p = platform();
    if (p === 'ios') return g.appStore;
    return g.googlePlay;                                  // android y web (PC) usan Play
  }
  function isSelf(g) {
    return (cfg.currentId && g.id === cfg.currentId) ||
           (cfg.currentPackage && (g.android === cfg.currentPackage || g.ios === cfg.currentPackage));
  }
  function getGames() {
    var c = state.catalog;
    if (!c) return [];
    var list = c.games.filter(function (g) { return g.active && g.priority > 0 && !isSelf(g) && !!storeLink(g); });
    list.sort(function (a, b) {
      if (a.featured !== b.featured) return a.featured ? -1 : 1;
      return b.priority - a.priority;
    });
    return list;
  }

  // Sorteo con peso = prioridad (los destacados pesan el doble). exclude: ids o paquetes a omitir.
  function pick(opts) {
    opts = opts || {};
    var ex = opts.exclude || [];
    var list = getGames().filter(function (g) { return ex.indexOf(g.id) < 0 && ex.indexOf(g.android) < 0; });
    if (!list.length) return null;
    var total = 0, w = list.map(function (g) { var x = g.priority * (g.featured ? 2 : 1); total += x; return x; });
    var r = (opts.random || Math.random)() * total;
    for (var i = 0; i < list.length; i++) { r -= w[i]; if (r < 0) return list[i]; }
    return list[list.length - 1];
  }

  function text(g, lang) {
    lang = lang || cfg.lang || 'es';
    var d = (g && g.description) || {};
    return d[lang] || d.es || d.en || d.pt || '';
  }

  /* ---------- eventos (para estadísticas futuras) ---------- */
  function emit(type, g, placement) {
    var data = { type: type, game: g ? g.id : '', placement: str(placement || '', 20), source: cfg.currentId, platform: platform(), ts: now() };
    try {
      var q = JSON.parse(lsGet(LS_EVENTS) || '[]');
      if (!Array.isArray(q)) q = [];
      q.push(data);
      if (q.length > 100) q = q.slice(-100);
      lsSet(LS_EVENTS, JSON.stringify(q));
    } catch (e) {}
    try { if (typeof cfg.onEvent === 'function') cfg.onEvent(type, data); } catch (e) {}
    try { root.dispatchEvent(new CustomEvent('quintosol:crosspromo', { detail: data })); } catch (e) {}
    return data;
  }
  function impression(g, placement) { if (g) emit('impression', g, placement); }

  function linkFor(g, placement) {
    var url = storeLink(g);
    if (!url) return '';
    var med = str(placement || 'menu', 20).replace(/[^a-z0-9_-]/gi, '') || 'menu';
    var src = (cfg.currentId || 'quintosol').replace(/[^a-z0-9_-]/gi, '');
    if (url.indexOf('play.google.com') > 0) {
      return url + '&referrer=' + encodeURIComponent('utm_source=' + src + '&utm_medium=' + med + '&utm_campaign=crosspromo');
    }
    return url + (url.indexOf('?') < 0 ? '?' : '&') + 'ct=' + encodeURIComponent(src + '_' + med);
  }
  function open(g, placement) {
    var url = g && linkFor(g, placement);
    if (!url) return false;
    emit('click', g, placement);
    markClicked(g);
    try { root.open(url, '_blank'); } catch (e) { return false; }
    return true;
  }

  /* ---------- carga: caché → respaldo → remoto ---------- */
  function setCatalog(c, base, from) {
    var before = JSON.stringify(getGames().map(function (g) { return [g.id, g.priority, g.featured]; }));
    state.catalog = c; state.base = base; state.from = from;
    var after = JSON.stringify(getGames().map(function (g) { return [g.id, g.priority, g.featured]; }));
    log('catálogo desde', from, getGames().length, 'juegos');
    if (resolveReady) { resolveReady(getGames()); resolveReady = null; }
    if (before !== after) state.listeners.forEach(function (fn) { try { fn(getGames()); } catch (e) {} });
  }

  function readCache() {
    try {
      var o = JSON.parse(lsGet(LS_CATALOG) || 'null');
      if (!o || !o.data || !o.url || o.url !== cfg.catalogUrl) return null;
      var c = cleanCatalog(o.data, baseOf(o.url), originOf(o.url));
      return c ? { c: c, t: +o.t || 0, url: o.url } : null;
    } catch (e) { return null; }
  }

  function fetchJSON(url) {
    if (!root.fetch) return Promise.reject(new Error('sin fetch'));
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var to = setTimeout(function () { try { ctl && ctl.abort(); } catch (e) {} }, cfg.timeoutMs);
    return root.fetch(url, { cache: 'no-cache', credentials: 'omit', redirect: 'follow', signal: ctl ? ctl.signal : undefined })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.text();
      })
      .then(function (t) {
        clearTimeout(to);
        if (t.length > cfg.maxBytes) throw new Error('catálogo demasiado grande');
        return JSON.parse(t);                              // solo JSON, nunca eval
      }, function (e) { clearTimeout(to); throw e; });
  }

  function loadFallback() {
    if (cfg.fallback && typeof cfg.fallback === 'object') {
      var c = cleanCatalog(cfg.fallback, baseOf(cfg.fallbackUrl || ''), '');
      if (c) { setCatalog(c, '', 'fallback'); return Promise.resolve(true); }
    }
    if (!cfg.fallbackUrl) return Promise.resolve(false);
    return fetchJSON(cfg.fallbackUrl).then(function (raw) {
      var c = cleanCatalog(raw, baseOf(cfg.fallbackUrl), '');
      if (c && state.from !== 'remote' && state.from !== 'cache') setCatalog(c, baseOf(cfg.fallbackUrl), 'fallback');
      return !!c;
    }).catch(function () { return false; });
  }

  function refresh(force) {
    if (!originOf(cfg.catalogUrl)) return Promise.resolve(false);
    var cached = readCache();
    if (!force && cached && now() - cached.t < cfg.refreshHours * 3600e3) return Promise.resolve(false);
    if (root.navigator && navigator.onLine === false) return Promise.resolve(false);
    return fetchJSON(cfg.catalogUrl).then(function (raw) {
      var c = cleanCatalog(raw, baseOf(cfg.catalogUrl), originOf(cfg.catalogUrl));
      if (!c) throw new Error('catálogo inválido');
      lsSet(LS_CATALOG, JSON.stringify({ t: now(), url: cfg.catalogUrl, data: raw }));
      setCatalog(c, baseOf(cfg.catalogUrl), 'remote');
      return true;
    }).catch(function (e) { log('no se pudo actualizar:', e && e.message); return false; });   // se queda con lo que tenía
  }

  /* ---------- cameo: las mismas reglas en todos los juegos ---------- */
  function cRules() { return (state.catalog && state.catalog.cameo) || CAMEO_DEFAULT; }
  function cGet() {
    var o = null; try { o = JSON.parse(lsGet(LS_CAMEO) || 'null'); } catch (e) {}
    o = o && typeof o === 'object' ? o : {};
    return { done: o.done | 0, last: +o.last || 0, closes: o.closes | 0, rest: +o.rest || 0,
             clicked: Array.isArray(o.clicked) ? o.clicked.filter(function (x) { return typeof x === 'string'; }).slice(-50) : [] };
  }
  function cSet(o) { lsSet(LS_CAMEO, JSON.stringify(o)); }
  var cameo = {
    // Llamar UNA vez por cada momento feliz (ganó, récord, buena calificación). Nunca al perder.
    // Regresa el juego a mostrar, o null si esta vez no toca.
    next: function () {
      var r = cRules(), o = cGet(), t = now();
      o.done++; cSet(o);
      if (!r.enabled || t < o.rest) return null;
      if (o.last ? t - o.last < r.everyHours * 3600e3 : o.done < r.firstAfter) return null;
      return pick({ exclude: o.clicked });
    },
    // Llamar cuando la tarjeta SÍ quedó visible (cuenta impresión y arranca el tiempo de espera)
    shown: function (g) { if (!g) return; var o = cGet(); o.last = now(); cSet(o); impression(g, 'cameo'); },
    // Llamar cuando el jugador la cierra con la ✕
    closed: function (g) {
      var r = cRules(), o = cGet(); o.closes++;
      if (o.closes >= r.restAfterCloses) { o.closes = 0; o.rest = now() + r.restHours * 3600e3; }
      cSet(o); emit('close', g, 'cameo');
    },
    rules: cRules,
    state: cGet,
    // Para traer el estado de un sistema anterior (ids o paquetes ya tocados, contador, última vez)
    migrate: function (old) {
      if (!old || typeof old !== 'object') return;
      var o = cGet();
      if (old.done > o.done) o.done = old.done | 0;
      if (+old.last > o.last) o.last = +old.last;
      (old.clicked || []).forEach(function (x) { if (typeof x === 'string' && o.clicked.indexOf(x) < 0) o.clicked.push(x); });
      cSet(o);
    }
  };
  function markClicked(g) {
    var o = cGet(); o.closes = 0;
    if (o.clicked.indexOf(g.id) < 0) o.clicked.push(g.id);
    if (g.android && o.clicked.indexOf(g.android) < 0) o.clicked.push(g.android);
    cSet(o);
  }

  /* ---------- API pública ---------- */
  function init(options) {
    cfg = {};
    for (var k in DEFAULTS) cfg[k] = DEFAULTS[k];
    for (var j in (options || {})) if (Object.prototype.hasOwnProperty.call(DEFAULTS, j)) cfg[j] = options[j];
    cfg.currentId = str(cfg.currentId, 40).toLowerCase();
    state.listeners = [];
    if (typeof cfg.onUpdate === 'function') state.listeners.push(cfg.onUpdate);
    state.ready = new Promise(function (res) { resolveReady = res; });

    // 1) caché inmediato (aunque esté viejo), 2) si no hay, respaldo local, 3) remoto en segundo plano
    var cached = readCache();
    var first = cached ? (setCatalog(cached.c, baseOf(cached.url), 'cache'), Promise.resolve(true)) : loadFallback();
    first.then(function () {
      setTimeout(function () {
        refresh(false).then(function () { if (resolveReady) { resolveReady(getGames()); resolveReady = null; } });
      }, Math.max(0, cfg.startDelayMs));
    });
    // al volver a la app, revisa si ya pasaron las 6 h
    try {
      root.document.addEventListener('visibilitychange', function () { if (!root.document.hidden) refresh(false); });
    } catch (e) {}
    return api;
  }

  var api = {
    version: VERSION,
    init: init,
    ready: function () { return state.ready || Promise.resolve([]); },
    getGames: getGames,                 // lista ordenada: destacados primero, luego prioridad
    pick: pick,                         // un juego al azar según prioridad
    text: text,                         // descripción en el idioma del jugador
    setLang: function (l) { cfg.lang = str(l, 5) || 'es'; },
    link: linkFor,                      // enlace a la tienda con etiqueta de origen
    open: open,                         // abre la tienda y registra el clic
    impression: impression,             // registra que se mostró
    onUpdate: function (fn) { if (typeof fn === 'function') state.listeners.push(fn); },
    refresh: function () { return refresh(true); },
    events: function () { try { return JSON.parse(lsGet(LS_EVENTS) || '[]'); } catch (e) { return []; } },
    clearEvents: function () { lsSet(LS_EVENTS, '[]'); },
    source: function () { return state.from; },   // 'remote' | 'cache' | 'fallback' | 'none'
    cameo: cameo,                       // reglas del cameo: next() / shown(g) / closed(g)
    esc: esc,                           // escapa texto antes de meterlo en innerHTML
    platform: platform
  };

  root.QuintoSolCrossPromo = api;
})(typeof window !== 'undefined' ? window : this);
