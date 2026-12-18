/*
 * Ämtchenplan – Logik
 * Reine Funktionen ohne Zugriff auf Bildschirm oder Speicher, damit alles testbar ist.
 * Bewusst in älterem JavaScript geschrieben (Safari 15.0 auf dem iPad Air 2).
 *
 * Wochen werden intern als ganze Zahl gezählt („Wochenindex“):
 * Woche 0 beginnt am Montag, 5. Januar 1970. Dadurch ist ein Jahreswechsel einfach „+1“.
 */
var Logic = (function () {
  'use strict';

  var DAY_MS = 86400000;
  var MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli',
    'August', 'September', 'Oktober', 'November', 'Dezember'];
  var WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

  // Gewichte der Kostenfunktion (siehe Plan)
  var W_POINTS = 1;     // Punkteausgleich
  var W_SHARE = 2;      // Gleichverteilung pro Ämtchen (inkl. „frei“)
  var W_RECENT = 3;     // Abwechslung: Strafe / Wochen seit dem letzten Mal
  var W_REPEAT = 100;   // zweimal hintereinander dasselbe
  var W_TIE = 0.001;    // fester, rotierender Gleichstandsbrecher

  var FREI = 'frei';
  var FERIEN = 'ferien';

  // ---------------------------------------------------------------- Datum

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dayFromYMD(y, m, d) { return Math.round(Date.UTC(y, m - 1, d) / DAY_MS); }
  function dayFromDate(date) { return dayFromYMD(date.getFullYear(), date.getMonth() + 1, date.getDate()); }
  function dayFromISO(s) {
    var p = String(s).split('-');
    return dayFromYMD(parseInt(p[0], 10), parseInt(p[1], 10), parseInt(p[2], 10));
  }
  function ymdFromDay(day) {
    var d = new Date(day * DAY_MS);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), wd: d.getUTCDay() };
  }
  function isoFromDay(day) { var a = ymdFromDay(day); return a.y + '-' + pad(a.m) + '-' + pad(a.d); }
  function weekOfDay(day) { return Math.floor((day - 4) / 7); }
  function mondayOfWeek(w) { return w * 7 + 4; }
  function weekOfDate(date) { return weekOfDay(dayFromDate(date)); }
  function weekOfISO(s) { return weekOfDay(dayFromISO(s)); }

  /** ISO-Kalenderwoche: { year, week } */
  function isoWeek(w) {
    var thu = mondayOfWeek(w) + 3;
    var y = ymdFromDay(thu).y;
    return { year: y, week: Math.floor((thu - dayFromYMD(y, 1, 1)) / 7) + 1 };
  }

  /** „23.–29. November“ oder „30. November – 6. Dezember“ */
  function weekRangeText(w, short) {
    var a = ymdFromDay(mondayOfWeek(w)), b = ymdFromDay(mondayOfWeek(w) + 6);
    if (a.m === b.m) return a.d + '.–' + b.d + '. ' + MONTHS[b.m - 1];
    if (short) return a.d + '. ' + monthShort(a.m) + ' – ' + b.d + '. ' + monthShort(b.m);
    return a.d + '. ' + MONTHS[a.m - 1] + ' – ' + b.d + '. ' + MONTHS[b.m - 1];
  }
  function monthShort(m) { var n = MONTHS[m - 1]; return n.length <= 4 ? n : n.slice(0, 3) + '.'; }
  function weekShort(w) { return 'KW ' + isoWeek(w).week; }
  function weekLabel(w) { return weekShort(w) + ' · ' + weekRangeText(w); }
  function shortDate(day) { var a = ymdFromDay(day); return a.d + '.' + a.m + '.'; }
  function longDate(date) {
    return WEEKDAYS[date.getDay()] + ', ' + date.getDate() + '. ' + MONTHS[date.getMonth()] + ' ' + date.getFullYear();
  }
  function fmtNum(x, digits) {
    var d = digits === undefined ? 1 : digits;
    return x.toFixed(d).replace('.', ',');
  }

  // ---------------------------------------------------------------- Vorbereitung

  function num(x, def) { x = Number(x); return isFinite(x) ? x : def; }

  /**
   * Bereitet die gespeicherten Daten für die Berechnung vor.
   * opts.ignoreAbsences: alle aktiven Personen gelten als anwesend (für die Machbarkeitsprüfung)
   * opts.noSwaps: Täusche ignorieren
   */
  function prepare(data, opts) {
    opts = opts || {};
    var people = (data.people || []).map(function (p, i) { return { p: p, i: i }; })
      .filter(function (x) { return x.p.active !== false && !x.p.removed; })
      .sort(function (a, b) { return (num(a.p.order, a.i) - num(b.p.order, b.i)) || (a.i - b.i); })
      .map(function (x) { return { id: x.p.id, name: x.p.name, color: x.p.color }; });

    var choreById = {};
    var chores = [], extras = [];
    (data.chores || []).forEach(function (c, i) {
      var cc = {
        kind: c.kind === 'zusatz' ? 'zusatz' : 'normal',
        members: Array.isArray(c.members) ? c.members.slice() : [],
        id: c.id, name: c.name, desc: c.desc || '',
        interval: Math.max(1, Math.round(num(c.interval, 1))),
        reps: Math.max(1, Math.round(num(c.reps, 1))),
        effort: Math.min(3, Math.max(1, Math.round(num(c.effort, 1)))),
        startWeek: Math.round(num(c.startWeek, -1e9)),
        idx: i, paused: !!c.paused, archived: !!c.archived
      };
      choreById[c.id] = cc;
      if (!cc.paused && !cc.archived) (cc.kind === 'zusatz' ? extras : chores).push(cc);
    });

    var abs = {};
    if (!opts.ignoreAbsences) {
      (data.absences || []).forEach(function (a) {
        if (!a || !a.from || !a.to) return;
        var f = dayFromISO(a.from), t = dayFromISO(a.to);
        if (t < f) { var h = f; f = t; t = h; }
        (abs[a.personId] = abs[a.personId] || []).push([f, t]);
      });
    }

    return {
      people: people,
      chores: chores,           // nur normale Ämtchen
      extras: extras,           // Zusatz-Ämtchen (eigene Rotation)
      choreById: choreById,
      abs: abs,
      swaps: opts.noSwaps ? {} : (data.swaps || {}),
      history: data.weeks || {},
      pull: !(data.settings && data.settings.pullForward === false)
    };
  }

  /** Eine Person gilt in einer Woche als abwesend, wenn mindestens 4 der 7 Tage abgedeckt sind. */
  function absentInWeek(ctx, pid, w) {
    var list = ctx.abs[pid];
    if (!list) return false;
    var mon = mondayOfWeek(w), sun = mon + 6, days = 0;
    for (var d = mon; d <= sun; d++) {
      for (var i = 0; i < list.length; i++) {
        if (d >= list[i][0] && d <= list[i][1]) { days++; break; }
      }
    }
    return days >= 4;
  }

  function presentPeople(ctx, w) {
    return ctx.people.filter(function (p) { return !absentInWeek(ctx, p.id, w); });
  }

  // ---------------------------------------------------------------- Zustand

  function newState() {
    return { P: {}, T: {}, W: {}, N: {}, E: {}, L: {}, last: {}, drift: {}, occ: {},
      X: { N: {}, E: {}, L: {}, last: {} } };   // X = Zusatz-Ämtchen, komplett getrennt
  }
  function cloneState(st) { return JSON.parse(JSON.stringify(st)); }
  function sub(obj, key) { return obj[key] || (obj[key] = {}); }

  /**
   * Bucht eine Woche in den Zustand ein.
   * assign: [{ pid, cid, effort }] nur anwesende Personen; shifts: { choreId: Verschiebung }
   */
  function commit(st, w, assign, shifts) {
    var n = assign.length;
    if (!n) return;
    var total = 0, free = 0, choreIds = [];
    assign.forEach(function (a) {
      total += a.effort;
      if (a.cid === FREI) free++; else choreIds.push(a.cid);
    });
    assign.forEach(function (a) {
      var p = a.pid;
      st.P[p] = (st.P[p] || 0) + a.effort;
      st.T[p] = (st.T[p] || 0) + total / n;
      st.W[p] = (st.W[p] || 0) + 1;
      var Np = sub(st.N, p), Ep = sub(st.E, p), Lp = sub(st.L, p);
      Np[a.cid] = (Np[a.cid] || 0) + 1;
      Lp[a.cid] = w;
      for (var i = 0; i < choreIds.length; i++) Ep[choreIds[i]] = (Ep[choreIds[i]] || 0) + 1 / n;
      if (free) Ep[FREI] = (Ep[FREI] || 0) + free / n;
    });
    choreIds.forEach(function (c) {
      st.last[c] = w;
      st.occ[c] = (st.occ[c] || 0) + 1;
      st.drift[c] = (st.drift[c] || 0) + ((shifts && shifts[c]) || 0);
    });
  }

  /** Zusatz-Ämtchen einbuchen. pool = anwesende Beteiligte. */
  function commitExtra(st, w, cid, pid, pool) {
    var X = st.X;
    var n = pool.length || 1;
    sub(X.N, pid)[cid] = (sub(X.N, pid)[cid] || 0) + 1;
    pool.forEach(function (q) { sub(X.E, q)[cid] = (sub(X.E, q)[cid] || 0) + 1 / n; });
    sub(X.L, pid)[cid] = w;
    X.last[cid] = w;
  }

  function commitRecord(st, rec) {
    var assign = [], shifts = {};
    (rec.rows || []).forEach(function (r) {
      if (r.choreId === FERIEN) return;
      assign.push({ pid: r.personId, cid: r.choreId, effort: r.choreId === FREI ? 0 : num(r.effort, 0) });
      if (r.choreId !== FREI && r.shift) shifts[r.choreId] = r.shift;
    });
    commit(st, rec.w, assign, shifts);
    (rec.extras || []).forEach(function (e) {
      commitExtra(st, rec.w, e.choreId, e.personId, e.pool && e.pool.length ? e.pool : [e.personId]);
    });
  }

  function historyWeeks(ctx) {
    return Object.keys(ctx.history).map(Number).filter(isFinite).sort(function (a, b) { return a - b; });
  }

  /** Zustand aus allen eingefrorenen Wochen vor `uptoWeek` aufbauen. */
  function replay(ctx, uptoWeek) {
    var st = newState();
    historyWeeks(ctx).forEach(function (w) {
      if (w < uptoWeek) commitRecord(st, ctx.history[w]);
    });
    return st;
  }

  // ---------------------------------------------------------------- A) Fälligkeit

  function nextDue(st, c, lastOverride) {
    var last = lastOverride !== undefined ? lastOverride : st.last[c.id];
    if (last === undefined) return c.startWeek;
    return Math.max(last + c.interval, c.startWeek);
  }

  /** Fällige Ämtchen der Woche w, sortiert nach Vorrang. dueOf/lastOf: Funktionen pro Ämtchen. */
  function rankDue(ctx, w, dueOf, lastOf) {
    var cands = [];
    ctx.chores.forEach(function (c) {
      var due = dueOf(c);
      if (due > w || c.startWeek > w) return;
      var last = lastOf(c);
      var ref = last === undefined ? due - c.interval : last;
      cands.push({ c: c, due: due, late: w - due, urg: (w - ref) / c.interval });
    });
    cands.sort(function (a, b) {
      if (a.late !== b.late && (a.late > 0 || b.late > 0)) return b.late - a.late;
      if (Math.abs(a.urg - b.urg) > 1e-9) return b.urg - a.urg;
      if (a.c.interval !== b.c.interval) return a.c.interval - b.c.interval;
      if (a.c.effort !== b.c.effort) return b.c.effort - a.c.effort;
      return a.c.idx - b.c.idx;
    });
    return cands;
  }

  // ---------------------------------------------------------------- B) Zuteilung

  /** Ungarische Methode für eine quadratische Kostenmatrix. Liefert result[zeile] = spalte. */
  function hungarian(a) {
    var n = a.length;
    if (!n) return [];
    var INF = 1e18, i, j;
    var u = new Array(n + 1).fill(0), v = new Array(n + 1).fill(0);
    var p = new Array(n + 1).fill(0), way = new Array(n + 1).fill(0);
    for (i = 1; i <= n; i++) {
      p[0] = i;
      var j0 = 0;
      var minv = new Array(n + 1).fill(INF);
      var used = new Array(n + 1).fill(false);
      do {
        used[j0] = true;
        var i0 = p[j0], delta = INF, j1 = 0;
        for (j = 1; j <= n; j++) {
          if (!used[j]) {
            var cur = a[i0 - 1][j - 1] - u[i0] - v[j];
            if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
            if (minv[j] < delta) { delta = minv[j]; j1 = j; }
          }
        }
        for (j = 0; j <= n; j++) {
          if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
        }
        j0 = j1;
      } while (p[j0] !== 0);
      do { var jj = way[j0]; p[j0] = p[jj]; j0 = jj; } while (j0);
    }
    var res = new Array(n);
    for (j = 1; j <= n; j++) if (p[j]) res[p[j] - 1] = j - 1;
    return res;
  }

  function costMatrix(st, w, present, slots) {
    var n = present.length;
    var total = 0, free = 0;
    slots.forEach(function (s) { total += s.effort; if (s.cid === FREI) free++; });
    var t = total / n;
    return present.map(function (p, pi) {
      var d = (st.P[p.id] || 0) - (st.T[p.id] || 0);
      var Np = st.N[p.id] || {}, Ep = st.E[p.id] || {}, Lp = st.L[p.id] || {};
      return slots.map(function (s, si) {
        var x = d + s.effort - t;
        var cost = W_POINTS * x * x;
        var share = s.cid === FREI ? free / n : 1 / n;
        var dev = (Np[s.cid] || 0) - (Ep[s.cid] || 0);
        cost += W_SHARE * (2 * (dev - share) + 1);
        var lw = Lp[s.cid];
        if (lw !== undefined) {
          var gap = w - lw;
          cost += gap <= 1 ? W_REPEAT : W_RECENT / gap;
        }
        cost += W_TIE * ((pi + si + w) % n);
        return cost;
      });
    });
  }

  // ---------------------------------------------------------------- Woche planen

  function planWeek(ctx, st, w) {
    var present = presentPeople(ctx, w);
    var n = present.length;
    var dueNow = {};
    ctx.chores.forEach(function (c) { dueNow[c.id] = nextDue(st, c); });
    var cands = rankDue(ctx, w,
      function (c) { return dueNow[c.id]; },
      function (c) { return st.last[c.id]; });
    var sel = cands.slice(0, n), bumped = cands.slice(n);
    var shifts = {}, selected = {}, pulled = [];
    sel.forEach(function (x) { shifts[x.c.id] = x.late; selected[x.c.id] = true; });

    // Vorziehen als Notlösung: nur wenn nächste Woche sonst etwas verschoben würde
    // und das Ämtchen schon einmal verspätet war (so bleibt der Rhythmus im Mittel erhalten).
    if (ctx.pull && sel.length < n) {
      var n1 = presentPeople(ctx, w + 1).length;
      var next = rankDue(ctx, w + 1,
        function (c) { return selected[c.id] ? nextDue(st, c, w) : dueNow[c.id]; },
        function (c) { return selected[c.id] ? w : st.last[c.id]; });
      next.slice(n1).forEach(function (x) {
        if (sel.length >= n) return;
        if (selected[x.c.id] || x.due !== w + 1 || x.c.startWeek > w) return;
        if ((st.drift[x.c.id] || 0) <= 0) return;
        sel.push({ c: x.c, due: x.due, late: -1 });
        shifts[x.c.id] = -1;
        selected[x.c.id] = true;
        pulled.push(x.c.id);
      });
    }

    var slots = sel.map(function (x) { return { cid: x.c.id, effort: x.c.effort, c: x.c }; });
    while (slots.length < n) slots.push({ cid: FREI, effort: 0 });

    var byPid = {};
    if (n) {
      var res = hungarian(costMatrix(st, w, present, slots));
      present.forEach(function (p, i) { byPid[p.id] = slots[res[i]]; });
    }

    var swapped = [];
    (ctx.swaps[w] || []).forEach(function (pair) {
      var a = pair[0], b = pair[1];
      if (byPid[a] && byPid[b] && a !== b) {
        var h = byPid[a]; byPid[a] = byPid[b]; byPid[b] = h;
        swapped.push([a, b]);
      }
    });

    commit(st, w, present.map(function (p) {
      return { pid: p.id, cid: byPid[p.id].cid, effort: byPid[p.id].effort };
    }), shifts);

    var isPresent = {};
    present.forEach(function (p) { isPresent[p.id] = true; });
    var ex = planExtras(ctx, st, w, isPresent);

    return {
      w: w,
      rows: ctx.people.map(function (p) {
        var s = byPid[p.id];
        if (!s) return { personId: p.id, name: p.name, choreId: FERIEN, effort: 0 };
        if (s.cid === FREI) return { personId: p.id, name: p.name, choreId: FREI, effort: 0 };
        return {
          personId: p.id, name: p.name, choreId: s.cid, choreName: s.c.name,
          effort: s.c.effort, reps: s.c.reps, shift: shifts[s.cid] || 0, done: zeros(s.c.reps)
        };
      }),
      extras: ex.list,
      extrasDelayed: ex.delayed,
      delayed: bumped.map(function (x) { return { choreId: x.c.id, name: x.c.name, late: x.late + 1 }; }),
      pulled: pulled,
      present: n,
      swapped: swapped
    };
  }

  function zeros(n) { var a = []; for (var i = 0; i < n; i++) a.push(0); return a; }

  /**
   * Zusatz-Ämtchen einer Woche: rotieren nur unter den beteiligten, anwesenden Personen.
   * Dran ist, wer gemessen an seinen anwesenden Wochen am seltensten dran war;
   * bei Gleichstand wer es am längsten nicht mehr hatte, dann die feste Reihenfolge.
   */
  function planExtras(ctx, st, w, isPresent) {
    var list = [], delayed = [];
    var X = st.X;
    ctx.extras.forEach(function (c) {
      if (c.startWeek > w) return;
      var last = X.last[c.id];
      var due = last === undefined ? c.startWeek : Math.max(last + c.interval, c.startWeek);
      if (due > w) return;
      var members = ctx.people.filter(function (p) { return c.members.indexOf(p.id) >= 0; });
      var pool = members.filter(function (p) { return isPresent[p.id]; });
      if (!pool.length) {
        if (members.length) delayed.push({ choreId: c.id, name: c.name, late: w - due + 1 });
        return;
      }
      var best = null, bestKey = null;
      pool.forEach(function (p, i) {
        var dev = ((X.N[p.id] || {})[c.id] || 0) - ((X.E[p.id] || {})[c.id] || 0);
        var lw = (X.L[p.id] || {})[c.id];
        var key = [dev, lw === undefined ? -1e9 : lw, i];
        if (!best || key[0] < bestKey[0] - 1e-9 ||
            (Math.abs(key[0] - bestKey[0]) <= 1e-9 && (key[1] < bestKey[1] || (key[1] === bestKey[1] && key[2] < bestKey[2])))) {
          best = p; bestKey = key;
        }
      });
      var ids = pool.map(function (p) { return p.id; });
      commitExtra(st, w, c.id, best.id, ids);
      list.push({ personId: best.id, choreId: c.id, choreName: c.name, reps: c.reps,
        shift: w - due, pool: ids, done: zeros(c.reps) });
    });
    return { list: list, delayed: delayed };
  }

  /**
   * Plan ab fromWeek für count Wochen. Eingefrorene Wochen werden unverändert übernommen
   * (mit frozen: true), alle anderen neu berechnet.
   */
  function plan(data, fromWeek, count, opts) {
    var ctx = prepare(data, opts);
    var st = replay(ctx, fromWeek);
    var out = [];
    for (var w = fromWeek; w < fromWeek + count; w++) {
      var rec = ctx.history[w];
      if (rec) {
        commitRecord(st, rec);
        var copy = JSON.parse(JSON.stringify(rec));
        copy.frozen = true;
        out.push(copy);
      } else {
        out.push(planWeek(ctx, st, w));
      }
    }
    return out;
  }

  /**
   * Liefert die Wochen, die eingefroren werden müssen, bis und mit currentWeek
   * (auch verpasste Wochen, wenn das iPad aus war).
   */
  function catchUp(data, currentWeek) {
    var ctx = prepare(data);
    var weeks = historyWeeks(ctx);
    var from = weeks.length ? weeks[weeks.length - 1] + 1 : currentWeek;
    if (from > currentWeek) return [];
    if (currentWeek - from > 156) from = currentWeek - 156; // Sicherheitsgrenze: max. 3 Jahre nachtragen
    return plan(data, from, currentWeek - from + 1).map(function (r) {
      delete r.frozen;
      return r;
    });
  }

  /** Tauscht in einer eingefrorenen Woche die Ämtchen zweier Personen (gibt eine Kopie zurück). */
  function swapInRecord(rec, a, b) {
    var copy = JSON.parse(JSON.stringify(rec));
    var ra = null, rb = null;
    copy.rows.forEach(function (r) { if (r.personId === a) ra = r; if (r.personId === b) rb = r; });
    if (!ra || !rb || ra.choreId === FERIEN || rb.choreId === FERIEN) return copy;
    ['choreId', 'choreName', 'effort', 'reps', 'shift', 'done', 'waived', 'legacy', 'soft'].forEach(function (k) {
      var h = ra[k]; ra[k] = rb[k]; rb[k] = h;
    });
    copy.swapped = (copy.swapped || []).concat([[a, b]]);
    return copy;
  }

  // ---------------------------------------------------------------- D) Machbarkeit

  function neededSlots(ctx) {
    var s = 0;
    ctx.chores.forEach(function (c) { s += 1 / c.interval; });
    return s;
  }

  /** Simuliert H Wochen ab fromWeek und sammelt Kennzahlen. */
  function simulate(ctx, st, fromWeek, H) {
    var shifts = [];      // { cid, w, shift }
    var maxLate = 0;
    var occ = {};
    for (var w = fromWeek; w < fromWeek + H; w++) {
      var r = planWeek(ctx, st, w);
      r.rows.forEach(function (row) {
        if (row.choreId === FREI || row.choreId === FERIEN) return;
        occ[row.choreId] = (occ[row.choreId] || 0) + 1;
        if (row.shift) shifts.push({ cid: row.choreId, w: w, shift: row.shift });
        if (row.shift > maxLate) maxLate = row.shift;
      });
      r.delayed.forEach(function (d) { if (d.late > maxLate) maxLate = d.late; });
    }
    return { shifts: shifts, maxLate: maxLate, occ: occ, state: st };
  }

  function q(name) { return '„' + name + '“'; }

  /**
   * Machbarkeitsprüfung ab fromWeek (normalerweise: nächste Woche).
   * Rückgabe: { status: 'gruen'|'gelb'|'rot', need, persons, messages, info, fairness, ms }
   */
  function check(data, fromWeek, opts) {
    opts = opts || {};
    var t0 = Date.now();
    var H = opts.horizon || 104;
    var ctx = prepare(data, { ignoreAbsences: true, noSwaps: true });
    var need = neededSlots(ctx);
    var persons = ctx.people.length;
    var res = { status: 'gruen', need: need, persons: persons, messages: [], info: [], fairness: null };

    if (!ctx.chores.length) {
      res.messages.push('Es sind keine aktiven Ämtchen eingetragen.');
      res.ms = Date.now() - t0;
      return res;
    }
    if (!persons) {
      res.status = 'rot';
      res.messages.push('Es sind keine aktiven Personen eingetragen.');
      res.ms = Date.now() - t0;
      return res;
    }

    var base = opts.baseState ? cloneState(opts.baseState) : replay(ctx, fromWeek);
    var startState = cloneState(base);
    var sim = simulate(ctx, base, fromWeek, H);
    var half = fromWeek + Math.floor(H / 2);

    var quickFail = need > persons + 1e-9;
    if (quickFail) {
      res.status = 'rot';
      res.messages.push('Ihr braucht ' + fmtNum(need) + ' Plätze pro Woche, habt aber nur ' +
        persons + (persons === 1 ? ' Person.' : ' Personen.'));
    }

    // Verschiebungen pro Ämtchen auswerten
    var per = {};
    sim.shifts.forEach(function (s) {
      var x = per[s.cid] || (per[s.cid] = { all: 0, second: 0, late: 0, early: 0, max: 0 });
      x.all++;
      if (s.w >= half) x.second++;
      if (s.shift > 0) x.late++; else x.early++;
      if (s.shift > x.max) x.max = s.shift;
    });

    if (sim.maxLate >= 2) {
      res.status = 'rot';
      var worst = [];
      ctx.chores.forEach(function (c) { var x = per[c.id]; if (x && x.max >= 2) worst.push(c); });
      if (!worst.length) {
        ctx.chores.forEach(function (c) { if ((sim.occ[c.id] || 0) < Math.floor(H / c.interval) - 1) worst.push(c); });
      }
      if (!quickFail) {
        res.messages.push(worst.length
          ? worst.map(function (c) { return q(c.name); }).join(', ') +
            (worst.length === 1 ? ' wird' : ' werden') + ' um 2 oder mehr Wochen verschoben – es staut sich auf.'
          : 'Einzelne Ämtchen werden um 2 oder mehr Wochen verschoben – es staut sich auf.');
      }
    } else {
      ctx.chores.forEach(function (c) {
        var x = per[c.id];
        if (!x) return;
        if (x.second > 0) {
          if (res.status === 'gruen') res.status = 'gelb';
          var events = x.late || x.early;
          var every = Math.max(1, Math.round(H / events));
          var how = x.early && x.late ? 'um 1 Woche verschoben und danach wieder 1 Woche vorgezogen'
            : (x.early ? 'um 1 Woche vorgezogen' : 'um 1 Woche verschoben');
          var occN = sim.occ[c.id] || 0;
          var freq = (events >= occN * 0.45) ? 'regelmässig' : 'etwa alle ' + every + ' Wochen';
          res.messages.push(q(c.name) + ' wird ' + freq + ' ' + how + '.');
        } else {
          res.info.push(q(c.name) + ' wird anfangs ' + (x.all === 1 ? 'einmal' : x.all + '-mal') +
            ' um 1 Woche verschoben, danach passt es.');
        }
      });
    }

    if (res.status === 'gruen') res.messages.unshift('Der Plan geht auf: jedes Ämtchen kommt pünktlich dran.');
    else if (res.status === 'gelb') res.messages.unshift('Der Plan geht auf, aber nicht ganz im Takt:');

    res.fairness = fairness(ctx, startState, sim.state);
    res.ms = Date.now() - t0;
    return res;
  }

  /** Verteilung in der Simulation (Differenz Endzustand − Startzustand). */
  function fairness(ctx, st0, st1) {
    var people = ctx.people.map(function (p) {
      var weeks = (st1.W[p.id] || 0) - (st0.W[p.id] || 0);
      var pts = (st1.P[p.id] || 0) - (st0.P[p.id] || 0);
      var counts = {};
      ctx.chores.concat([{ id: FREI }]).forEach(function (c) {
        counts[c.id] = ((st1.N[p.id] || {})[c.id] || 0) - ((st0.N[p.id] || {})[c.id] || 0);
      });
      return { id: p.id, name: p.name, weeks: weeks, points: pts, perWeek: weeks ? pts / weeks : 0, counts: counts };
    });
    var rates = people.map(function (p) { return p.perWeek; });
    var mean = rates.reduce(function (a, b) { return a + b; }, 0) / (rates.length || 1);
    var spread = rates.length ? (Math.max.apply(null, rates) - Math.min.apply(null, rates)) : 0;
    var perChore = ctx.chores.concat([{ id: FREI, name: 'frei' }]).map(function (c) {
      var arr = people.map(function (p) { return p.counts[c.id]; });
      return { id: c.id, name: c.name, min: Math.min.apply(null, arr), max: Math.max.apply(null, arr) };
    });
    return { people: people, mean: mean, spread: spread, spreadPct: mean ? spread / mean * 100 : 0, perChore: perChore };
  }

  // ---------------------------------------------------------------- Lösungsvorschläge

  function cloneData(data) { return JSON.parse(JSON.stringify(data)); }

  /** Wendet Änderungen (aus Vorschlägen) auf eine Kopie der Daten an. */
  function applyChanges(data, changes) {
    var d = cloneData(data);
    var byId = {};
    d.chores.forEach(function (c) { byId[c.id] = c; });
    changes.forEach(function (ch) {
      if (ch.type === 'interval' && byId[ch.choreId]) byId[ch.choreId].interval = ch.interval;
      if (ch.type === 'pause' && byId[ch.choreId]) byId[ch.choreId].paused = true;
      if (ch.type === 'merge' && byId[ch.keepId] && byId[ch.dropId]) {
        var k = byId[ch.keepId];
        k.name = ch.name; k.effort = ch.effort; k.reps = ch.reps; k.desc = ch.desc;
        byId[ch.dropId].archived = true;
      }
    });
    return d;
  }

  function intervalText(n) { return n === 1 ? 'jede Woche' : 'alle ' + n + ' Wochen'; }

  function singleChanges(ctx) {
    var out = [];
    ctx.chores.forEach(function (c) {
      var targets = c.interval === 1 ? [2] : [c.interval + 1, c.interval + 2];
      targets.forEach(function (n2) {
        var fits = null;
        ctx.chores.forEach(function (o) {
          if (fits || o.id === c.id || o.interval === 1) return;
          var before = (c.interval % o.interval === 0) || (o.interval % c.interval === 0);
          var after = (n2 % o.interval === 0) || (o.interval % n2 === 0);
          if (after && !before) fits = o;
        });
        out.push({
          changes: [{ type: 'interval', choreId: c.id, interval: n2 }],
          df: 1 / c.interval - 1 / n2, kind: 0, extra: 0.02 * (c.reps - 1),
          text: q(c.name) + ' ' + intervalText(n2) + ' statt ' + intervalText(c.interval) +
            (fits ? ' (passt dann in den Rhythmus von ' + q(fits.name) + ')' : ''),
          ids: [c.id]
        });
      });
    });
    // zwei leichte Ämtchen mit gleichem Intervall zusammenlegen
    for (var i = 0; i < ctx.chores.length; i++) {
      for (var j = i + 1; j < ctx.chores.length; j++) {
        var a = ctx.chores[i], b = ctx.chores[j];
        if (a.interval !== b.interval || a.effort > 2 || b.effort > 2 || a.effort + b.effort > 3) continue;
        var keep = a.effort <= b.effort ? a : b, drop = keep === a ? b : a;
        var name = keep.name + ' & ' + drop.name;
        var effort = Math.min(3, a.effort + b.effort);
        out.push({
          changes: [{
            type: 'merge', keepId: keep.id, dropId: drop.id, name: name, effort: effort,
            reps: Math.max(a.reps, b.reps), desc: [keep.desc, drop.desc].filter(Boolean).join(' / ')
          }],
          df: 1 / a.interval, kind: 1, extra: 0,
          text: q(a.name) + ' und ' + q(b.name) + ' zu einem Ämtchen zusammenlegen (Aufwand ' + effort + ')',
          ids: [a.id, b.id]
        });
      }
    }
    ctx.chores.forEach(function (c) {
      out.push({ changes: [{ type: 'pause', choreId: c.id }], df: 1 / c.interval, kind: 2, extra: 0.02 * (c.reps - 1),
        text: q(c.name) + ' pausieren', ids: [c.id] });
    });
    return out;
  }

  var RANK = { gruen: 0, gelb: 1, rot: 2 };
  function size(s) { return s.df + (s.extra || 0); }

  /**
   * Erzeugt geprüfte Lösungsvorschläge (kleinste Änderung zuerst).
   * opts.maxMs: Zeitbudget, opts.limit: max. Anzahl Vorschläge
   */
  function suggestions(data, fromWeek, current, opts) {
    opts = opts || {};
    var t0 = Date.now();
    var maxMs = opts.maxMs || 1500;
    var limit = opts.limit || 5;
    if (!current) current = check(data, fromWeek);
    if (current.status === 'gruen') return [];

    var ctx = prepare(data, { ignoreAbsences: true, noSwaps: true });
    var base = replay(ctx, fromWeek);
    var persons = ctx.people.length;
    var need = neededSlots(ctx);
    if (!persons) return [];

    function test(cands) {
      var d2 = applyChanges(data, cands.changes);
      var r = check(d2, fromWeek, { baseState: base, horizon: opts.horizon });
      cands.result = r.status;
      cands.messages = r.messages;
      return r.status;
    }

    var singles = singleChanges(ctx);
    var tested = [];
    singles.forEach(function (s) {
      if (Date.now() - t0 > maxMs) return;
      if (need - s.df > persons + 1e-9) { s.result = 'rot'; return; }
      test(s);
      tested.push(s);
    });

    var better = function (s) { return RANK[s.result] < RANK[current.status]; };
    var greens = tested.filter(function (s) { return s.result === 'gruen'; });

    // Paare von Änderungen, wenn keine einzelne Änderung reicht
    var pairs = [];
    if (greens.length < 3) {
      var greenIds = {};
      greens.forEach(function (g) { greenIds[g.text] = true; });
      var pool = singles.filter(function (s) { return !greenIds[s.text]; });
      for (var i = 0; i < pool.length; i++) {
        for (var j = i + 1; j < pool.length; j++) {
          var a = pool[i], b = pool[j];
          var overlap = a.ids.some(function (x) { return b.ids.indexOf(x) >= 0; });
          if (overlap) continue;
          if (need - a.df - b.df > persons + 1e-9) continue;
          pairs.push({
            changes: a.changes.concat(b.changes), df: a.df + b.df, extra: a.extra + b.extra, kind: Math.max(a.kind, b.kind),
            text: a.text + ', dazu ' + b.text, parts: [a.text, b.text], ids: a.ids.concat(b.ids), two: true,
            sig: [a.kind, b.kind].sort().join('+')
          });
        }
      }
      pairs.sort(function (a, b) { return (size(a) - size(b)) || (a.kind - b.kind); });
      var found = 0;
      for (var k = 0; k < pairs.length && k < 60 && found < 2 * limit; k++) {
        if (Date.now() - t0 > maxMs) break;
        if (test(pairs[k]) === 'gruen') found++;
      }
    }

    var all = tested.concat(pairs.filter(function (p) { return p.result; }))
      .filter(better)
      .sort(function (a, b) {
        return (RANK[a.result] - RANK[b.result]) || ((a.two ? 1 : 0) - (b.two ? 1 : 0)) ||
          (size(a) - size(b)) || (a.kind - b.kind);
      });

    // Vielfalt: höchstens 2 Vorschläge derselben Art und Grösse
    var seen = {}, out = [];
    all.forEach(function (s) {
      var key = s.result + '|' + (s.sig || String(s.kind));
      seen[key] = (seen[key] || 0) + 1;
      if (seen[key] <= 2 && out.length < limit) out.push(s);
    });
    return out.map(function (s) {
      return { text: s.text, parts: s.parts || [s.text], changes: s.changes, result: s.result, df: s.df, messages: s.messages };
    });
  }

  // ---------------------------------------------------------------- Hinweise und Statistik

  /** Wochen, in denen wegen Ferien etwas verschoben wird. */
  function holidayNotes(data, weeks) {
    var ctx = prepare(data);
    var activeN = ctx.people.length;
    var notes = [];
    weeks.forEach(function (r) {
      (r.extrasDelayed || []).forEach(function (d) {
        notes.push({ w: r.w, text: weekShort(r.w) + ': ' + q(d.name) + ' wird verschoben, weil alle Beteiligten weg sind.' });
      });
      if (r.present < activeN && r.delayed && r.delayed.length) {
        notes.push({
          w: r.w,
          text: weekShort(r.w) + ': wegen Ferien ' + (r.delayed.length === 1 ? 'wird ' : 'werden ') +
            r.delayed.map(function (d) { return q(d.name); }).join(', ') + ' auf ' + weekShort(r.w + 1) + ' verschoben.'
        });
      }
    });
    return notes;
  }

  // ---------------------------------------------------------------- Abhaken

  /** Ende der Woche w (Montag 0:00 der Folgewoche, Ortszeit) in Millisekunden. */
  function weekEndMs(w) {
    var a = ymdFromDay(mondayOfWeek(w + 1));
    return new Date(a.y, a.m - 1, a.d).getTime();
  }

  function isTask(item) { return !!item && item.choreId !== FREI && item.choreId !== FERIEN; }

  function doneCount(item) {
    var reps = Math.max(1, item.reps || 1), d = item.done || [], n = 0;
    for (var i = 0; i < reps; i++) if (d[i]) n++;
    return n;
  }

  /**
   * Status eines Eintrags (normale Zeile oder Zusatz-Ämtchen):
   * 'erledigt' | 'nachgeholt' | 'erlassen' | 'offen' (vergangene Woche) | 'laufend' | 'alt' (vor dem Abhaken) | null
   */
  function itemStatus(item, w, curWeek) {
    if (!isTask(item)) return null;
    if (item.legacy) return 'alt';
    if (item.waived) return 'erlassen';
    var reps = Math.max(1, item.reps || 1), d = item.done || [], n = 0, maxTs = 0;
    for (var i = 0; i < reps; i++) if (d[i]) { n++; if (d[i] > maxTs) maxTs = d[i]; }
    if (n >= reps) return maxTs < weekEndMs(w) ? 'erledigt' : 'nachgeholt';
    if (w >= curWeek) return 'laufend';
    return item.soft ? 'alt' : 'offen';   // soft: Woche des Updates, nie „offen“
  }

  /** Alle offenen Einträge aus vergangenen Wochen (älteste zuerst). */
  function openItems(data, curWeek) {
    var out = [];
    var ctx = prepare(data);
    historyWeeks(ctx).forEach(function (w) {
      if (w >= curWeek) return;
      var rec = ctx.history[w];
      [['row', rec.rows || []], ['extra', rec.extras || []]].forEach(function (pair) {
        pair[1].forEach(function (item, idx) {
          if (itemStatus(item, w, curWeek) !== 'offen') return;
          var c = ctx.choreById[item.choreId];
          out.push({ w: w, kind: pair[0], idx: idx, personId: item.personId, choreId: item.choreId,
            name: c ? c.name : item.choreName, reps: Math.max(1, item.reps || 1), done: doneCount(item) });
        });
      });
    });
    return out;
  }

  /** Ist der Erinnerungszeitpunkt dieser Woche erreicht? day: 0=So … 6=Sa (wie Date.getDay), Standard Fr 18 Uhr. */
  function reminderDue(settings, now) {
    var s = settings || {};
    var day = s.remindDay === undefined ? 5 : +s.remindDay;
    var hour = s.remindHour === undefined ? 18 : +s.remindHour;
    var cur = ((now.getDay() + 6) % 7) * 24 + now.getHours() + now.getMinutes() / 60;
    return cur >= ((day + 6) % 7) * 24 + hour;
  }

  function itemsOf(rec, kind) { return kind === 'extra' ? (rec.extras || []) : (rec.rows || []); }

  /** Ein Kästchen umschalten (gibt eine Kopie der Woche zurück). */
  function toggleDone(rec, kind, idx, k, nowMs) {
    var copy = JSON.parse(JSON.stringify(rec));
    var item = itemsOf(copy, kind)[idx];
    if (!isTask(item)) return copy;
    var reps = Math.max(1, item.reps || 1);
    var d = item.done || [];
    while (d.length < reps) d.push(0);
    d[k] = d[k] ? 0 : nowMs;
    item.done = d;
    return copy;
  }

  /** Alle fehlenden Durchgänge abhaken (Nachholen). */
  function completeItem(rec, kind, idx, nowMs) {
    var copy = JSON.parse(JSON.stringify(rec));
    var item = itemsOf(copy, kind)[idx];
    if (!isTask(item)) return copy;
    var reps = Math.max(1, item.reps || 1), d = item.done || [];
    for (var i = 0; i < reps; i++) if (!d[i]) d[i] = nowMs;
    item.done = d;
    return copy;
  }

  /** Nachholen rückgängig: die zuletzt gesetzten Häkchen (Zeitstempel nowMs) wieder entfernen. */
  function uncompleteItem(rec, kind, idx, stampMs) {
    var copy = JSON.parse(JSON.stringify(rec));
    var item = itemsOf(copy, kind)[idx];
    if (!item || !item.done) return copy;
    item.done = item.done.map(function (t) { return t === stampMs ? 0 : t; });
    return copy;
  }

  function setWaived(rec, kind, idx, on, nowMs) {
    var copy = JSON.parse(JSON.stringify(rec));
    var item = itemsOf(copy, kind)[idx];
    if (!isTask(item)) return copy;
    if (on) item.waived = nowMs; else delete item.waived;
    return copy;
  }

  // ---------------------------------------------------------------- Statistik

  function blankStatus() { return { erledigt: 0, nachgeholt: 0, erlassen: 0, offen: 0 }; }
  function blankBucket() {
    return { points: 0, weeks: 0, frei: 0, ferien: 0, chores: {}, st: blankStatus(), x: { chores: {}, st: blankStatus() } };
  }

  /** Statistik aus der Historie. year: ISO-Jahr für „dieses Jahr“. curWeek: laufende Woche. */
  function stats(data, year, curWeek) {
    var ctx = prepare(data);
    if (curWeek === undefined) curWeek = 1e9;
    var people = {};
    (data.people || []).forEach(function (p) {
      people[p.id] = { id: p.id, name: p.name, color: p.color, removed: !!p.removed, active: p.active !== false,
        all: blankBucket(), year: blankBucket() };
    });
    function person(id, name) {
      return people[id] || (people[id] = { id: id, name: name || '?', removed: true, all: blankBucket(), year: blankBucket() });
    }
    var choreNames = {}, extraNames = {};
    function nameOf(map, item) {
      if (!map[item.choreId]) {
        var c = ctx.choreById[item.choreId];
        map[item.choreId] = c ? c.name : (item.choreName || '?');
      }
    }
    historyWeeks(ctx).forEach(function (w) {
      var rec = ctx.history[w];
      var inYear = isoWeek(w).year === year;
      (rec.rows || []).forEach(function (r) {
        var p = person(r.personId, r.name);
        var stt = itemStatus(r, w, curWeek);
        [p.all].concat(inYear ? [p.year] : []).forEach(function (b) {
          if (r.choreId === FERIEN) { b.ferien++; return; }
          b.weeks++;
          if (r.choreId === FREI) { b.frei++; return; }
          b.points += num(r.effort, 0);
          b.chores[r.choreId] = (b.chores[r.choreId] || 0) + 1;
          if (b.st[stt] !== undefined) b.st[stt]++;
        });
        if (isTask(r)) nameOf(choreNames, r);
      });
      (rec.extras || []).forEach(function (e) {
        var p = person(e.personId);
        var stt = itemStatus(e, w, curWeek);
        [p.all].concat(inYear ? [p.year] : []).forEach(function (b) {
          b.x.chores[e.choreId] = (b.x.chores[e.choreId] || 0) + 1;
          if (b.x.st[stt] !== undefined) b.x.st[stt]++;
        });
        nameOf(extraNames, e);
      });
    });
    return { people: Object.keys(people).map(function (k) { return people[k]; }), choreNames: choreNames, extraNames: extraNames };
  }

  return {
    FREI: FREI, FERIEN: FERIEN, MONTHS: MONTHS,
    dayFromDate: dayFromDate, dayFromISO: dayFromISO, isoFromDay: isoFromDay, ymdFromDay: ymdFromDay,
    weekOfDay: weekOfDay, weekOfDate: weekOfDate, weekOfISO: weekOfISO, mondayOfWeek: mondayOfWeek,
    isoWeek: isoWeek, weekLabel: weekLabel, weekShort: weekShort, weekRangeText: weekRangeText,
    shortDate: shortDate, longDate: longDate, fmtNum: fmtNum, pad: pad,
    prepare: prepare, absentInWeek: absentInWeek, presentPeople: presentPeople,
    hungarian: hungarian, plan: plan, catchUp: catchUp, swapInRecord: swapInRecord,
    check: check, suggestions: suggestions, applyChanges: applyChanges,
    holidayNotes: holidayNotes, stats: stats, neededSlots: function (d) { return neededSlots(prepare(d)); },
    weekEndMs: weekEndMs, isTask: isTask, doneCount: doneCount, itemStatus: itemStatus, openItems: openItems,
    reminderDue: reminderDue, toggleDone: toggleDone, completeItem: completeItem, uncompleteItem: uncompleteItem,
    setWaived: setWaived
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Logic;
