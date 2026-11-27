/*
 * Ämtchenplan – Speichern, Laden, Backup
 * Alle Daten liegen als ein JSON-Objekt im localStorage des iPads.
 */
var Store = (function () {
  'use strict';

  var KEY = 'aemtchenplan.v1';
  var VERSION = 1;

  // ruhige, gut unterscheidbare Farben
  var COLORS = ['#4A7FB0', '#5E9E6E', '#D08A4E', '#9C6FA0', '#C9A23A',
    '#3F9A9C', '#C46A6A', '#7F8A4C', '#6E7CC0', '#9A7458'];

  function newId(prefix) {
    return prefix + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
  }

  function defaultSettings() {
    return {
      pinOn: true, pin: '1234', pinChanged: false,
      nightOn: true, nightFrom: 23, nightTo: 6,
      pullForward: true,
      lastBackup: null
    };
  }

  function defaultData(currentWeek) {
    var people = [];
    for (var i = 1; i <= 5; i++) {
      people.push({ id: 'p' + i, name: 'Person ' + i, color: COLORS[i - 1], order: i, active: true });
    }
    function c(id, name, interval, reps, effort) {
      return { id: id, name: name, desc: '', interval: interval, reps: reps, effort: effort,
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

  /** Fehlende Felder ergänzen (auch für ältere Backups). */
  function migrate(d) {
    if (!d || typeof d !== 'object') throw new Error('Keine gültigen Daten');
    if (!Array.isArray(d.people) || !Array.isArray(d.chores)) throw new Error('Personen oder Ämtchen fehlen');
    d.version = VERSION;
    d.absences = Array.isArray(d.absences) ? d.absences : [];
    d.weeks = d.weeks && typeof d.weeks === 'object' ? d.weeks : {};
    d.swaps = d.swaps && typeof d.swaps === 'object' ? d.swaps : {};
    var s = defaultSettings();
    d.settings = d.settings && typeof d.settings === 'object' ? d.settings : {};
    Object.keys(s).forEach(function (k) { if (d.settings[k] === undefined) d.settings[k] = s[k]; });
    d.people.forEach(function (p, i) {
      if (!p.id) p.id = newId('p');
      if (!p.color) p.color = COLORS[i % COLORS.length];
      if (p.order === undefined) p.order = i + 1;
      if (p.active === undefined) p.active = true;
    });
    d.chores.forEach(function (c) {
      if (!c.id) c.id = newId('c');
      if (!c.interval) c.interval = 1;
      if (!c.reps) c.reps = 1;
      if (!c.effort) c.effort = 2;
      if (c.desc === undefined) c.desc = '';
    });
    return d;
  }

  function load(currentWeek) {
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { raw = null; }
    if (raw) {
      try { return { data: migrate(JSON.parse(raw)), fresh: false }; } catch (e) { /* unten neu anlegen */ }
    }
    return { data: defaultData(currentWeek), fresh: true };
  }

  function save(d) {
    try {
      localStorage.setItem(KEY, JSON.stringify(d));
      return true;
    } catch (e) {
      return false;
    }
  }

  /** Text für die Backup-Datei. */
  function serialize(d) {
    return JSON.stringify({ app: 'aemtchenplan', exported: new Date().toISOString(), data: d }, null, 1);
  }

  /** Backup-Text einlesen (wirft einen Fehler mit verständlicher Meldung). */
  function parseBackup(txt) {
    var obj;
    try { obj = JSON.parse(String(txt).trim()); } catch (e) { throw new Error('Die Datei ist kein gültiges Backup (kein JSON).'); }
    var d = obj && obj.app === 'aemtchenplan' ? obj.data : obj;
    try { return migrate(d); } catch (e) { throw new Error('Die Datei ist kein Ämtchenplan-Backup.'); }
  }

  function backupFileName() {
    var n = new Date();
    function p(x) { return (x < 10 ? '0' : '') + x; }
    return 'aemtchenplan-backup-' + n.getFullYear() + '-' + p(n.getMonth() + 1) + '-' + p(n.getDate()) + '.json';
  }

  return {
    KEY: KEY, COLORS: COLORS, newId: newId, defaultData: defaultData, migrate: migrate,
    load: load, save: save, serialize: serialize, parseBackup: parseBackup, backupFileName: backupFileName
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Store;
