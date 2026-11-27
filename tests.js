/*
 * Tests für logic.js (und die reinen Teile von store.js).
 * Laufen im Browser (test.html) und mit Node: `node tests.js`
 */
(function (root) {
  'use strict';
  var L = root.Logic || (typeof require !== 'undefined' ? require('./logic.js') : null);
  var S = root.Store || (typeof require !== 'undefined' ? safeRequire('./store.js') : null);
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
