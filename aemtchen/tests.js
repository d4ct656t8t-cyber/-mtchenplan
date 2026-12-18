/*
 * Tests für logic.js (und die reinen Teile von store.js).
 * Laufen im Browser (test.html) und mit Node: `node tests.js`
 */
(function (root) {
  'use strict';
  var L = root.Logic || (typeof require !== 'undefined' ? require('./logic.js') : null);
  var S = root.Store || (typeof require !== 'undefined' ? safeRequire('./store.js') : null);
  var Y = root.Sync || (typeof require !== 'undefined' ? safeRequire('./sync.js') : null);
  function safeRequire(p) { try { return require(p); } catch (e) { return null; } }

  var tests = [];
  function test(name, fn) { tests.push({ name: name, fn: fn }); }
  function ok(cond, msg) { if (!cond) throw new Error(msg || 'Bedingung nicht erfüllt'); }
  function eq(a, b, msg) {
    if (a !== b) throw new Error((msg ? msg + ': ' : '') + 'erwartet ' + JSON.stringify(b) + ', erhalten ' + JSON.stringify(a));
  }

  var W0 = L.weekOfISO('2027-01-04'); // KW 1 / 2027

  function mk(n, chores, start) {
    var s = start === undefined ? W0 : start;
    var people = [];
    for (var i = 1; i <= n; i++) people.push({ id: 'p' + i, name: 'Person ' + i, color: '#888', order: i });
    return {
      version: 1, people: people, absences: [], weeks: {}, swaps: {}, settings: {},
      chores: chores.map(function (c, i) {
        return { id: c.id || ('c' + (i + 1)), name: c.name || ('Ämtchen ' + (i + 1)), interval: c.i || 1,
          reps: c.r || 1, effort: c.e || 2, startWeek: c.s === undefined ? s : c.s };
      })
    };
  }

  /** Woche für Woche einfrieren, wie es die App macht. */
  function runWeeks(data, from, count) {
    for (var w = from; w < from + count; w++) {
      L.catchUp(data, w).forEach(function (r) { data.weeks[r.w] = r; });
    }
    return data;
  }

  function occurrences(weeks, cid) {
    var list = [];
    weeks.forEach(function (r) { r.rows.forEach(function (x) { if (x.choreId === cid) list.push(r.w); }); });
    return list;
  }
  function countFor(weeks, pid, cid) {
    var n = 0;
    weeks.forEach(function (r) { r.rows.forEach(function (x) { if (x.personId === pid && x.choreId === cid) n++; }); });
    return n;
  }
  function pointsFor(weeks, pid) {
    var p = 0, w = 0;
    weeks.forEach(function (r) {
      r.rows.forEach(function (x) {
        if (x.personId !== pid || x.choreId === 'ferien') return;
        w++; p += x.effort || 0;
      });
    });
    return { points: p, weeks: w, perWeek: w ? p / w : 0 };
  }

  // ------------------------------------------------------------ Datum / Jahreswechsel

  test('ISO-Kalenderwochen inkl. KW 53', function () {
    function kw(s) { var k = L.isoWeek(L.weekOfISO(s)); return k.year + '-' + k.week; }
    eq(kw('2026-11-27'), '2026-48');
    eq(kw('2026-12-28'), '2026-53');
    eq(kw('2027-01-03'), '2026-53');
    eq(kw('2027-01-04'), '2027-1');
    eq(kw('2020-12-31'), '2020-53');
    eq(kw('2021-01-03'), '2020-53');
    eq(kw('2024-12-30'), '2025-1');
    eq(kw('2025-12-29'), '2026-1');
    eq(L.weekLabel(L.weekOfISO('2026-11-23')), 'KW 48 · 23.–29. November');
    eq(L.weekLabel(L.weekOfISO('2026-12-28')), 'KW 53 · 28. Dezember – 3. Januar');
    eq(L.weekLabel(L.weekOfISO('2026-11-30')), 'KW 49 · 30. November – 6. Dezember');
  });

  test('Jahreswechsel KW 52/53 → KW 1: Rhythmus bleibt erhalten', function () {
    var start = L.weekOfISO('2026-11-30');
    var d = mk(3, [{ id: 'a', i: 1 }, { id: 'b', i: 1 }, { id: 'zwei', i: 2 }, { id: 'drei', i: 3, e: 1 }], start);
    var weeks = L.plan(d, start, 12);
    for (var i = 1; i < weeks.length; i++) eq(weeks[i].w, weeks[i - 1].w + 1, 'Wochen lückenlos');
    var kws = weeks.map(function (r) { return L.isoWeek(r.w).week; });
    ok(kws.indexOf(53) >= 0 && kws.indexOf(1) > kws.indexOf(53), 'KW 53 gefolgt von KW 1');
    var z = occurrences(weeks, 'zwei');
    for (var j = 1; j < z.length; j++) ok(z[j] - z[j - 1] >= 1 && z[j] - z[j - 1] <= 3, 'Abstand ungefähr 2');
    var avg = (z[z.length - 1] - z[0]) / (z.length - 1);
    ok(Math.abs(avg - 2) < 0.6, 'mittlerer Abstand ~2, war ' + avg);
  });

  // ------------------------------------------------------------ Grundbausteine

  test('Ungarische Methode = Brute Force (zufällige Matrizen)', function () {
    var seed = 42;
    function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
    function perms(n) {
      if (n === 1) return [[0]];
      var out = [];
      perms(n - 1).forEach(function (p) {
        for (var i = 0; i <= p.length; i++) { var q = p.slice(); q.splice(i, 0, n - 1); out.push(q); }
      });
      return out;
    }
    for (var t = 0; t < 40; t++) {
      var n = 2 + (t % 5);
      var m = [];
      for (var i = 0; i < n; i++) { m.push([]); for (var j = 0; j < n; j++) m[i].push(Math.round(rnd() * 100) / 7); }
      var res = L.hungarian(m), cost = 0;
      res.forEach(function (c, r) { cost += m[r][c]; });
      var best = Infinity;
      perms(n).forEach(function (p) { var c = 0; p.forEach(function (col, r) { c += m[r][col]; }); if (c < best) best = c; });
      ok(Math.abs(cost - best) < 1e-9, 'Optimum verfehlt bei n=' + n);
    }
  });

  test('Deterministisch: gleiche Daten → gleicher Plan', function () {
    var d = mk(5, [{ i: 1, e: 3 }, { i: 1, e: 2 }, { i: 1, e: 1 }, { i: 2 }, { i: 3, e: 3 }, { i: 5 }]);
    var a = JSON.stringify(L.plan(d, W0, 60));
    var b = JSON.stringify(L.plan(JSON.parse(JSON.stringify(d)), W0, 60));
    eq(a, b);
  });

  test('Nie zweimal hintereinander dasselbe (5 Personen, 5 wöchentliche Ämtchen)', function () {
    var d = mk(5, [{ e: 3 }, { e: 3 }, { e: 2 }, { e: 1 }, { e: 2 }]);
    var weeks = L.plan(d, W0, 52);
    var repeats = 0;
    for (var i = 1; i < weeks.length; i++) {
      weeks[i].rows.forEach(function (r, k) { if (weeks[i - 1].rows[k].choreId === r.choreId) repeats++; });
    }
    eq(repeats, 0, 'Wiederholungen');
  });

  // ------------------------------------------------------------ Pflichtfälle

  test('5 wöchentliche + 1 alle 3 Wochen bei 5 Personen → Rot mit sinnvollen Vorschlägen', function () {
    var d = mk(5, [
      { id: 'bad', name: 'Bad', e: 3 }, { id: 'saugen', name: 'Saugen', e: 3 }, { id: 'geschirr', name: 'Geschirr', e: 2 },
      { id: 'muell', name: 'Müll', e: 1 }, { id: 'kompost', name: 'Kompost', e: 2 }, { id: 'fenster', name: 'Fenster', i: 3, e: 3 }
    ]);
    var c = L.check(d, W0);
    eq(c.status, 'rot');
    ok(Math.abs(c.need - 16 / 3) < 1e-9, 'Bedarf 5,33');
    ok(c.messages[0].indexOf('5,3 Plätze') >= 0 && c.messages[0].indexOf('5 Personen') >= 0, c.messages[0]);
    var s = L.suggestions(d, W0, c);
    ok(s.length >= 2, 'mindestens 2 Vorschläge, erhalten ' + s.length);
    ok(s.some(function (x) { return x.result === 'gruen'; }), 'mindestens ein grüner Vorschlag');
    ok(s.some(function (x) { return /Fenster.*pausieren/.test(x.text); }), 'Fenster pausieren wird vorgeschlagen');
    s.forEach(function (x) {
      var again = L.check(L.applyChanges(d, x.changes), W0);
      eq(again.status, x.result, 'Vorschlag stimmt nach Übernahme: ' + x.text);
      ok(again.status !== 'rot', 'Vorschlag löst das Problem: ' + x.text);
    });
    for (var i = 1; i < s.length; i++) {
      ok(!(s[i].result === 'gruen' && s[i - 1].result === 'gelb'), 'grüne Vorschläge zuerst');
    }
  });

  test('Mix aus Intervallen 1, 2, 3 und 5 Wochen', function () {
    var chores = [{ id: 'w1', e: 3 }, { id: 'w2', e: 2 }, { id: 'w3', e: 1 },
      { id: 'z1', i: 2, e: 2 }, { id: 'z2', i: 2, e: 1 }, { id: 'd', i: 3, e: 3 }, { id: 'f', i: 5, e: 3 }];
    // grosszügig: 6 Personen; die zwei 2-Wochen-Ämtchen abwechselnd → grün
    var d6 = mk(6, chores);
    d6.chores[4].startWeek = W0 + 1;
    var c6 = L.check(d6, W0);
    eq(c6.status, 'gruen', 'mit 6 Personen grün: ' + c6.messages.join(' '));
    // gleiche Startwoche: alle 30 Wochen fällt alles zusammen → gelb, aber Rhythmus bleibt
    var c6b = L.check(mk(6, chores), W0);
    eq(c6b.status, 'gelb', c6b.messages.join(' '));
    var weeks = L.plan(d6, W0, 104);
    [['w1', 1], ['z1', 2], ['z2', 2], ['d', 3], ['f', 5]].forEach(function (x) {
      var n = occurrences(weeks, x[0]).length;
      ok(Math.abs(n - 104 / x[1]) <= 1.5, x[0] + ': ' + n + ' mal statt ~' + (104 / x[1]).toFixed(1));
    });
    var frei = d6.people.map(function (p) { return countFor(weeks, p.id, 'frei'); });
    ok(Math.max.apply(null, frei) - Math.min.apply(null, frei) <= 2, '„frei“ fair verteilt: ' + frei.join(','));
    // knapp: 5 Personen (4,53 Plätze)
    var d5 = mk(5, chores);
    var c5 = L.check(d5, W0);
    ok(c5.status !== 'rot', 'mit 5 Personen nicht rot: ' + c5.messages.join(' '));
    var w5 = L.plan(d5, W0, 104);
    [['z1', 2], ['d', 3], ['f', 5]].forEach(function (x) {
      var n = occurrences(w5, x[0]).length;
      ok(Math.abs(n - 104 / x[1]) <= 2.5, x[0] + ' (knapp): ' + n + ' mal statt ~' + (104 / x[1]).toFixed(1));
    });
  });

  test('Alle 2 und alle 3 Wochen passen rechnerisch, kollidieren aber → Gelb, kein Fehler', function () {
    var d = mk(3, [{ id: 'a', name: 'Bad', e: 3 }, { id: 'b', name: 'Küche', e: 2 },
      { id: 'zwei', name: 'Einkauf', i: 2, e: 2 }, { id: 'drei', name: 'Fenster', i: 3, e: 3 }]);
    var c = L.check(d, W0);
    eq(c.status, 'gelb', c.messages.join(' '));
    ok(c.messages.join(' ').indexOf('Fenster') >= 0 || c.messages.join(' ').indexOf('Einkauf') >= 0, 'Meldung nennt das Ämtchen');
    var weeks = L.plan(d, W0, 104);
    var n3 = occurrences(weeks, 'drei').length, n2 = occurrences(weeks, 'zwei').length;
    ok(n3 >= 33 && n3 <= 36, 'alle 3 Wochen im Mittel eingehalten: ' + n3 + ' mal');
    ok(n2 >= 51 && n2 <= 53, 'alle 2 Wochen eingehalten: ' + n2 + ' mal');
    weeks.forEach(function (r) { r.rows.forEach(function (x) { ok(Math.abs(x.shift || 0) <= 1, 'höchstens 1 Woche verschoben'); }); });
    var s = L.suggestions(d, W0, c);
    ok(s.length >= 1 && s[0].result === 'gruen', 'grüner Vorschlag vorhanden');
  });

  test('Über ein Jahr: „alle 4 Wochen“ macht jede Person 2–3 Mal, Punkte nahe beieinander', function () {
    var d = mk(5, [{ e: 3 }, { e: 3 }, { e: 2 }, { e: 1 }, { id: 'vier', i: 4, e: 2 }]);
    var weeks = L.plan(d, W0, 52);
    var counts = d.people.map(function (p) { return countFor(weeks, p.id, 'vier'); });
    counts.forEach(function (n) { ok(n >= 2 && n <= 3, 'Verteilung „alle 4 Wochen“: ' + counts.join(',')); });
    var pts = d.people.map(function (p) { return pointsFor(weeks, p.id).points; });
    ok(Math.max.apply(null, pts) - Math.min.apply(null, pts) <= 4, 'Punkte: ' + pts.join(','));
    // jedes wöchentliche Ämtchen etwa gleich oft pro Person
    ['c1', 'c2', 'c3', 'c4'].forEach(function (cid) {
      var cs = d.people.map(function (p) { return countFor(weeks, p.id, cid); });
      ok(Math.max.apply(null, cs) - Math.min.apply(null, cs) <= 2, cid + ': ' + cs.join(','));
    });
  });

  test('Eine Person 3 Wochen in den Ferien', function () {
    var d = mk(5, [{ e: 3 }, { e: 3 }, { e: 2 }, { e: 1 }, { id: 'zwei', name: 'Einkauf', i: 2, e: 2 }]);
    var mon = L.mondayOfWeek(W0 + 4);
    d.absences.push({ id: 'a1', personId: 'p3', from: L.isoFromDay(mon), to: L.isoFromDay(mon + 20) });
    // kurze Abwesenheit (2 Tage) zählt nicht als Ferienwoche
    d.absences.push({ id: 'a2', personId: 'p1', from: L.isoFromDay(mon + 35), to: L.isoFromDay(mon + 36) });
    var weeks = L.plan(d, W0, 40);
    var fer = weeks.filter(function (r) { return r.rows[2].choreId === 'ferien'; }).map(function (r) { return r.w - W0; });
    eq(fer.join(','), '4,5,6', 'Ferienwochen');
    ok(!weeks.some(function (r) { return r.rows[0].choreId === 'ferien'; }), '2 Tage weg ist keine Ferienwoche');
    ok(weeks.some(function (r) { return r.w >= W0 + 4 && r.w <= W0 + 6 && r.delayed.length; }), 'in den Ferien wird etwas verschoben');
    var notes = L.holidayNotes(d, weeks);
    ok(notes.length >= 1 && notes[0].text.indexOf('wegen Ferien') >= 0, 'Ferien-Hinweis vorhanden');
    // keine Schulden: Punkte pro anwesender Woche ähnlich
    var rates = d.people.map(function (p) { return pointsFor(weeks, p.id).perWeek; });
    ok(Math.max.apply(null, rates) - Math.min.apply(null, rates) < 0.25, 'Punkte pro Woche: ' + rates.map(function (x) { return x.toFixed(2); }).join(','));
    var p3 = pointsFor(weeks, 'p3');
    eq(p3.weeks, 37, 'Person 3 hat 37 anwesende Wochen');
  });

  test('Neues Ämtchen mitten im Jahr', function () {
    var d = mk(5, [{ e: 3 }, { e: 3 }, { e: 2 }, { e: 1 }]);
    runWeeks(d, W0, 26);
    var before = JSON.stringify(d.weeks);
    d.chores.push({ id: 'neu', name: 'Gruppeneinkauf', interval: 2, reps: 1, effort: 2, startWeek: W0 + 26 });
    runWeeks(d, W0 + 26, 26);
    var old = {};
    Object.keys(d.weeks).forEach(function (k) { if (+k < W0 + 26) old[k] = d.weeks[k]; });
    eq(JSON.stringify(old), before, 'Vergangene Wochen bleiben unverändert');
    var all = Object.keys(d.weeks).map(Number).sort(function (a, b) { return a - b; }).map(function (k) { return d.weeks[k]; });
    var occ = occurrences(all, 'neu');
    eq(occ[0], W0 + 26, 'erstes Mal in der Startwoche');
    eq(occ.length, 13, 'alle 2 Wochen');
    var per = d.people.map(function (p) { return countFor(all, p.id, 'neu'); });
    per.forEach(function (n) { ok(n >= 2 && n <= 3, 'Gruppeneinkauf verteilt: ' + per.join(',')); });
  });

  // ------------------------------------------------------------ Historie, Tausch, Nachtragen

  test('Verpasste Wochen werden korrekt nachgetragen', function () {
    var d = mk(5, [{ e: 3 }, { e: 3 }, { e: 2 }, { e: 1 }, { i: 2 }]);
    runWeeks(d, W0, 3);
    var expected = L.plan(d, W0 + 3, 4);
    var recs = L.catchUp(d, W0 + 6);
    eq(recs.length, 4, 'vier Wochen nachgetragen');
    eq(recs[0].w, W0 + 3);
    eq(JSON.stringify(recs.map(function (r) { return r.rows; })), JSON.stringify(expected.map(function (r) { return r.rows; })));
    eq(L.catchUp(d, W0 + 2).length, 0, 'nichts doppelt');
  });

  test('Tausch: Punkte zählen für die Person, die es tatsächlich macht', function () {
    var d = mk(5, [{ e: 3 }, { e: 3 }, { e: 2 }, { e: 1 }, { e: 2 }]);
    var before = L.plan(d, W0, 3)[2];
    var a = before.rows[0], b = before.rows.filter(function (r) { return r.effort !== a.effort; })[0];
    d.swaps[W0 + 2] = [[a.personId, b.personId]];
    var after = L.plan(d, W0, 3)[2];
    var ra = after.rows.filter(function (r) { return r.personId === a.personId; })[0];
    var rb = after.rows.filter(function (r) { return r.personId === b.personId; })[0];
    eq(ra.choreId, b.choreId); eq(rb.choreId, a.choreId);
    runWeeks(d, W0, 3);
    var st = L.stats(d, 2027);
    var pa = st.people.filter(function (p) { return p.id === a.personId; })[0];
    var expect = 0;
    [0, 1, 2].forEach(function (i) { d.weeks[W0 + i].rows.forEach(function (r) { if (r.personId === a.personId) expect += r.effort; }); });
    eq(pa.all.points, expect, 'Statistik zählt getauschte Woche');
    ok(d.weeks[W0 + 2].rows.filter(function (r) { return r.personId === a.personId; })[0].choreId === b.choreId, 'eingefroren mit Tausch');
    // Tausch in einer eingefrorenen Woche
    var rec = L.swapInRecord(d.weeks[W0 + 2], a.personId, b.personId);
    eq(rec.rows.filter(function (r) { return r.personId === a.personId; })[0].choreId, a.choreId, 'zurückgetauscht');
  });

  test('Beispieldaten: Rot (5,7 Plätze), Vorschläge in unter 2 s', function () {
    var d = mk(5, [
      { name: 'Geschirrspüler ausräumen', r: 3, e: 2 }, { name: 'Bad putzen', e: 3 }, { name: 'Wohnung staubsaugen', e: 3 },
      { name: 'Müll rausbringen', r: 2, e: 1 }, { name: 'Kompost & Recycling entsorgen', e: 2 },
      { name: 'Gruppeneinkauf', i: 2, e: 2 }, { name: 'Fenster putzen', i: 5, e: 3 }
    ]);
    var t0 = Date.now();
    var c = L.check(d, W0);
    var s = L.suggestions(d, W0, c, { maxMs: 5000 });
    var ms = Date.now() - t0;
    eq(c.status, 'rot');
    ok(c.messages[0].indexOf('5,7') >= 0, c.messages[0]);
    ok(s.length >= 1, 'Vorschläge vorhanden');
    ok(s.every(function (x) { return x.result !== 'rot'; }), 'nur funktionierende Vorschläge');
    ok(ms < 2000, 'Dauer ' + ms + ' ms');
    test.info = 'Prüfung + Vorschläge: ' + ms + ' ms; Vorschläge: ' + s.map(function (x) { return '[' + x.result + '] ' + x.text; }).join(' | ');
  });

  // ------------------------------------------------------------ Backup

  test('Backup: Export und Import ergeben dieselben Daten', function () {
    if (!S) { test.info = 'store.js nicht geladen – übersprungen'; return; }
    S.useMemory();
    var d = S.defaultData(W0);
    d.weeks = runWeeks(JSON.parse(JSON.stringify(d)), W0, 5).weeks;
    var txt = S.serialize(d);
    var back = S.parseBackup(txt);
    eq(JSON.stringify(back.people), JSON.stringify(d.people));
    eq(JSON.stringify(back.weeks), JSON.stringify(d.weeks));
    var bad = false;
    try { S.parseBackup('{"hallo":1}'); } catch (e) { bad = true; }
    ok(bad, 'ungültige Datei wird abgelehnt');
  });

  // ------------------------------------------------------------ Version 2: Speicher

  function zusatz(id, members, interval, extra) {
    var c = { id: id, name: 'Bad oben', kind: 'zusatz', members: members, interval: interval || 2, reps: 1, effort: 1, startWeek: W0 };
    if (extra) Object.keys(extra).forEach(function (k) { c[k] = extra[k]; });
    return c;
  }
  function stamp(w, dayOffset, hour) {
    var a = L.ymdFromDay(L.mondayOfWeek(w) + dayOffset);
    return new Date(a.y, a.m - 1, a.d, hour || 12).getTime();
  }

  test('Daten und Häkchen bleiben nach Neustart und Wochenwechsel erhalten', function () {
    if (!S) { test.info = 'store.js nicht geladen – übersprungen'; return; }
    S.useMemory();
    var d = S.defaultData(W0);
    L.catchUp(d, W0).forEach(function (r) { d.weeks[r.w] = r; });
    var i3 = -1;
    d.weeks[W0].rows.forEach(function (r, i) { if (r.reps === 3) i3 = i; });
    d.weeks[W0] = L.toggleDone(d.weeks[W0], 'row', i3, 0, stamp(W0, 1));
    d.weeks[W0] = L.toggleDone(d.weeks[W0], 'row', i3, 2, stamp(W0, 3));
    ok(S.save(d), 'gespeichert');
    var frozen = JSON.stringify(d.weeks[W0]);
    // „Neustart“: neu laden
    var r1 = S.loadLocal(W0);
    eq(r1.source, 'main');
    eq(JSON.stringify(r1.data.weeks[W0]), frozen, 'Woche inkl. Häkchen unverändert');
    // Wochenwechsel: neue Woche einfrieren, speichern, neu laden
    var d2 = r1.data;
    L.catchUp(d2, W0 + 1).forEach(function (r) { d2.weeks[r.w] = r; });
    S.save(d2);
    var r2 = S.loadLocal(W0 + 1);
    eq(JSON.stringify(r2.data.weeks[W0]), frozen, 'alte Woche nach Wochenwechsel unverändert');
    ok(r2.data.weeks[W0 + 1], 'neue Woche vorhanden');
    eq(L.doneCount(r2.data.weeks[W0].rows[i3]), 2, 'zwei Häkchen erhalten');
    eq(L.catchUp(r2.data, W0 + 1).length, 0, 'nichts wird neu berechnet');
    eq(JSON.stringify(r2.data.people), JSON.stringify(d.people), 'Personen erhalten');
    eq(JSON.stringify(r2.data.settings), JSON.stringify(d.settings), 'Einstellungen erhalten');
  });

  test('Beschädigte Hauptkopie → automatisch letzte gute Kopie', function () {
    if (!S) return;
    var mem = S.useMemory();
    var d = S.defaultData(W0);
    S.save(d);
    d.people[0].name = 'Neu';
    S.save(d);
    mem.setItem(S.KEY, mem.getItem(S.KEY).replace('"Neu"', '"Kaputt"'));   // Prüfsumme stimmt nicht mehr
    var r = S.loadLocal(W0);
    eq(r.source, 'prev', 'Zweitkopie verwendet');
    ok(r.mainBroken, 'Schaden erkannt');
    eq(r.data.people[0].name, 'Person 1', 'Stand vor dem letzten Speichern');
    mem.setItem(S.KEY, '{kaputt'); mem.removeItem(S.PREV);
    var r2 = S.loadLocal(W0);
    eq(r2.data, null, 'keine Daten → App zeigt Warnung statt still neu anzufangen');
    ok(r2.mainBroken);
  });

  test('Umstellung von Version 1: alte Wochen ohne Häkchen gelten nicht als offen', function () {
    if (!S) return;
    var d = mk(5, [{ e: 3 }, { e: 3, r: 3 }, { e: 2 }, { e: 1 }, { i: 2 }]);
    var v1 = L.plan(d, W0, 4);
    v1.forEach(function (r) { r.rows.forEach(function (x) { delete x.done; }); delete r.extras; delete r.extrasDelayed; d.weeks[r.w] = r; });
    d.version = 1;
    var m = S.migrate(JSON.parse(JSON.stringify(d)), W0 + 3);
    eq(m.version, 2);
    ok(m.weeks[W0].rows.every(function (x) { return !L.isTask(x) || x.legacy; }), 'alte Wochen: legacy');
    ok(m.weeks[W0 + 3].rows.every(function (x) { return !L.isTask(x) || (x.done && !x.legacy); }), 'laufende Woche abhakbar');
    eq(L.openItems(m, W0 + 4).length, 0, 'Woche des Updates wird nie „offen“ (Schonfrist)');
    m.weeks[W0 + 3] = L.toggleDone(m.weeks[W0 + 3], 'row', 0, 0, stamp(W0 + 3, 2));
    eq(L.itemStatus(m.weeks[W0 + 3].rows[0], W0 + 3, W0 + 4), m.weeks[W0 + 3].rows[0].reps === 1 ? 'erledigt' : 'alt', 'Abhaken geht trotzdem');
    runWeeks(m, W0 + 4, 1);
    ok(m.weeks[W0 + 4].rows.every(function (x) { return !L.isTask(x) || (!x.soft && !x.legacy); }), 'ab der nächsten Woche normal');
    eq(JSON.stringify(S.migrate(JSON.parse(JSON.stringify(m)), W0 + 5)), JSON.stringify(m), 'Umstellung ist wiederholbar');
    eq(L.plan(m, W0 + 4, 4).map(function (r) { return r.rows.map(function (x) { return x.choreId; }).join(); }).join('|'),
      L.plan(d, W0 + 4, 4).map(function (r) { return r.rows.map(function (x) { return x.choreId; }).join(); }).join('|'), 'Plan unverändert');
  });

  test('GitHub-Datei enthält keine PIN; Wiederherstellen daraus klappt', function () {
    if (!S) return;
    var d = S.defaultData(W0);
    d.settings.pin = '4711'; d.settings.pinChanged = true;
    var txt = S.publicPayload(d, '2026-12-18T11:00:00Z');
    ok(txt.indexOf('4711') < 0, 'PIN nicht enthalten');
    var back = S.parseBackup(txt, W0);
    eq(back.settings.pin, '1234', 'Standard-PIN nach Wiederherstellen');
    eq(JSON.stringify(back.chores), JSON.stringify(d.chores));
  });

  // ------------------------------------------------------------ Version 2: Abhaken

  test('Erinnerung erscheint erst ab dem eingestellten Zeitpunkt', function () {
    var s = {};  // Standard: Freitag 18 Uhr
    eq(L.reminderDue(s, new Date(2026, 11, 17, 23, 0)), false, 'Donnerstag');
    eq(L.reminderDue(s, new Date(2026, 11, 18, 17, 59)), false, 'Freitag 17:59');
    eq(L.reminderDue(s, new Date(2026, 11, 18, 18, 0)), true, 'Freitag 18:00');
    eq(L.reminderDue(s, new Date(2026, 11, 20, 23, 59)), true, 'Sonntag');
    eq(L.reminderDue(s, new Date(2026, 11, 21, 8, 0)), false, 'Montag danach');
    var sun = { remindDay: 0, remindHour: 10 };
    eq(L.reminderDue(sun, new Date(2026, 11, 19, 20, 0)), false, 'Samstag bei Einstellung Sonntag 10 Uhr');
    eq(L.reminderDue(sun, new Date(2026, 11, 20, 10, 0)), true, 'Sonntag 10:00');
  });

  test('Offenes Ämtchen erscheint in der Folgewoche als „nachholen“ und verschwindet nach dem Abhaken', function () {
    var d = mk(5, [{ e: 3 }, { e: 3, r: 3 }, { e: 2 }, { e: 1 }, { i: 2 }]);
    runWeeks(d, W0, 1);
    var rec = d.weeks[W0];
    eq(L.itemStatus(rec.rows[0], W0, W0), 'laufend');
    eq(L.openItems(d, W0).length, 0, 'in der laufenden Woche nichts nachzuholen');
    // Person 1 erledigt rechtzeitig, Person 2 hakt nur teilweise ab
    var single = rec.rows.map(function (r, i) { return L.isTask(r) && r.reps === 1 ? i : -1; }).filter(function (i) { return i >= 0; });
    var b = -1;
    rec.rows.forEach(function (r, i) { if (r.reps === 3) b = i; });
    var a = single[0], c = single[1];
    for (var k = 0; k < rec.rows[a].reps; k++) d.weeks[W0] = L.toggleDone(d.weeks[W0], 'row', a, k, stamp(W0, 2));
    d.weeks[W0] = L.toggleDone(d.weeks[W0], 'row', b, 0, stamp(W0, 2));
    var before = JSON.stringify(L.plan(d, W0 + 1, 6).map(function (r) { return r.rows.map(function (x) { return x.choreId; }); }));
    runWeeks(d, W0 + 1, 1);
    eq(L.itemStatus(d.weeks[W0].rows[a], W0, W0 + 1), 'erledigt');
    var open = L.openItems(d, W0 + 1);
    ok(open.some(function (o) { return o.idx === b; }), 'teilweise abgehakt = offen');
    ok(!open.some(function (o) { return o.idx === a; }), 'erledigt ist nicht offen');
    // nachholen
    var t = stamp(W0 + 1, 1);
    d.weeks[W0] = L.completeItem(d.weeks[W0], 'row', b, t);
    eq(L.itemStatus(d.weeks[W0].rows[b], W0, W0 + 1), 'nachgeholt');
    ok(!L.openItems(d, W0 + 1).some(function (o) { return o.idx === b; }), 'nach dem Abhaken verschwunden');
    // rückgängig und erlassen
    d.weeks[W0] = L.uncompleteItem(d.weeks[W0], 'row', b, t);
    ok(L.openItems(d, W0 + 1).some(function (o) { return o.idx === b; }), 'rückgängig: wieder offen');
    d.weeks[W0] = L.setWaived(d.weeks[W0], 'row', c, true, t);
    eq(L.itemStatus(d.weeks[W0].rows[c], W0, W0 + 1), 'erlassen');
    // bleibt über mehrere Wochen offen
    runWeeks(d, W0 + 2, 2);
    ok(L.openItems(d, W0 + 3).filter(function (o) { return o.personId === d.weeks[W0].rows[b].personId; }).length >= 2, 'mehrere offene Ämtchen');
    // Verteilung und Punkte unabhängig vom Erledigt-Status
    var d0 = JSON.parse(JSON.stringify(d));
    Object.keys(d0.weeks).forEach(function (k) { d0.weeks[k].rows.forEach(function (x) { if (x.done) x.done = x.done.map(function () { return 0; }); delete x.waived; }); });
    eq(JSON.stringify(L.plan(d, W0 + 4, 8).map(function (r) { return r.rows; })),
      JSON.stringify(L.plan(d0, W0 + 4, 8).map(function (r) { return r.rows; })), 'Plan hängt nicht vom Abhaken ab');
    ok(before.length > 0);
    var st = L.stats(d, 2027, W0 + 4);
    var tot = blank(); st.people.forEach(function (p) { ['erledigt', 'nachgeholt', 'erlassen', 'offen'].forEach(function (k) { tot[k] += p.all.st[k]; }); });
    ok(tot.erledigt >= 1 && tot.erlassen === 1 && tot.offen >= 1, 'Statistik zählt Status: ' + JSON.stringify(tot));
    function blank() { return { erledigt: 0, nachgeholt: 0, erlassen: 0, offen: 0 }; }
  });

  test('Jahreswechsel mit offenem Ämtchen aus KW 52/53', function () {
    var start = L.weekOfISO('2026-12-21');
    var d = mk(3, [{ id: 'a' }, { id: 'b' }, { id: 'c' }], start);
    runWeeks(d, start, 3);
    eq(L.isoWeek(start + 1).week, 53);
    var kw1 = start + 2;
    eq(L.isoWeek(kw1).year + '-' + L.isoWeek(kw1).week, '2027-1');
    var open = L.openItems(d, kw1);
    eq(open.length, 6, 'KW 52 und KW 53 offen');
    ok(open[0].w === start && open[5].w === start + 1, 'älteste zuerst');
    // in KW 53 rechtzeitig (So 3.1.2027) erledigt → erledigt, nicht nachgeholt
    d.weeks[start + 1] = L.completeItem(d.weeks[start + 1], 'row', 0, new Date(2027, 0, 3, 22, 0).getTime());
    eq(L.itemStatus(d.weeks[start + 1].rows[0], start + 1, kw1), 'erledigt');
    d.weeks[start] = L.completeItem(d.weeks[start], 'row', 1, new Date(2027, 0, 5, 9, 0).getTime());
    eq(L.itemStatus(d.weeks[start].rows[1], start, kw1), 'nachgeholt');
    eq(L.openItems(d, kw1).length, 4);
  });

  // ------------------------------------------------------------ Version 2: Zusatz-Ämtchen

  test('Zusatz-Ämtchen rotiert unter 3 Personen alle 2 Wochen, auch bei Abwesenheit', function () {
    var d = mk(5, [{ e: 3 }, { e: 3 }, { e: 2 }, { e: 1 }]);
    d.chores.push(zusatz('bad2', ['p1', 'p3', 'p5'], 2));
    var weeks = L.plan(d, W0, 12);
    var seq = [];
    weeks.forEach(function (r) { (r.extras || []).forEach(function (e) { seq.push((r.w - W0) + ':' + e.personId); }); });
    eq(seq.join(' '), '0:p1 2:p3 4:p5 6:p1 8:p3 10:p5', 'Reihenfolge ohne Abwesenheit');
    // p3 in Woche 2 abwesend
    var mon = L.mondayOfWeek(W0 + 2);
    d.absences.push({ id: 'x', personId: 'p3', from: L.isoFromDay(mon), to: L.isoFromDay(mon + 6) });
    var w2 = L.plan(d, W0, 24);
    var who = [];
    w2.forEach(function (r) { (r.extras || []).forEach(function (e) { who.push(e.personId); if (r.w === W0 + 2) ok(e.personId !== 'p3', 'Abwesende übernimmt nicht'); }); });
    eq(who.length, 12, 'alle 2 Wochen');
    eq(who[1], 'p5', 'die nächste Person springt ein');
    var counts = { p1: 0, p3: 0, p5: 0 };
    who.forEach(function (p) { counts[p]++; });
    ok(Math.max(counts.p1, counts.p3, counts.p5) - Math.min(counts.p1, counts.p3, counts.p5) <= 1, 'gleicht sich aus: ' + JSON.stringify(counts));
    ok(who.indexOf('p2') < 0 && who.indexOf('p4') < 0, 'Nicht-Beteiligte nie');
    // alle Beteiligten weg → eine Woche später
    var d3 = mk(5, [{ e: 3 }]);
    d3.chores.push(zusatz('z', ['p1', 'p2'], 2));
    var m2 = L.mondayOfWeek(W0 + 2);
    d3.absences.push({ id: 'y1', personId: 'p1', from: L.isoFromDay(m2), to: L.isoFromDay(m2 + 6) });
    d3.absences.push({ id: 'y2', personId: 'p2', from: L.isoFromDay(m2), to: L.isoFromDay(m2 + 6) });
    var w3 = L.plan(d3, W0, 6);
    eq(w3[2].extras.length, 0); eq(w3[2].extrasDelayed.length, 1, 'als verschoben gemeldet');
    eq(w3[3].extras.length, 1, 'eine Woche später erledigt');
    // offene Zusatz-Ämtchen erscheinen ebenfalls zum Nachholen
    var d4 = mk(5, [{ e: 3 }]);
    d4.chores.push(zusatz('z', ['p2', 'p4'], 1));
    runWeeks(d4, W0, 2);
    var op = L.openItems(d4, W0 + 1);
    ok(op.some(function (o) { return o.kind === 'extra' && o.choreId === 'z'; }), 'Zusatz offen');
  });

  test('Zusatz-Ämtchen beeinflusst normale Verteilung und Machbarkeitsprüfung nicht', function () {
    var base = mk(5, [{ e: 3 }, { e: 3 }, { e: 2 }, { e: 1 }, { i: 2 }, { i: 5, e: 3 }]);
    var withX = JSON.parse(JSON.stringify(base));
    withX.chores.push(zusatz('z1', ['p1', 'p2', 'p3'], 1));
    withX.chores.push(zusatz('z2', ['p4', 'p5'], 2, { reps: 2 }));
    var a = L.plan(base, W0, 52).map(function (r) { return r.rows; });
    var b = L.plan(withX, W0, 52).map(function (r) { return r.rows; });
    eq(JSON.stringify(b), JSON.stringify(a), 'normale Zuteilung identisch');
    var ca = L.check(base, W0), cb = L.check(withX, W0);
    eq(cb.status, ca.status); eq(cb.need, ca.need, 'Plätze unverändert');
    eq(JSON.stringify(cb.messages), JSON.stringify(ca.messages));
    var st = L.stats(runWeeks(withX, W0, 10), 2027, W0 + 10);
    var p1 = st.people.filter(function (p) { return p.id === 'p1'; })[0];
    var ref = L.stats(runWeeks(base, W0, 10), 2027, W0 + 10).people.filter(function (p) { return p.id === 'p1'; })[0];
    eq(p1.all.points, ref.all.points, 'Punkte ohne Zusatz');
    ok(p1.all.x.chores.z1 >= 3, 'Zusatz separat gezählt');
  });

  test('GitHub: Repository aus der Adresse, Umlaute in der Datei', function () {
    if (!Y) { test.info = 'sync.js nicht geladen – übersprungen'; return; }
    var t = Y.target({}, { hostname: 'noel.github.io', pathname: '/aemtchenplan/index.html' });
    eq(t.owner + '/' + t.repo + '@' + t.branch, 'noel/aemtchenplan@daten');
    eq(Y.rawUrl(t), 'https://raw.githubusercontent.com/noel/aemtchenplan/daten/aemtchenplan.json');
    eq(Y.target({}, { hostname: 'localhost', pathname: '/' }).ok, false, 'lokal: kein Ziel');
    eq(Y.target({ owner: 'a', repo: 'b' }, { hostname: 'localhost', pathname: '/' }).ok, true, 'von Hand eingetragen');
    var b = Y.b64('Müll & Geschirrspüler – Noël');
    eq(decodeURIComponent(escape(atob(b))), 'Müll & Geschirrspüler – Noël', 'UTF-8 bleibt erhalten');
  });

  // ------------------------------------------------------------ Runner

  function run(log) {
    var passed = 0, failed = 0;
    tests.forEach(function (t) {
      test.info = '';
      var t0 = Date.now();
      try {
        t.fn();
        passed++;
        log(true, t.name, (Date.now() - t0) + ' ms' + (test.info ? ' – ' + test.info : ''));
      } catch (e) {
        failed++;
        log(false, t.name, e.message);
      }
    });
    return { passed: passed, failed: failed };
  }

  root.runTests = run;

  if (typeof module !== 'undefined' && require.main === module) {
    var r = run(function (good, name, msg) { console.log((good ? '✓ ' : '✗ ') + name + (msg ? '  (' + msg + ')' : '')); });
    console.log('\n' + r.passed + ' bestanden, ' + r.failed + ' fehlgeschlagen');
    process.exit(r.failed ? 1 : 0);
  }
})(typeof window !== 'undefined' ? window : global);
