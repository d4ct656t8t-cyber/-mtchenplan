/*
 * Ämtchenplan – Speichern, Laden, Prüfen, Backup
 *
 * Die Daten liegen dreifach auf dem Gerät:
 *   1. Hauptkopie im localStorage
 *   2. „letzte gute Kopie“ im localStorage (Stand vor dem letzten Speichern)
 *   3. Spiegel in IndexedDB
 * Jede Kopie trägt Zeitstempel, Zähler und Prüfsumme. Beim Start wird die neueste gültige genommen.
 * Gerätebezogenes (Rolle, GitHub-Token, Abgleich-Status, Handy-Einstellungen) liegt getrennt
 * und kommt nie in ein Backup.
 */
var Store = (function () {
  'use strict';

  var KEY = 'aemtchenplan.v1';          // Name aus Version 1 beibehalten
  var PREV = 'aemtchenplan.v1.prev';
  var K_ROLE = 'aemtchenplan.role';
  var K_TOKEN = 'aemtchenplan.token';
  var K_SYNC = 'aemtchenplan.sync';
  var K_VIEWER = 'aemtchenplan.viewer';
  var VERSION = 2;

  var COLORS = ['#4A7FB0', '#5E9E6E', '#D08A4E', '#9C6FA0', '#C9A23A',
    '#3F9A9C', '#C46A6A', '#7F8A4C', '#6E7CC0', '#9A7458'];

  var meta = { savedAt: null, count: 0, source: null };

  // ------------------------------------------------------------ Hilfen

  // Für die Tests: Speicher im Arbeitsspeicher statt im echten localStorage (damit der Selbsttest
  // auf dem iPad nie die echten Daten anfasst).
  var memory = null;
  function memoryStorage() {
    var m = {};
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
      setItem: function (k, v) { m[k] = String(v); },
      removeItem: function (k) { delete m[k]; },
      _dump: m
    };
  }
  function useMemory() { memory = memoryStorage(); idbConn = null; meta = { savedAt: null, count: 0, source: null }; return memory; }
  function storage() { return memory || localStorage; }

  function lsGet(k) { try { return storage().getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { storage().setItem(k, v); return true; } catch (e) { return false; } }
  function lsDel(k) { try { storage().removeItem(k); } catch (e) { /* egal */ } }

  /** FNV-1a 32 bit als Prüfsumme */
  function hash(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return ('0000000' + h.toString(16)).slice(-8);
  }

  function newId(prefix) {
    return prefix + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
  }

  // ------------------------------------------------------------ Daten

  function defaultSettings() {
    return {
      pinOn: true, pin: '1234', pinChanged: false,
      nightOn: true, nightFrom: 23, nightTo: 6,
      pullForward: true,
      remindDay: 5, remindHour: 18,             // Freitag 18 Uhr
      github: { owner: '', repo: '', branch: 'daten', path: 'aemtchenplan.json' },
      lastBackup: null
    };
  }

  function defaultData(currentWeek) {
    var people = [];
    for (var i = 1; i <= 5; i++) {
      people.push({ id: 'p' + i, name: 'Person ' + i, color: COLORS[i - 1], order: i, active: true });
    }
    function c(id, name, interval, reps, effort) {
      return { id: id, kind: 'normal', members: [], name: name, desc: '', interval: interval, reps: reps, effort: effort,
        startWeek: currentWeek, paused: false, archived: false };
    }
    return {
      version: VERSION,
      created: new Date().toISOString(),
      people: people,
      absences: [],
      chores: [
        c('c1', 'Geschirrspüler ausräumen', 1, 3, 2),
        c('c2', 'Bad putzen', 1, 1, 3),
        c('c3', 'Wohnung staubsaugen', 1, 1, 3),
        c('c4', 'Müll rausbringen', 1, 2, 1),
        c('c5', 'Kompost & Recycling entsorgen', 1, 1, 2),
        c('c6', 'Gruppeneinkauf', 2, 1, 2),
        c('c7', 'Fenster putzen', 5, 1, 3)
      ],
      weeks: {},
      swaps: {},
      settings: defaultSettings()
    };
  }

  function isTask(item) { return item && item.choreId !== 'frei' && item.choreId !== 'ferien'; }

  /**
   * Fehlende Felder ergänzen und ältere Daten umstellen (idempotent).
   * Wochen vor `currentWeek` ohne Häkchen-Feld gelten als „vor dem Abhaken“ (legacy),
   * damit nach dem Update nicht die ganze Historie als offen erscheint.
   */
  function migrate(d, currentWeek) {
    if (!d || typeof d !== 'object') throw new Error('Keine gültigen Daten');
    if (!Array.isArray(d.people) || !Array.isArray(d.chores)) throw new Error('Personen oder Ämtchen fehlen');
    d.version = VERSION;
    d.absences = Array.isArray(d.absences) ? d.absences : [];
    d.weeks = d.weeks && typeof d.weeks === 'object' ? d.weeks : {};
    d.swaps = d.swaps && typeof d.swaps === 'object' ? d.swaps : {};
    var s = defaultSettings();
    d.settings = d.settings && typeof d.settings === 'object' ? d.settings : {};
    Object.keys(s).forEach(function (k) { if (d.settings[k] === undefined) d.settings[k] = s[k]; });
    Object.keys(s.github).forEach(function (k) { if (d.settings.github[k] === undefined) d.settings.github[k] = s.github[k]; });
    d.people.forEach(function (p, i) {
      if (!p.id) p.id = newId('p');
      if (!p.color) p.color = COLORS[i % COLORS.length];
      if (p.order === undefined) p.order = i + 1;
      if (p.active === undefined) p.active = true;
    });
    d.chores.forEach(function (c) {
      if (!c.id) c.id = newId('c');
      if (c.kind !== 'zusatz') c.kind = 'normal';
      if (!Array.isArray(c.members)) c.members = [];
      if (!c.interval) c.interval = 1;
      if (!c.reps) c.reps = 1;
      if (!c.effort) c.effort = 2;
      if (c.desc === undefined) c.desc = '';
    });
    var cw = currentWeek === undefined ? Infinity : currentWeek;
    Object.keys(d.weeks).forEach(function (k) {
      var rec = d.weeks[k];
      if (!rec || typeof rec !== 'object') return;
      if (rec.w === undefined) rec.w = +k;
      if (!Array.isArray(rec.rows)) rec.rows = [];
      if (!Array.isArray(rec.extras)) rec.extras = [];
      rec.rows.concat(rec.extras).forEach(function (item) {
        if (!isTask(item) || item.done || item.legacy) return;
        if (+k < cw) { item.legacy = true; return; }
        // Woche, in der das Update eingespielt wird: abhakbar, wird aber nie „offen“ (Schonfrist)
        item.done = []; item.soft = true;
        for (var i = 0; i < Math.max(1, item.reps || 1); i++) item.done.push(0);
      });
    });
    return d;
  }

  /** Prüft die Daten. fatal: unbrauchbar; warn: Auffälligkeiten. */
  function validate(d) {
    var fatal = [], warn = [];
    if (!d || typeof d !== 'object') return { fatal: ['keine Daten'], warn: warn };
    if (!Array.isArray(d.people)) fatal.push('Personenliste fehlt');
    if (!Array.isArray(d.chores)) fatal.push('Ämtchenliste fehlt');
    if (!d.weeks || typeof d.weeks !== 'object') fatal.push('Historie fehlt');
    if (fatal.length) return { fatal: fatal, warn: warn };
    var pids = {}, cids = {};
    d.people.forEach(function (p) { if (pids[p.id]) warn.push('Person doppelt: ' + p.name); pids[p.id] = true; });
    d.chores.forEach(function (c) { if (cids[c.id]) warn.push('Ämtchen doppelt: ' + c.name); cids[c.id] = true; });
    var ws = Object.keys(d.weeks).map(Number).filter(isFinite).sort(function (a, b) { return a - b; });
    for (var i = 1; i < ws.length; i++) {
      if (ws[i] !== ws[i - 1] + 1) { warn.push('Lücke in der Historie nach Woche ' + ws[i - 1]); break; }
    }
    var unknown = 0;
    ws.forEach(function (w) {
      var rec = d.weeks[w];
      if (!rec || !Array.isArray(rec.rows)) { fatal.push('Woche ' + w + ' ist beschädigt'); return; }
      rec.rows.concat(rec.extras || []).forEach(function (r) {
        if (!pids[r.personId] || (isTask(r) && !cids[r.choreId])) unknown++;
      });
    });
    if (unknown) warn.push(unknown + ' Einträge in der Historie verweisen auf unbekannte Personen oder Ämtchen');
    return { fatal: fatal, warn: warn };
  }

  // ------------------------------------------------------------ Speicher-Hülle

  function wrap(d, count, savedAt) {
    var body = JSON.stringify(d);
    return '{"app":"aemtchenplan","v":' + VERSION + ',"savedAt":' + JSON.stringify(savedAt) +
      ',"count":' + count + ',"sum":"' + hash(body) + '","data":' + body + '}';
  }

  /** Liest eine gespeicherte Kopie. Wirft einen Fehler, wenn sie beschädigt ist. */
  function unwrap(raw) {
    if (!raw) throw new Error('leer');
    var obj = JSON.parse(raw);
    if (obj && obj.app === 'aemtchenplan' && obj.data) {
      if (obj.sum && obj.sum !== hash(JSON.stringify(obj.data))) throw new Error('Prüfsumme stimmt nicht');
      return { data: obj.data, savedAt: obj.savedAt || null, count: obj.count || 0 };
    }
    if (obj && Array.isArray(obj.people)) return { data: obj, savedAt: null, count: 0 };  // Format von Version 1
    throw new Error('unbekanntes Format');
  }

  function tryCopy(raw, source, currentWeek) {
    try {
      var u = unwrap(raw);
      var v = validate(u.data);
      if (v.fatal.length) return null;
      u.data = migrate(u.data, currentWeek);
      u.source = source;
      u.warn = validate(u.data).warn;
      return u;
    } catch (e) { return null; }
  }

  /**
   * Lädt synchron aus localStorage (Haupt- oder Zweitkopie).
   * Rückgabe: { data, source: 'main'|'prev'|null, savedAt, count, warn, mainBroken }
   */
  function loadLocal(currentWeek) {
    var rawMain = lsGet(KEY), rawPrev = lsGet(PREV);
    var main = tryCopy(rawMain, 'main', currentWeek);
    var prev = main ? null : tryCopy(rawPrev, 'prev', currentWeek);
    var best = main || prev;
    if (best) {
      meta.savedAt = best.savedAt; meta.count = best.count; meta.source = best.source;
      return { data: best.data, source: best.source, savedAt: best.savedAt, count: best.count, warn: best.warn,
        mainBroken: !!rawMain && !main };
    }
    return { data: null, source: null, mainBroken: !!rawMain, warn: [] };
  }

  /** Lädt die Kopie aus IndexedDB (asynchron). cb(result|null) */
  function loadIdb(currentWeek, cb) {
    idbGet(function (raw) { cb(raw ? tryCopy(raw, 'idb', currentWeek) : null); });
  }

  /** Speichert alle Kopien. Rückgabe: true, wenn die Hauptkopie sicher geschrieben und zurückgelesen wurde. */
  function save(d) {
    var count = (meta.count || 0) + 1;
    var savedAt = new Date().toISOString();
    var str = wrap(d, count, savedAt);
    var cur = lsGet(KEY);
    if (cur && tryCopy(cur, 'main')) lsSet(PREV, cur);   // bisherigen guten Stand als Zweitkopie behalten
    var ok = lsSet(KEY, str) && lsGet(KEY) === str;
    idbPut(str);
    if (ok) { meta.count = count; meta.savedAt = savedAt; }
    return ok;
  }

  function lastSaved() { return meta.savedAt; }
  function savedCount() { return meta.count || 0; }
  function loadedFrom() { return meta.source; }
  function setMeta(m) { meta.count = m.count || meta.count; meta.savedAt = m.savedAt || meta.savedAt; meta.source = m.source || meta.source; }

  // ------------------------------------------------------------ IndexedDB-Spiegel

  var idbConn = null;
  function idbOpen(cb) {
    if (memory) { cb(null); return; }
    if (idbConn) { cb(idbConn); return; }
    if (typeof indexedDB === 'undefined') { cb(null); return; }
    var done = false;
    var timer = setTimeout(function () { if (!done) { done = true; cb(null); } }, 3000);
    try {
      var req = indexedDB.open('aemtchenplan', 1);
      req.onupgradeneeded = function () { req.result.createObjectStore('kv'); };
      req.onsuccess = function () { if (done) return; done = true; clearTimeout(timer); idbConn = req.result; cb(idbConn); };
      req.onerror = function () { if (done) return; done = true; clearTimeout(timer); cb(null); };
    } catch (e) { done = true; clearTimeout(timer); cb(null); }
  }
  function idbPut(str) {
    idbOpen(function (db) {
      if (!db) return;
      try { db.transaction('kv', 'readwrite').objectStore('kv').put(str, 'data'); } catch (e) { /* egal */ }
    });
  }
  function idbGet(cb) {
    idbOpen(function (db) {
      if (!db) { cb(null); return; }
      try {
        var req = db.transaction('kv', 'readonly').objectStore('kv').get('data');
        req.onsuccess = function () { cb(req.result || null); };
        req.onerror = function () { cb(null); };
      } catch (e) { cb(null); }
    });
  }
  function idbClear() {
    idbOpen(function (db) { if (db) { try { db.transaction('kv', 'readwrite').objectStore('kv').delete('data'); } catch (e) { /* egal */ } } });
  }

  // ------------------------------------------------------------ Backup

  /** Text für die Backup-Datei. */
  function serialize(d) {
    return JSON.stringify({ app: 'aemtchenplan', exported: new Date().toISOString(), data: d }, null, 1);
  }

  /** Daten für die öffentliche GitHub-Datei: ohne PIN. */
  function publicPayload(d, savedAt) {
    var copy = JSON.parse(JSON.stringify(d));
    if (copy.settings) { delete copy.settings.pin; delete copy.settings.pinChanged; }
    return JSON.stringify({ app: 'aemtchenplan', exported: new Date().toISOString(), savedAt: savedAt || null, data: copy });
  }

  /** Backup-Text einlesen (wirft einen Fehler mit verständlicher Meldung). */
  function parseBackup(txt, currentWeek) {
    var obj;
    try { obj = JSON.parse(String(txt).trim()); } catch (e) { throw new Error('Die Datei ist kein gültiges Backup (kein JSON).'); }
    var d = obj && obj.app === 'aemtchenplan' ? obj.data : obj;
    var v = validate(d);
    if (v.fatal.length) throw new Error('Die Datei ist kein Ämtchenplan-Backup (' + v.fatal[0] + ').');
    try { d = migrate(d, currentWeek); } catch (e) { throw new Error('Die Datei ist kein Ämtchenplan-Backup.'); }
    var s = defaultSettings();
    if (!d.settings.pin) { d.settings.pin = s.pin; d.settings.pinChanged = false; }
    return d;
  }

  function backupFileName() {
    var n = new Date();
    function p(x) { return (x < 10 ? '0' : '') + x; }
    return 'aemtchenplan-backup-' + n.getFullYear() + '-' + p(n.getMonth() + 1) + '-' + p(n.getDate()) + '.json';
  }

  // ------------------------------------------------------------ Gerätebezogenes

  function getRole() { return lsGet(K_ROLE); }
  function setRole(r) { if (r) lsSet(K_ROLE, r); else lsDel(K_ROLE); }
  function getToken() { return lsGet(K_TOKEN) || ''; }
  function setToken(t) { if (t) lsSet(K_TOKEN, t); else lsDel(K_TOKEN); }
  function getJSON(k, def) { try { return JSON.parse(lsGet(k)) || def; } catch (e) { return def; } }
  function getSync() { return getJSON(K_SYNC, {}); }
  function setSync(s) { lsSet(K_SYNC, JSON.stringify(s)); }
  function getViewer() { return getJSON(K_VIEWER, {}); }
  function setViewer(v) { lsSet(K_VIEWER, JSON.stringify(v)); }

  /** Alles löschen (für „Alles zurücksetzen“), Rolle und Token bleiben. */
  function wipeData() { lsDel(KEY); lsDel(PREV); idbClear(); meta = { savedAt: null, count: 0, source: null }; }

  return {
    useMemory: useMemory,
    KEY: KEY, PREV: PREV, VERSION: VERSION, COLORS: COLORS, newId: newId, hash: hash,
    defaultData: defaultData, defaultSettings: defaultSettings, migrate: migrate, validate: validate,
    loadLocal: loadLocal, loadIdb: loadIdb, save: save, lastSaved: lastSaved, savedCount: savedCount, loadedFrom: loadedFrom, setMeta: setMeta,
    wrap: wrap, unwrap: unwrap,
    serialize: serialize, publicPayload: publicPayload, parseBackup: parseBackup, backupFileName: backupFileName,
    getRole: getRole, setRole: setRole, getToken: getToken, setToken: setToken,
    getSync: getSync, setSync: setSync, getViewer: getViewer, setViewer: setViewer, wipeData: wipeData
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Store;
