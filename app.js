/*
 * Ämtchenplan – Oberfläche
 * Verbindet Logic (Berechnung), Store (Speicher) und Sync (GitHub) mit der Anzeige.
 * Zwei Rollen: „Wand-iPad“ (hier wird alles verwaltet) und „Nur ansehen“ (Handys).
 */
(function () {
  'use strict';

  var APP_VERSION = '2.0.2';
  var IDLE_MS = 3 * 60 * 1000;     // nach 3 Minuten ohne Berührung zurück zur Hauptseite
  var WAKE_MS = 60 * 1000;         // Nachtmodus: Antippen weckt für 1 Minute
  var SYNC_DELAY_MS = 60 * 1000;   // Änderungen 1 Minute sammeln, dann hochladen
  var VIEW_REFRESH_MS = 5 * 60 * 1000;

  var L = Logic, S = Store, Y = Sync;
  var data = null, curWeek, role = null;
  var view = 'main', adminTab = 'pruefung', unlocked = false, statsAll = false;
  var checkResult = null, suggest = null, suggestBusy = false, checkTimer = null;
  var wakeUntil = 0, lastTouch = Date.now(), saveFailed = false;
  var modalState = null;
  var loadInfo = { source: 'main', mainBroken: false, warn: [] };
  var persistState = 'unbekannt';
  var syncTimer = null, syncBusy = false;
  var welcome = { step: 'role', lost: false, remote: null, remoteErr: null };
  var viewerBusy = false, lastRemind = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function q(s) { return '„' + s + '“'; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  var WD_SHORT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  var WD_LONG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

  /** „heute 12:05“, „gestern 08:10“, „Mo 14.12. 09:12“ */
  function fmtStamp(v) {
    if (!v) return '–';
    var d = new Date(v), now = new Date();
    if (isNaN(d.getTime())) return '–';
    var t = d.getHours() + ':' + pad(d.getMinutes());
    var dd = L.dayFromDate(d), dn = L.dayFromDate(now);
    if (dd === dn) return 'heute ' + t;
    if (dd === dn - 1) return 'gestern ' + t;
    return WD_SHORT[d.getDay()] + ' ' + d.getDate() + '.' + (d.getMonth() + 1) + '.' +
      (d.getFullYear() !== now.getFullYear() ? d.getFullYear() : '') + ' ' + t;
  }

  // ------------------------------------------------------------------ Daten

  function persist() {
    saveFailed = !S.save(data);
    scheduleSync();
  }

  function peopleSorted(includeInactive, d) {
    d = d || data;
    return d.people.filter(function (p) { return !p.removed && (includeInactive || p.active !== false); })
      .slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
  }
  function personById(id, d) {
    d = d || data;
    for (var i = 0; i < d.people.length; i++) if (d.people[i].id === id) return d.people[i];
    return null;
  }
  function choreById(id, d) {
    d = d || data;
    for (var i = 0; i < d.chores.length; i++) if (d.chores[i].id === id) return d.chores[i];
    return null;
  }
  function choreName(item, d) {
    var c = choreById(item.choreId, d);
    return c ? c.name : (item.choreName || '?');
  }

  /** Verpasste und aktuelle Woche einfrieren. */
  function catchUp() {
    var recs = L.catchUp(data, curWeek);
    if (!recs.length) return;
    recs.forEach(function (r) { data.weeks[r.w] = r; });
    Object.keys(data.swaps).forEach(function (k) { if (+k <= curWeek) delete data.swaps[k]; });
    persist();
  }

  /** Nach Änderungen am Plan: speichern, neu zeichnen, Prüfung neu anstossen. */
  function changed() {
    persist();
    checkResult = null; suggest = null;
    render();
    scheduleCheck();
  }
  /** Nach Häkchen: speichern und neu zeichnen (der Plan ändert sich dadurch nicht). */
  function changedLight() {
    persist();
    render();
  }

  function scheduleCheck() {
    if (checkTimer) clearTimeout(checkTimer);
    checkTimer = setTimeout(runCheck, 250);
  }

  function runCheck() {
    checkTimer = null;
    if (!data) return;
    try {
      checkResult = L.check(data, curWeek + 1);
    } catch (e) {
      checkResult = { status: 'rot', messages: ['Fehler bei der Prüfung: ' + e.message], info: [], need: 0, persons: 0 };
    }
    suggest = null;
    renderHints();
    if (view === 'admin' && adminTab === 'pruefung') renderAdmin();
    if (checkResult.status !== 'gruen') {
      suggestBusy = true;
      setTimeout(function () {
        try { suggest = L.suggestions(data, curWeek + 1, checkResult, { maxMs: 2500 }); } catch (e) { suggest = []; }
        suggestBusy = false;
        if (view === 'admin' && adminTab === 'pruefung') renderAdmin();
      }, 30);
    }
  }

  function requestPersist() {
    var st = navigator.storage;
    if (!st || !st.persist) { persistState = 'nicht unterstützt'; return; }
    try {
      var p = st.persisted ? st.persisted() : Promise.resolve(false);
      p.then(function (already) {
        if (already) { persistState = 'gewährt'; return; }
        return st.persist().then(function (g) { persistState = g ? 'gewährt' : 'von Safari (noch) nicht gewährt'; });
      }).catch(function () { persistState = 'nicht verfügbar'; });
    } catch (e) { persistState = 'nicht verfügbar'; }
  }

  // ------------------------------------------------------------------ GitHub-Abgleich

  function syncTarget() { return Y.target(data.settings.github); }

  function scheduleSync(soon) {
    if (role !== 'wand' || !data || !S.getToken()) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(function () { doSync(false); }, soon ? 5000 : SYNC_DELAY_MS);
  }

  function doSync(manual) {
    syncTimer = null;
    var token = S.getToken(), t = syncTarget();
    if (!token || !t.ok) { if (manual) toast('Bitte zuerst Repository und Token eintragen'); return; }
    if (syncBusy) { scheduleSync(); return; }
    syncBusy = true;
    var st = S.getSync();
    st.lastTry = new Date().toISOString();
    S.setSync(st);
    Y.upload(t, token, S.publicPayload(data, S.lastSaved())).then(function () {
      var s2 = S.getSync();
      s2.lastOk = new Date().toISOString(); s2.lastError = null; s2.failCount = 0;
      S.setSync(s2);
      syncBusy = false;
      if (manual) toast('Auf GitHub hochgeladen');
      afterSyncRender();
    }, function (e) {
      var s2 = S.getSync();
      s2.lastError = (e && e.message) || 'Unbekannter Fehler';
      s2.failCount = (s2.failCount || 0) + 1;
      S.setSync(s2);
      syncBusy = false;
      if (manual) toast('Hochladen fehlgeschlagen: ' + s2.lastError);
      var mins = [5, 15, 60][Math.min(2, s2.failCount - 1)];
      if (!/Token ungültig|nicht schreiben|nicht gefunden/.test(s2.lastError)) {
        syncTimer = setTimeout(function () { doSync(false); }, mins * 60000);
      }
      afterSyncRender();
    });
  }
  function afterSyncRender() {
    if (view === 'admin' && adminTab === 'einstellungen') renderAdmin();
    renderHints();
  }

  /** Einmal täglich hochladen (auch ohne Änderung), damit die Handys sehen, dass alles aktuell ist. */
  function dailySync() {
    if (role !== 'wand' || !S.getToken() || syncTimer || syncBusy) return;
    var st = S.getSync();
    var last = st.lastOk ? new Date(st.lastOk).getTime() : 0;
    var tried = st.lastTry ? new Date(st.lastTry).getTime() : 0;
    if (Date.now() - last > 24 * 3600 * 1000 && Date.now() - tried > 15 * 60000) doSync(false);
  }

  /** Handy? (kürzere Bildschirmseite unter 600 Punkten; iPads haben mindestens 744) */
  function isPhone() {
    var sc = window.screen || {};
    var a = sc.width || window.innerWidth, b = sc.height || window.innerHeight;
    return Math.min(a, b) < 600;
  }

  function appUrl() {
    return location.origin + location.pathname.replace(/index\.html$/, '');
  }

  // ------------------------------------------------------------------ Navigation

  var VIEWS = ['main', 'preview', 'admin', 'welcome', 'viewer'];

  function show(v) {
    view = v;
    VIEWS.forEach(function (name) {
      $('view-' + name).className = 'view' + (name === 'main' ? '' : ' panel') + (name === v ? '' : ' hidden');
    });
    if (v === 'main') { unlocked = false; closeModal(); }
    render();
    updateNight();
  }

  function render() {
    if (view === 'main') renderMain();
    if (view === 'preview') renderPreview();
    if (view === 'admin') renderAdmin();
    if (view === 'welcome') renderWelcome();
    if (view === 'viewer') renderViewer();
  }

  // ------------------------------------------------------------------ Hauptseite

  function boxesHtml(item, kind, i, small) {
    var reps = Math.max(1, item.reps || 1), d = item.done || [], h = '';
    for (var k = 0; k < reps; k++) {
      h += '<button class="box' + (small ? ' small' : '') + (d[k] ? ' on' : '') + '" data-act="tick" data-kind="' + kind +
        '" data-i="' + i + '" data-k="' + k + '">' + (d[k] ? '✓' : '') + '</button>';
    }
    return '<span class="boxes">' + h + '</span>';
  }

  function isComplete(item) { return L.doneCount(item) >= Math.max(1, item.reps || 1); }

  function overdueHtml(items) {
    function when(w) { return w === curWeek - 1 ? 'von letzter Woche' : 'von ' + L.weekShort(w); }
    function box(o) {
      return '<button class="box small" data-act="catchup" data-w="' + o.w + '" data-kind="' + o.kind + '" data-i="' + o.idx + '"></button>';
    }
    if (items.length === 1) {
      var o = items[0];
      var prog = o.reps > 1 ? ' (' + o.done + ' von ' + o.reps + ' erledigt)' : '';
      return '<div class="note overdue single"><span class="ntext">Ämtchen ' + when(o.w) + ' noch offen: <b>' + esc(o.name) + '</b>' +
        esc(prog) + '. Bitte nachholen.</span>' + box(o) + '</div>';
    }
    return '<div class="note overdue"><span class="ntext">' + items.length + ' Ämtchen offen – bitte nachholen:</span>' +
      items.slice(0, 2).map(function (x) {
        return '<span class="chip">' + esc(x.name) + ' <small>(' + L.weekShort(x.w) + ')</small>' + box(x) + '</span>';
      }).join('') + (items.length > 2 ? '<span class="more">+ ' + (items.length - 2) + ' weitere</span>' : '') + '</div>';
  }

  function renderMain() {
    $('kw-num').textContent = L.weekShort(curWeek);
    $('kw-range').textContent = ' · ' + L.weekRangeText(curWeek, true);
    updateClock();

    var rec = data.weeks[curWeek];
    var remind = L.reminderDue(data.settings, new Date());
    lastRemind = remind;
    var openBy = {};
    L.openItems(data, curWeek).forEach(function (o) { (openBy[o.personId] = openBy[o.personId] || []).push(o); });
    var html = '', total = 0;

    (rec ? rec.rows : []).forEach(function (r, ri) {
      var p = personById(r.personId);
      if (!p || p.removed) return;
      var cls = 'row', what, boxes = '', openNow = 0;
      if (r.choreId === L.FERIEN) {
        cls += ' is-away';
        what = '<span class="away">Ferien</span>';
      } else if (r.choreId === L.FREI) {
        cls += ' is-free';
        what = '<span class="free">frei</span><span class="desc">Geniess die Woche!</span>';
      } else {
        var c = choreById(r.choreId);
        var reps = r.reps || 1;
        var done = isComplete(r);
        if (done) cls += ' done'; else openNow++;
        what = '<span class="chore">' + esc(choreName(r)) + '</span>' +
          (reps > 1 ? '<span class="reps">' + reps + '×</span>' : '') +
          (c && c.desc ? '<span class="desc">' + esc(c.desc) + '</span>' : '');
        boxes = r.legacy ? '' : boxesHtml(r, 'row', ri);
      }
      var subs = '';
      var nSubs = 0;
      (rec.extras || []).forEach(function (e, ei) {
        if (e.personId !== p.id) return;
        var eDone = isComplete(e);
        if (!eDone) openNow++;
        nSubs++;
        subs += '<div class="sub' + (eDone ? ' done' : '') + '"><span class="xname">+ ' + esc(choreName(e)) +
          ((e.reps || 1) > 1 ? ' <span class="reps">' + e.reps + '×</span>' : '') + '</span>' +
          (e.legacy ? '' : boxesHtml(e, 'extra', ei, true)) + '</div>';
      });
      var notes = '';
      var nNotes = 0;
      if (remind && openNow) {
        notes += '<div class="note remind">Bitte erledige noch ' + (openNow > 1 ? 'deine Ämtchen' : 'dein Ämtchen') + ' für diese Woche.</div>';
        nNotes++;
      }
      if (openBy[p.id]) { notes += overdueHtml(openBy[p.id]); nNotes++; }
      var units = 1 + nSubs * 0.5 + nNotes * 0.55;
      total += units;
      html += '<div class="' + cls + '" style="--c:' + esc(p.color || '#888') + ';-webkit-box-flex:' + units + ';flex-grow:' + units + '">' +
        '<div class="line"><div class="who"><span class="dot"></span><span class="name">' + esc(p.name) + '</span></div>' +
        '<div class="what">' + what + '</div>' + boxes + '</div>' + subs + notes + '</div>';
    });
    if (!html) html = '<div class="empty">Noch keine Personen eingetragen. Tippe unten auf „Plan &amp; Verwaltung“.</div>';
    var box = $('rows');
    box.innerHTML = html;
    box.setAttribute('data-units', total || 1);
    fitRows();
    renderHints();
  }

  /** Schriftgrösse so wählen, dass alle Zeilen gut lesbar Platz haben (danach verkleinern, bis nichts überläuft). */
  function fitRows() {
    var box = $('rows');
    var units = parseFloat(box.getAttribute('data-units')) || box.children.length || 1;
    var h = box.clientHeight || window.innerHeight * 0.75;
    var w = window.innerWidth;
    var fs = Math.round(Math.min(h / (units * 1.7), w * 0.052, 72));
    box.style.fontSize = fs + 'px';
    for (var i = 0; i < 20 && fs > 14 && overflowing(box); i++) {
      fs -= 2;
      box.style.fontSize = fs + 'px';
    }
  }
  function overflowing(box) {
    if (box.scrollHeight > box.clientHeight + 1) return true;
    for (var i = 0; i < box.children.length; i++) {
      var c = box.children[i];
      if (c.scrollHeight > c.clientHeight + 1) return true;
    }
    return false;
  }

  function renderHints() {
    if (view !== 'main' || !data) return;
    var hints = [];
    if (saveFailed) hints.push({ cls: 'bad', t: 'Speichern hat nicht geklappt – bitte sofort ein Backup machen.' });
    if (loadInfo.source === 'prev') hints.push({ cls: 'bad', t: 'Die Hauptkopie war beschädigt. Die Daten wurden aus der Zweitkopie geladen – bitte prüfen.' });
    if (loadInfo.source === 'idb') hints.push({ cls: 'bad', t: 'Die Daten wurden aus dem Zweitspeicher wiederhergestellt – bitte prüfen.' });
    if (checkResult && checkResult.status === 'rot') hints.push({ cls: 'bad', t: '● ' + checkResult.messages[0] });
    if (checkResult && checkResult.status === 'gelb') hints.push({ cls: 'warn', t: '● Der Plan geht nicht ganz im Takt auf (Details in der Verwaltung).' });
    var rec = data.weeks[curWeek];
    if (rec && rec.delayed && rec.delayed.length && rec.present < peopleSorted().length) {
      hints.push({ cls: '', t: 'Wegen Ferien diese Woche verschoben: ' + rec.delayed.map(function (d) { return d.name; }).join(', ') });
    }
    if (S.getToken()) {
      var st = S.getSync();
      var stale = !st.lastOk || Date.now() - new Date(st.lastOk).getTime() > 26 * 3600 * 1000;
      if (st.lastError && stale) hints.push({ cls: 'warn', t: 'GitHub-Abgleich klappt nicht: ' + st.lastError });
    }
    var lb = data.settings.lastBackup ? new Date(data.settings.lastBackup) : null;
    var days = lb ? Math.floor((Date.now() - lb.getTime()) / 86400000) : null;
    if (days === null) hints.push({ cls: '', t: 'Noch kein Backup gemacht.' });
    else if (days > 30) hints.push({ cls: '', t: 'Letztes Backup vor ' + days + ' Tagen.' });
    $('hints').innerHTML = hints.map(function (h) { return '<div class="hint ' + h.cls + '">' + esc(h.t) + '</div>'; }).join('');
  }

  function updateClock() {
    var d = new Date();
    var t = d.getHours() + ':' + pad(d.getMinutes());
    $('clock').textContent = t;
    $('today').textContent = L.longDate(d);
    $('night-clock').textContent = t;
  }

  function tickItem(el) {
    var kind = el.getAttribute('data-kind'), i = +el.getAttribute('data-i'), k = +el.getAttribute('data-k');
    var rec = data.weeks[curWeek];
    if (!rec) return;
    data.weeks[curWeek] = L.toggleDone(rec, kind, i, k, Date.now());
    changedLight();
  }

  function catchupItem(el) {
    var w = +el.getAttribute('data-w'), kind = el.getAttribute('data-kind'), i = +el.getAttribute('data-i');
    var rec = data.weeks[w];
    if (!rec) return;
    var stamp = Date.now();
    data.weeks[w] = L.completeItem(rec, kind, i, stamp);
    changedLight();
    toast('Nachgeholt ✓', 'Rückgängig', function () {
      data.weeks[w] = L.uncompleteItem(data.weeks[w], kind, i, stamp);
      changedLight();
    });
  }

  // ------------------------------------------------------------------ Nachtmodus

  function isNight(d) {
    var s = data.settings;
    if (!s.nightOn) return false;
    var h = d.getHours(), f = +s.nightFrom, t = +s.nightTo;
    if (f === t) return false;
    return f < t ? (h >= f && h < t) : (h >= f || h < t);
  }
  function updateNight() {
    var on = role === 'wand' && data && view === 'main' && isNight(new Date()) && Date.now() > wakeUntil && !modalState;
    $('night').className = on ? '' : 'hidden';
  }

  // ------------------------------------------------------------------ Takt

  function tick() {
    var w = L.weekOfDate(new Date());
    if (role === 'ansicht') {
      if (w !== curWeek) { curWeek = w; render(); }
      return;
    }
    if (!data) return;
    if (w !== curWeek) {
      curWeek = w;
      catchUp();
      checkResult = null; suggest = null;
      render();
      scheduleCheck();
    } else if (view === 'main' && L.reminderDue(data.settings, new Date()) !== lastRemind) {
      renderMain();   // Erinnerungen erscheinen pünktlich
    }
    updateClock();
    if ((view === 'preview' || view === 'admin') && Date.now() - lastTouch > IDLE_MS) show('main');
    updateNight();
    dailySync();
  }

  // ------------------------------------------------------------------ Vorschau

  function cellHtml(r, p, d, isCur) {
    var row = null;
    r.rows.forEach(function (x) { if (x.personId === p.id) row = x; });
    var swapped = false;
    (r.swapped || []).forEach(function (pr) { if (pr[0] === p.id || pr[1] === p.id) swapped = true; });
    var extras = (r.extras || []).filter(function (e) { return e.personId === p.id; });
    if (!row && !extras.length) return '<td class="na">–</td>';
    var txt = '', cls = '';
    if (!row) txt = '–';
    else if (row.choreId === L.FERIEN) { txt = 'Ferien'; cls = 'away'; }
    else if (row.choreId === L.FREI) { txt = 'frei'; cls = 'free'; }
    else txt = choreName(row, d);
    var tags = '';
    if (row && row.shift === 1) tags += ' <span class="tag">+1</span>';
    if (row && row.shift === -1) tags += ' <span class="tag">−1</span>';
    if (swapped) tags += ' <span class="tag">⇄</span>';
    if (isCur && row && L.isTask(row) && isComplete(row)) tags += ' <span class="ok">✓</span>';
    var x = extras.map(function (e) {
      return '<div class="xcell">+ ' + esc(choreName(e, d)) + (isCur && isComplete(e) ? ' <span class="ok">✓</span>' : '') + '</div>';
    }).join('');
    return '<td class="' + cls + (swapped ? ' swapped' : '') + '">' + esc(txt) + tags + x + '</td>';
  }

  function renderPreview() {
    var weeks = L.plan(data, curWeek, 9);
    var people = peopleSorted();
    var notes = L.holidayNotes(data, weeks);
    var head = '<tr><th class="wk">Woche</th>' + people.map(function (p) {
      return '<th><span class="dot" style="--c:' + esc(p.color) + '"></span>' + esc(p.name) + '</th>';
    }).join('') + '</tr>';
    var body = weeks.map(function (r) {
      var extra = [];
      if (r.delayed && r.delayed.length) extra.push('verschoben: ' + r.delayed.map(function (d) { return d.name; }).join(', '));
      if (r.pulled && r.pulled.length) extra.push('vorgezogen: ' + r.pulled.map(function (id) { var c = choreById(id); return c ? c.name : ''; }).join(', '));
      return '<tr class="' + (r.w === curWeek ? 'current' : '') + '">' +
        '<td class="wk"><b>' + L.weekShort(r.w) + (r.w === curWeek ? ' · jetzt' : '') + '</b><br><small>' +
        esc(L.weekRangeText(r.w)) + '</small>' +
        (extra.length ? '<div class="wk-note">' + esc(extra.join(' · ')) + '</div>' : '') +
        '<button class="btn small swap-btn" data-act="swap" data-w="' + r.w + '">⇄ Tauschen</button></td>' +
        people.map(function (p) { return cellHtml(r, p, data, r.w === curWeek); }).join('') + '</tr>';
    }).join('');

    $('view-preview').innerHTML =
      '<div class="bar"><button class="btn" data-act="go-main">‹ Zurück</button><h1>Plan der nächsten 8 Wochen</h1>' +
      '<button class="btn" data-act="open-admin">Verwaltung</button></div>' +
      '<div class="content"><div class="table-wrap"><table class="plan">' + head + body + '</table></div>' +
      (notes.length ? '<div class="notes">' + notes.map(function (n) { return '<div>⚠︎ ' + esc(n.text) + '</div>'; }).join('') + '</div>' : '') +
      '<p class="muted small">„+ …“ = Zusatz-Ämtchen, „+1“ = eine Woche später als geplant, „−1“ = eine Woche früher, „⇄“ = getauscht, ✓ = erledigt. ' +
      'Die laufende Woche bleibt fix; spätere Wochen werden bei Änderungen neu berechnet.</p></div>';
  }

  function openSwap(w) {
    var rec = L.plan(data, w, 1)[0];
    var frozen = !!data.weeks[w];
    var present = rec.rows.filter(function (r) { var p = personById(r.personId); return p && !p.removed && r.choreId !== L.FERIEN; });
    var sel = [];
    function label(r) { return r.choreId === L.FREI ? 'frei' : choreName(r); }
    function draw() {
      var swaps = frozen ? (data.weeks[w].swapped || []) : (data.swaps[w] || []);
      openModal(
        '<h2>Tauschen in ' + L.weekShort(w) + '</h2><p class="muted">Wähle zwei Personen, die ihre Ämtchen tauschen. Zusatz-Ämtchen werden nicht getauscht.</p>' +
        '<div class="pick">' + present.map(function (r) {
          var p = personById(r.personId);
          return '<button class="pick-btn' + (sel.indexOf(r.personId) >= 0 ? ' on' : '') + '" data-act="swap-pick" data-id="' + esc(r.personId) + '">' +
            '<span class="dot" style="--c:' + esc(p.color) + '"></span><b>' + esc(p.name) + '</b><br><small>' + esc(label(r)) + '</small></button>';
        }).join('') + '</div>' +
        (swaps.length ? '<h3>Bisherige Täusche in dieser Woche</h3>' + swaps.map(function (pr, i) {
          var a = personById(pr[0]), b = personById(pr[1]);
          return '<div class="item"><span class="grow">' + esc(a ? a.name : '?') + ' ⇄ ' + esc(b ? b.name : '?') + '</span>' +
            '<button class="btn small" data-act="swap-undo" data-i="' + i + '">Aufheben</button></div>';
        }).join('') : '') +
        '<div class="actions"><button class="btn" data-act="close">Abbrechen</button>' +
        '<button class="btn primary" data-act="swap-do"' + (sel.length === 2 ? '' : ' disabled') + '>Tauschen</button></div>',
        {
          'swap-pick': function (el) {
            var id = el.getAttribute('data-id'), i = sel.indexOf(id);
            if (i >= 0) sel.splice(i, 1); else { if (sel.length === 2) sel.shift(); sel.push(id); }
            draw();
          },
          'swap-do': function () {
            if (sel.length !== 2) return;
            if (frozen) data.weeks[w] = L.swapInRecord(data.weeks[w], sel[0], sel[1]);
            else data.swaps[w] = (data.swaps[w] || []).concat([[sel[0], sel[1]]]);
            closeModal(); changed(); toast('Getauscht');
          },
          'swap-undo': function (el) {
            var i = +el.getAttribute('data-i');
            if (frozen) {
              var pr = data.weeks[w].swapped[i];
              var rec2 = L.swapInRecord(data.weeks[w], pr[0], pr[1]);
              rec2.swapped.pop(); rec2.swapped.splice(i, 1);
              data.weeks[w] = rec2;
            } else {
              data.swaps[w].splice(i, 1);
              if (!data.swaps[w].length) delete data.swaps[w];
            }
            closeModal(); changed(); toast('Tausch aufgehoben');
          }
        });
    }
    draw();
  }

  // ------------------------------------------------------------------ PIN

  function askPin(title, hint, onDone) {
    var entered = '';
    function draw(shake) {
      var dots = '';
      for (var i = 0; i < 4; i++) dots += '<span class="pin-dot' + (i < entered.length ? ' on' : '') + '"></span>';
      var keys = [1, 2, 3, 4, 5, 6, 7, 8, 9, 'x', 0, '‹'].map(function (k) {
        if (k === 'x') return '<button class="key ghost" data-act="close">Abbr.</button>';
        if (k === '‹') return '<button class="key ghost" data-act="pin-del">⌫</button>';
        return '<button class="key" data-act="pin-key" data-k="' + k + '">' + k + '</button>';
      }).join('');
      openModal('<div class="pin"><h2>' + esc(title) + '</h2>' + (hint ? '<p class="muted small">' + esc(hint) + '</p>' : '') +
        '<div class="pin-dots' + (shake ? ' shake' : '') + '">' + dots + '</div><div class="keys">' + keys + '</div></div>', {
        'pin-key': function (el) {
          if (entered.length >= 4) return;
          entered += el.getAttribute('data-k');
          if (entered.length === 4) {
            var res = onDone(entered);
            if (res === false) { entered = ''; draw(true); } else if (res !== 'keep') closeModal();
          } else draw();
        },
        'pin-del': function () { entered = entered.slice(0, -1); draw(); }
      }, 'pin-sheet');
    }
    draw();
  }

  function openAdmin() {
    var s = data.settings;
    if (!s.pinOn || unlocked) { unlocked = true; show('admin'); return; }
    askPin('PIN eingeben', s.pinChanged ? '' : 'Standard-PIN: 1234 (in den Einstellungen änderbar)', function (v) {
      if (v !== s.pin) return false;
      unlocked = true;
      closeModal();
      show('admin');
      return true;
    });
  }

  // ------------------------------------------------------------------ Verwaltung

  var TABS = [['pruefung', 'Prüfung'], ['offen', 'Offen'], ['personen', 'Personen'], ['abwesend', 'Abwesenheiten'],
    ['aemtchen', 'Ämtchen'], ['statistik', 'Statistik'], ['einstellungen', 'Einstellungen']];

  function renderAdmin() {
    var scrollEl = document.querySelector('#view-admin .content');
    var scroll = scrollEl ? scrollEl.scrollTop : 0;
    var body = '';
    if (adminTab === 'pruefung') body = tabCheck();
    if (adminTab === 'offen') body = tabOpen();
    if (adminTab === 'personen') body = tabPeople();
    if (adminTab === 'abwesend') body = tabAbsences();
    if (adminTab === 'aemtchen') body = tabChores();
    if (adminTab === 'statistik') body = tabStats();
    if (adminTab === 'einstellungen') body = tabSettings();
    var nOpen = L.openItems(data, curWeek).length;
    $('view-admin').innerHTML =
      '<div class="bar"><button class="btn" data-act="go-main">‹ Hauptseite</button><h1>Verwaltung</h1>' +
      '<button class="btn" data-act="open-preview">Vorschau</button></div>' +
      '<div class="tabs">' + TABS.map(function (t) {
        var lamp = t[0] === 'pruefung' && checkResult ? '<span class="lamp ' + checkResult.status + '"></span>' : '';
        var badge = t[0] === 'offen' && nOpen ? ' <span class="badge">' + nOpen + '</span>' : '';
        return '<button class="tab' + (t[0] === adminTab ? ' on' : '') + '" data-act="tab" data-tab="' + t[0] + '">' + lamp + t[1] + badge + '</button>';
      }).join('') + '</div>' +
      '<div class="content">' + body + '</div>';
    var el = document.querySelector('#view-admin .content');
    if (el && scrollEl) el.scrollTop = scroll;
  }

  // ---- Prüfung

  var STATUS_TEXT = { gruen: 'Grün – geht auf', gelb: 'Gelb – geht auf, mit kleinen Verschiebungen', rot: 'Rot – geht nicht auf' };

  function tabCheck() {
    if (!checkResult) { scheduleCheck(); return '<p class="muted">Prüfung läuft …</p>'; }
    var c = checkResult;
    var h = '<div class="card status ' + c.status + '"><div class="status-head"><span class="lamp big ' + c.status + '"></span>' +
      '<b>' + STATUS_TEXT[c.status] + '</b></div>' +
      c.messages.map(function (m) { return '<p>' + esc(m) + '</p>'; }).join('') +
      c.info.map(function (m) { return '<p class="muted small">' + esc(m) + '</p>'; }).join('') +
      '<p class="muted small">Benötigte Plätze pro Woche: ' + L.fmtNum(c.need, 2) + ' · aktive Personen: ' + c.persons +
      (c.ms !== undefined ? ' · Simulation über 104 Wochen in ' + c.ms + ' ms' : '') +
      '. Zusatz-Ämtchen zählen hier nicht mit.</p></div>';

    if (c.status !== 'gruen') {
      h += '<h3>Lösungsvorschläge</h3>';
      if (suggestBusy || !suggest) h += '<p class="muted">Vorschläge werden durchgerechnet …</p>';
      else if (!suggest.length) h += '<p class="muted">Keine einfache Änderung gefunden. Möglich: eine weitere Person eintragen oder Ämtchen von Hand anpassen.</p>';
      else h += suggest.map(function (s, i) {
        return '<div class="item sugg"><div class="grow">' + s.parts.map(function (p) { return '<div>' + esc(p) + '</div>'; }).join('') +
          '<div class="small">danach: <span class="lamp ' + s.result + '"></span> ' + (s.result === 'gruen' ? 'geht auf' : 'geht auf, mit kleinen Verschiebungen') + '</div></div>' +
          '<button class="btn primary small" data-act="apply-sugg" data-i="' + i + '">Übernehmen</button></div>';
      }).join('');
    }

    var notes = L.holidayNotes(data, L.plan(data, curWeek, 13));
    if (notes.length) {
      h += '<h3>Ferien-Engpässe</h3>' + notes.map(function (n) { return '<div class="item">⚠︎ ' + esc(n.text) + '</div>'; }).join('');
    }

    if (c.fairness && c.fairness.people.length) {
      var f = c.fairness;
      h += '<h3>Verteilung in der Simulation (nächste 104 Wochen)</h3>' +
        '<p class="muted small">Punkte pro anwesender Woche: Unterschied höchstens ' + L.fmtNum(f.spread, 2) +
        ' Punkte (' + L.fmtNum(f.spreadPct, 0) + ' %).</p>' +
        '<div class="table-wrap"><table class="stats"><tr><th>Ämtchen</th><th>pro Person</th></tr>' +
        f.perChore.map(function (x) { return '<tr><td>' + esc(x.name) + '</td><td>' + (x.min === x.max ? x.min : x.min + '–' + x.max) + '-mal</td></tr>'; }).join('') +
        '</table></div>';
    }
    return h;
  }

  function applySuggestion(i) {
    var s = suggest && suggest[i];
    if (!s) return;
    confirmBox('Vorschlag übernehmen?', s.parts.join('\n'), 'Übernehmen', function () {
      var next = L.applyChanges(data, s.changes);
      data.chores = next.chores;
      changed();
      toast('Übernommen');
    });
  }

  // ---- Offene Ämtchen

  function tabOpen() {
    var open = L.openItems(data, curWeek);
    var h = '<p class="muted">Ämtchen aus vergangenen Wochen, die noch nicht abgehakt sind. „Erlassen“ z.B. wenn jemand krank war. ' +
      'Punkte und Verteilung ändern sich dadurch nicht.</p>';
    h += open.length ? open.map(function (o) {
      var p = personById(o.personId);
      return '<div class="item"><span class="dot" style="--c:' + esc(p ? p.color : '#999') + '"></span><span class="grow"><b>' +
        esc(p ? p.name : '?') + '</b> · ' + esc(o.name) + '<br><small class="muted">' + L.weekLabel(o.w) +
        (o.reps > 1 ? ' · ' + o.done + ' von ' + o.reps + ' erledigt' : '') + '</small></span>' +
        '<button class="btn small" data-act="open-done" data-w="' + o.w + '" data-kind="' + o.kind + '" data-i="' + o.idx + '">Erledigt</button>' +
        '<button class="btn small" data-act="open-waive" data-w="' + o.w + '" data-kind="' + o.kind + '" data-i="' + o.idx + '">Erlassen</button></div>';
    }).join('') : '<p class="ok-text">Alles erledigt – nichts offen. 🎉</p>';

    var waived = [];
    for (var w = curWeek - 1; w >= curWeek - 12; w--) {
      var rec = data.weeks[w];
      if (!rec) continue;
      [['row', rec.rows || []], ['extra', rec.extras || []]].forEach(function (pair) {
        pair[1].forEach(function (item, idx) {
          if (item.waived) waived.push({ w: w, kind: pair[0], idx: idx, item: item });
        });
      });
    }
    if (waived.length) {
      h += '<h3>Erlassen (letzte 12 Wochen)</h3>' + waived.map(function (x) {
        var p = personById(x.item.personId);
        return '<div class="item dim"><span class="grow">' + esc(p ? p.name : '?') + ' · ' + esc(choreName(x.item)) +
          ' <small class="muted">(' + L.weekShort(x.w) + ')</small></span>' +
          '<button class="btn small" data-act="open-unwaive" data-w="' + x.w + '" data-kind="' + x.kind + '" data-i="' + x.idx + '">Erlass aufheben</button></div>';
      }).join('');
    }
    return h;
  }

  function openAction(el, what) {
    var w = +el.getAttribute('data-w'), kind = el.getAttribute('data-kind'), i = +el.getAttribute('data-i');
    if (!data.weeks[w]) return;
    if (what === 'done') data.weeks[w] = L.completeItem(data.weeks[w], kind, i, Date.now());
    if (what === 'waive') data.weeks[w] = L.setWaived(data.weeks[w], kind, i, true, Date.now());
    if (what === 'unwaive') data.weeks[w] = L.setWaived(data.weeks[w], kind, i, false);
    changedLight();
    toast(what === 'waive' ? 'Erlassen' : what === 'done' ? 'Als erledigt markiert' : 'Erlass aufgehoben');
  }

  // ---- Personen

  function tabPeople() {
    var list = peopleSorted(true);
    return '<div class="list">' + list.map(function (p, i) {
      return '<div class="item"><span class="dot" style="--c:' + esc(p.color) + '"></span>' +
        '<span class="grow"><b>' + esc(p.name) + '</b>' + (p.active === false ? ' <span class="muted">(deaktiviert)</span>' : '') + '</span>' +
        '<button class="btn small ghost" data-act="person-up" data-id="' + esc(p.id) + '"' + (i === 0 ? ' disabled' : '') + '>▲</button>' +
        '<button class="btn small ghost" data-act="person-down" data-id="' + esc(p.id) + '"' + (i === list.length - 1 ? ' disabled' : '') + '>▼</button>' +
        '<button class="btn small" data-act="person-edit" data-id="' + esc(p.id) + '">Bearbeiten</button></div>';
    }).join('') + '</div>' +
      '<button class="btn primary" data-act="person-new">+ Person hinzufügen</button>' +
      '<p class="muted small">Neue Personen kommen ab nächster Woche in den Plan. Deaktivierte Personen bekommen keine Ämtchen, ihre Statistik bleibt erhalten.</p>';
  }

  function movePerson(id, dir) {
    var list = peopleSorted(true);
    list.forEach(function (p, i) { p.order = i + 1; });
    var i = -1;
    list.forEach(function (p, k) { if (p.id === id) i = k; });
    var j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    var h = list[i].order; list[i].order = list[j].order; list[j].order = h;
    changed();
  }

  function editPerson(id) {
    var isNew = !id;
    var used = {};
    data.people.forEach(function (p) { if (!p.removed) used[p.color] = true; });
    var free = S.COLORS.filter(function (c) { return !used[c]; });
    var p = isNew ? { name: '', color: free[0] || S.COLORS[0], active: true } : personById(id);
    var color = p.color;
    function draw() {
      var name = modalState && $('f-name') ? $('f-name').value : p.name;
      var active = modalState && $('f-active') ? $('f-active').checked : p.active !== false;
      openModal('<h2>' + (isNew ? 'Neue Person' : 'Person bearbeiten') + '</h2>' +
        '<label class="field">Name<input id="f-name" type="text" maxlength="30" value="' + esc(name) + '" autocomplete="off"></label>' +
        '<div class="field">Farbe<div class="swatches">' + S.COLORS.map(function (c) {
          return '<button class="swatch' + (c === color ? ' on' : '') + '" style="background:' + c + '" data-act="pick-color" data-c="' + c + '"></button>';
        }).join('') + '</div></div>' +
        (isNew ? '' : switchHtml('f-active', active, 'Aktiv (bekommt Ämtchen)')) +
        '<div class="actions">' + (isNew ? '' : '<button class="btn danger" data-act="person-remove">Entfernen</button>') +
        '<span class="grow"></span><button class="btn" data-act="close">Abbrechen</button>' +
        '<button class="btn primary" data-act="person-save">Speichern</button></div>', {
        'pick-color': function (el) { color = el.getAttribute('data-c'); draw(); },
        'person-save': function () {
          var nm = $('f-name').value.trim();
          if (!nm) { $('f-name').focus(); return; }
          if (isNew) {
            var maxOrder = 0;
            data.people.forEach(function (x) { maxOrder = Math.max(maxOrder, x.order || 0); });
            data.people.push({ id: S.newId('p'), name: nm, color: color, order: maxOrder + 1, active: true });
          } else {
            p.name = nm; p.color = color; p.active = $('f-active').checked;
          }
          closeModal(); changed();
        },
        'person-remove': function () {
          confirmBox('Person entfernen?', p.name + ' wird aus dem Plan entfernt. Vergangene Wochen und die Statistik bleiben erhalten.', 'Entfernen', function () {
            p.removed = true; p.active = false;
            changed();
          }, true);
        }
      });
    }
    draw();
  }

  // ---- Abwesenheiten

  function absenceWeeks(a) {
    var ctx = L.prepare({ people: [{ id: a.personId }], chores: [], absences: [a] });
    var f = L.weekOfISO(a.from), t = L.weekOfISO(a.to);
    var out = [];
    for (var w = Math.min(f, t); w <= Math.max(f, t); w++) if (L.absentInWeek(ctx, a.personId, w)) out.push(w);
    return out;
  }

  function fmtDate(iso) {
    var p = iso.split('-');
    return (+p[2]) + '.' + (+p[1]) + '.' + p[0];
  }

  function tabAbsences() {
    var today = L.isoFromDay(L.dayFromDate(new Date()));
    var list = data.absences.slice().sort(function (a, b) { return a.from < b.from ? -1 : 1; });
    var upcoming = list.filter(function (a) { return a.to >= today; });
    var past = list.filter(function (a) { return a.to < today; });
    function item(a) {
      var p = personById(a.personId);
      var ws = absenceWeeks(a);
      var wtxt = ws.length ? 'Ferien in ' + L.weekShort(ws[0]) + (ws.length > 1 ? '–' + L.isoWeek(ws[ws.length - 1]).week : '')
        : 'zu kurz für eine Ferienwoche (mind. 4 Tage einer Woche)';
      return '<div class="item"><span class="dot" style="--c:' + esc(p ? p.color : '#999') + '"></span><span class="grow"><b>' +
        esc(p ? p.name : '?') + '</b> · ' + fmtDate(a.from) + ' – ' + fmtDate(a.to) + '<br><small class="muted">' + wtxt + '</small></span>' +
        '<button class="btn small danger" data-act="abs-del" data-id="' + esc(a.id) + '">Löschen</button></div>';
    }
    var people = peopleSorted();
    var nextMon = L.isoFromDay(L.mondayOfWeek(curWeek + 1));
    var nextSun = L.isoFromDay(L.mondayOfWeek(curWeek + 1) + 6);
    return '<div class="card form-inline"><h3>Abwesenheit eintragen</h3>' +
      '<label class="field">Person<select id="a-person">' + people.map(function (p) {
        return '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>';
      }).join('') + '</select></label>' +
      '<div class="row2"><label class="field">von<input id="a-from" type="date" value="' + nextMon + '"></label>' +
      '<label class="field">bis<input id="a-to" type="date" value="' + nextSun + '"></label></div>' +
      '<button class="btn primary" data-act="abs-add">Hinzufügen</button>' +
      '<p class="muted small">Eine Woche zählt als Ferienwoche, wenn mindestens 4 ihrer 7 Tage abgedeckt sind. ' +
      'Die laufende Woche bleibt fix – für sie bei Bedarf in der Vorschau tauschen.</p></div>' +
      '<h3>Aktuell und geplant</h3>' + (upcoming.length ? upcoming.map(item).join('') : '<p class="muted">Keine.</p>') +
      (past.length ? '<h3>Vergangen</h3>' + past.slice(-10).reverse().map(item).join('') : '');
  }

  function addAbsence() {
    var pid = $('a-person').value, from = $('a-from').value, to = $('a-to').value;
    if (!pid || !from || !to) { toast('Bitte Person und beide Daten angeben'); return; }
    if (to < from) { var h = from; from = to; to = h; }
    data.absences.push({ id: S.newId('a'), personId: pid, from: from, to: to });
    changed();
    toast('Abwesenheit eingetragen');
  }

  function delAbsence(id) {
    var a = null;
    data.absences.forEach(function (x) { if (x.id === id) a = x; });
    if (!a) return;
    var p = personById(a.personId);
    confirmBox('Abwesenheit löschen?', (p ? p.name : '') + ': ' + fmtDate(a.from) + ' – ' + fmtDate(a.to), 'Löschen', function () {
      data.absences = data.absences.filter(function (x) { return x.id !== id; });
      changed();
    }, true);
  }

  // ---- Ämtchen

  function intervalText(n) { return n === 1 ? 'jede Woche' : 'alle ' + n + ' Wochen'; }
  var EFFORT = { 1: 'leicht', 2: 'mittel', 3: 'viel' };

  function choreItem(c) {
    var status = c.paused ? ' <span class="pill">pausiert</span>' : (c.startWeek > curWeek ? ' <span class="pill">ab ' + L.weekShort(c.startWeek) + '</span>' : '');
    var detail = c.kind === 'zusatz'
      ? intervalText(c.interval) + ' · ' + c.reps + '× pro Woche · nur für ' +
        (c.members.map(function (id) { var p = personById(id); return p && !p.removed ? p.name : null; }).filter(Boolean).join(', ') || 'niemanden')
      : intervalText(c.interval) + ' · ' + c.reps + '× pro Woche · Aufwand ' + c.effort + ' (' + EFFORT[c.effort] + ')';
    return '<div class="item' + (c.paused ? ' dim' : '') + '"><span class="grow"><b>' + esc(c.name) + '</b>' + status + '<br><small class="muted">' +
      esc(detail) + (c.desc ? ' · ' + esc(c.desc) : '') + '</small></span>' +
      '<button class="btn small" data-act="chore-edit" data-id="' + esc(c.id) + '">Bearbeiten</button></div>';
  }

  function tabChores() {
    var list = data.chores.filter(function (c) { return !c.archived; });
    var normal = list.filter(function (c) { return c.kind !== 'zusatz'; });
    var extra = list.filter(function (c) { return c.kind === 'zusatz'; });
    var need = L.neededSlots(data);
    return '<p class="muted">Benötigte Plätze pro Woche: <b>' + L.fmtNum(need, 2) + '</b> von <b>' + peopleSorted().length + '</b> (aktive Personen)</p>' +
      '<div class="list">' + normal.map(choreItem).join('') + '</div>' +
      '<h3>Zusatz-Ämtchen</h3>' +
      (extra.length ? '<div class="list">' + extra.map(choreItem).join('') + '</div>'
        : '<p class="muted small">Noch keine. Zusatz-Ämtchen rotieren nur unter ausgewählten Personen (z.B. ein eigenes Bad) und sind vom normalen Plan unabhängig.</p>') +
      '<button class="btn primary" data-act="chore-new">+ Ämtchen hinzufügen</button>' +
      '<p class="muted small">Änderungen wirken ab nächster Woche. Die laufende Woche bleibt, wie sie ist.</p>';
  }

  function editChore(id) {
    var isNew = !id;
    var c = isNew ? { kind: 'normal', members: [], name: '', desc: '', interval: 1, reps: 1, effort: 2, startWeek: curWeek + 1, paused: false } : choreById(id);
    var effort = c.effort, kind = c.kind || 'normal', members = (c.members || []).slice();
    var opts = [];
    if (!isNew && c.startWeek <= curWeek) opts.push([c.startWeek, 'bereits aktiv']);
    for (var w = curWeek + 1; w <= curWeek + 26; w++) opts.push([w, L.weekLabel(w)]);
    function val(id2, def) { return modalState && $(id2) ? $(id2).value : def; }
    function draw() {
      var paused = modalState && $('f-paused') ? $('f-paused').checked : c.paused;
      var typeSel = isNew
        ? '<div class="field">Art<div class="seg">' +
          '<button class="' + (kind === 'normal' ? 'on' : '') + '" data-act="pick-kind" data-k="normal">Normales Ämtchen</button>' +
          '<button class="' + (kind === 'zusatz' ? 'on' : '') + '" data-act="pick-kind" data-k="zusatz">Zusatz-Ämtchen</button></div></div>'
        : '<p class="muted small">' + (kind === 'zusatz' ? 'Zusatz-Ämtchen' : 'Normales Ämtchen') + '</p>';
      var mid = kind === 'zusatz'
        ? '<div class="field">Beteiligte Personen<div class="members">' + peopleSorted().map(function (p) {
          return '<button class="member' + (members.indexOf(p.id) >= 0 ? ' on' : '') + '" data-act="pick-member" data-id="' + esc(p.id) + '">' +
            '<span class="dot" style="--c:' + esc(p.color) + '"></span>' + esc(p.name) + '</button>';
        }).join('') + '</div><span class="small">Rotiert nur unter diesen Personen, unabhängig vom normalen Plan, ohne Punkte.</span></div>'
        : '<div class="field">Aufwand<div class="seg">' + [1, 2, 3].map(function (e) {
          return '<button class="' + (e === effort ? 'on' : '') + '" data-act="pick-effort" data-e="' + e + '">' + e + ' · ' + EFFORT[e] + '</button>';
        }).join('') + '</div></div>';
      openModal('<h2>' + (isNew ? 'Neues Ämtchen' : 'Ämtchen bearbeiten') + '</h2>' + typeSel +
        '<label class="field">Name<input id="f-name" type="text" maxlength="40" value="' + esc(val('f-name', c.name)) + '" autocomplete="off"></label>' +
        '<label class="field">Kurze Beschreibung (optional)<input id="f-desc" type="text" maxlength="60" value="' + esc(val('f-desc', c.desc)) + '" autocomplete="off"></label>' +
        '<div class="row2"><label class="field">Intervall: alle … Wochen<input id="f-int" type="number" inputmode="numeric" min="1" max="52" value="' + esc(val('f-int', c.interval)) + '"></label>' +
        '<label class="field">Durchgänge pro Woche<input id="f-reps" type="number" inputmode="numeric" min="1" max="14" value="' + esc(val('f-reps', c.reps)) + '"></label></div>' +
        mid +
        '<label class="field">Gültig ab<select id="f-start">' + opts.map(function (o) {
          return '<option value="' + o[0] + '"' + (String(o[0]) === String(val('f-start', c.startWeek)) ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
        }).join('') + '</select></label>' +
        (isNew ? '' : switchHtml('f-paused', paused, 'Pausiert')) +
        '<div class="actions">' + (isNew ? '' : '<button class="btn danger" data-act="chore-del">Löschen</button>') +
        '<span class="grow"></span><button class="btn" data-act="close">Abbrechen</button>' +
        '<button class="btn primary" data-act="chore-save">Speichern</button></div>', {
        'pick-effort': function (el) { effort = +el.getAttribute('data-e'); draw(); },
        'pick-kind': function (el) { kind = el.getAttribute('data-k'); draw(); },
        'pick-member': function (el) {
          var pid = el.getAttribute('data-id'), i = members.indexOf(pid);
          if (i >= 0) members.splice(i, 1); else members.push(pid);
          draw();
        },
        'chore-save': function () {
          var nm = $('f-name').value.trim();
          if (!nm) { $('f-name').focus(); return; }
          if (kind === 'zusatz' && !members.length) { toast('Bitte mindestens eine Person auswählen'); return; }
          var obj = isNew ? { id: S.newId('c'), archived: false } : c;
          obj.kind = kind;
          obj.members = kind === 'zusatz' ? members.slice() : [];
          obj.name = nm;
          obj.desc = $('f-desc').value.trim();
          obj.interval = Math.max(1, Math.min(52, parseInt($('f-int').value, 10) || 1));
          obj.reps = Math.max(1, Math.min(14, parseInt($('f-reps').value, 10) || 1));
          obj.effort = kind === 'zusatz' ? (obj.effort || 1) : effort;
          obj.startWeek = parseInt($('f-start').value, 10);
          obj.paused = isNew ? false : $('f-paused').checked;
          if (isNew) data.chores.push(obj);
          closeModal(); changed();
        },
        'chore-del': function () {
          confirmBox('Ämtchen löschen?', q(c.name) + ' wird ab nächster Woche nicht mehr eingeplant. Vergangene Wochen und die Statistik bleiben erhalten.', 'Löschen', function () {
            c.archived = true;
            changed();
          }, true);
        }
      });
    }
    draw();
  }

  // ---- Statistik

  function tabStats() {
    var year = L.isoWeek(curWeek).year;
    var st = L.stats(data, year, curWeek);
    var key = statsAll ? 'all' : 'year';
    var ids = Object.keys(st.choreNames);
    var xids = Object.keys(st.extraNames);
    var people = st.people.filter(function (p) { return p[key].weeks || p[key].ferien || (!p.removed && p.active); });
    var h = '<div class="seg inline"><button class="' + (statsAll ? '' : 'on') + '" data-act="stats-year">Dieses Jahr (' + year + ')</button>' +
      '<button class="' + (statsAll ? 'on' : '') + '" data-act="stats-all">Gesamt</button></div>';
    if (!people.length) return h + '<p class="muted">Noch keine Daten.</p>';
    function nameCell(p) {
      return '<td><span class="dot" style="--c:' + esc(p.color || '#999') + '"></span>' + esc(p.name) + (p.removed ? ' <small class="muted">(entfernt)</small>' : '') + '</td>';
    }
    function stCells(s) { return '<td>' + s.erledigt + '</td><td>' + s.nachgeholt + '</td><td>' + s.erlassen + '</td><td class="' + (s.offen ? 'bad' : '') + '">' + s.offen + '</td>'; }
    h += '<h3>Normale Ämtchen</h3><div class="table-wrap"><table class="stats"><tr><th>Person</th><th>Punkte</th><th>Wochen</th><th>Punkte / Woche</th><th>frei</th><th>Ferien</th>' +
      '<th>erledigt</th><th>nachgeholt</th><th>erlassen</th><th>offen</th>' +
      ids.map(function (id) { return '<th>' + esc(st.choreNames[id]) + '</th>'; }).join('') + '</tr>' +
      people.map(function (p) {
        var b = p[key];
        return '<tr>' + nameCell(p) +
          '<td>' + b.points + '</td><td>' + b.weeks + '</td><td>' + (b.weeks ? L.fmtNum(b.points / b.weeks, 2) : '–') + '</td>' +
          '<td>' + b.frei + '</td><td>' + b.ferien + '</td>' + stCells(b.st) +
          ids.map(function (id) { return '<td>' + (b.chores[id] || 0) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</table></div>';
    if (xids.length) {
      var xp = people.filter(function (p) { return Object.keys(p[key].x.chores).length; });
      h += '<h3>Zusatz-Ämtchen</h3><div class="table-wrap"><table class="stats"><tr><th>Person</th>' +
        xids.map(function (id) { return '<th>' + esc(st.extraNames[id]) + '</th>'; }).join('') +
        '<th>erledigt</th><th>nachgeholt</th><th>erlassen</th><th>offen</th></tr>' +
        xp.map(function (p) {
          var b = p[key].x;
          return '<tr>' + nameCell(p) + xids.map(function (id) { return '<td>' + (b.chores[id] || 0) + '</td>'; }).join('') + stCells(b.st) + '</tr>';
        }).join('') + '</table></div>';
    }
    h += '<p class="muted small">Gezählt wird, was zugeteilt war (inkl. laufender Woche). Punkte = Aufwand des Ämtchens; Zusatz-Ämtchen geben keine Punkte. ' +
      '„Wochen“ = anwesende Wochen; Ferien erzeugen keine Schulden. Wochen vor dem Update auf Version 2 (ohne Abhaken) zählen bei erledigt/offen nicht mit.</p>';
    return h;
  }

  // ---- Einstellungen

  function switchHtml(id, on, label, act) {
    return '<label class="switch-row"><span class="grow">' + esc(label) + '</span><span class="switch"><input type="checkbox" id="' + id + '"' +
      (on ? ' checked' : '') + (act ? ' data-change="' + act + '"' : '') + '><span class="slider"></span></span></label>';
  }
  function hourOptions(sel) {
    var o = '';
    for (var h = 0; h < 24; h++) o += '<option value="' + h + '"' + (h === +sel ? ' selected' : '') + '>' + pad(h) + ':00</option>';
    return o;
  }
  function kv(k, v, cls) { return '<div class="kv"><span class="muted">' + esc(k) + '</span><span class="' + (cls || '') + '">' + v + '</span></div>'; }

  function tabSettings() {
    var s = data.settings;
    var lb = s.lastBackup ? new Date(s.lastBackup) : null;
    var v = S.validate(data);
    var src = { main: 'Hauptkopie', prev: 'Zweitkopie (Hauptkopie war beschädigt)', idb: 'Zweitspeicher (IndexedDB)' }[loadInfo.source] || 'neu angelegt';
    var t = syncTarget(), token = S.getToken(), st = S.getSync();
    var days = [1, 2, 3, 4, 5, 6, 0];

    return '<div class="card"><h3>Speicher</h3>' +
      kv('Zuletzt gespeichert', esc(fmtStamp(S.lastSaved()))) +
      kv('Letztes Backup', lb ? esc(fmtStamp(lb)) : 'noch keines', lb ? '' : 'bad') +
      kv('Geladen aus', esc(src)) +
      kv('Dauerhafter Speicher', esc(persistState)) +
      kv('Datenprüfung', v.fatal.length || v.warn.length ? esc(v.fatal.concat(v.warn).join('; ')) : 'in Ordnung ✓', v.warn.length ? 'warn-text' : '') +
      '<p class="muted small">Die Daten werden dreifach auf dem iPad gespeichert (Hauptkopie, Zweitkopie, IndexedDB) und beim Start geprüft.</p></div>' +

      '<div class="card"><h3>Backup</h3>' +
      '<button class="btn primary" data-act="backup-export">Backup exportieren</button> ' +
      '<button class="btn" data-act="backup-import">Backup importieren</button> ' +
      (t.ok ? '<button class="btn" data-act="gh-restore">Von GitHub wiederherstellen</button>' : '') +
      '<p class="muted small">Safari kann Webdaten löschen. Das Backup enthält Personen, Ämtchen, Abwesenheiten, Historie inkl. Häkchen und Einstellungen.</p></div>' +

      '<div class="card"><h3>Handy-Ansicht über GitHub</h3>' +
      '<p class="muted small">Das iPad lädt die Daten nach jeder Änderung (gesammelt nach 1 Minute) und einmal täglich auf GitHub hoch (Branch „daten“). Die Handys lesen sie von dort.</p>' +
      '<div class="row2"><label class="field">GitHub-Name<input id="gh-owner" type="text" autocapitalize="off" autocomplete="off" spellcheck="false" value="' + esc(t.owner) + '"></label>' +
      '<label class="field">Repository<input id="gh-repo" type="text" autocapitalize="off" autocomplete="off" spellcheck="false" value="' + esc(t.repo) + '"></label></div>' +
      (token
        ? '<div class="kv"><span class="muted">Token</span><span>gespeichert ✓ <button class="btn small danger" data-act="gh-token-del">Entfernen</button></span></div>'
        : '<label class="field">Token (beginnt mit github_pat_)<input id="gh-token" type="password" autocapitalize="off" autocomplete="off" spellcheck="false"></label>') +
      '<button class="btn primary" data-act="gh-save">' + (token ? 'Speichern und jetzt hochladen' : 'Token speichern und hochladen') + '</button>' +
      kv('Letzter Abgleich', st.lastOk ? esc(fmtStamp(st.lastOk)) + ' ✓' : 'noch nie') +
      (st.lastError ? '<p class="bad small">Letzter Fehler: ' + esc(st.lastError) + ' (' + esc(fmtStamp(st.lastTry)) + ')</p>' : '') +
      (t.ok ? '<p class="small">Link für die Handys: <b>' + esc(appUrl()) + '</b><br><span class="muted">Auf dem Handy öffnen und „Nur ansehen“ wählen.</span></p>' : '') +
      '</div>' +

      '<div class="card"><h3>Erinnerung</h3>' +
      '<div class="row2"><label class="field">ab Wochentag<select data-change="remind-day">' + days.map(function (d) {
        return '<option value="' + d + '"' + (d === +s.remindDay ? ' selected' : '') + '>' + WD_LONG[d] + '</option>';
      }).join('') + '</select></label>' +
      '<label class="field">ab Uhrzeit<select data-change="remind-hour">' + hourOptions(s.remindHour) + '</select></label></div>' +
      '<p class="muted small">Ab diesem Zeitpunkt erscheint bei allen, die ihr Ämtchen noch nicht abgehakt haben, ein freundlicher Hinweis.</p></div>' +

      '<div class="card"><h3>Nachtmodus</h3>' +
      switchHtml('s-night', s.nightOn, 'Nachts Bildschirm abdunkeln', 'night-on') +
      '<div class="row2"><label class="field">von<select data-change="night-from">' + hourOptions(s.nightFrom) + '</select></label>' +
      '<label class="field">bis<select data-change="night-to">' + hourOptions(s.nightTo) + '</select></label></div>' +
      '<p class="muted small">Der Bildschirm wird fast schwarz. Antippen zeigt den Plan für 1 Minute.</p></div>' +

      '<div class="card"><h3>PIN für die Verwaltung</h3>' +
      switchHtml('s-pin', s.pinOn, 'PIN verlangen', 'pin-on') +
      '<button class="btn" data-act="pin-change">PIN ändern</button>' +
      (s.pinChanged ? '' : ' <span class="muted small">Aktuell: Standard-PIN 1234</span>') + '</div>' +

      '<div class="card"><h3>Planung</h3>' +
      switchHtml('s-pull', s.pullForward !== false, 'Ämtchen notfalls 1 Woche vorziehen', 'pull') +
      '<p class="muted small">Nur wenn ein Ämtchen vorher schon einmal verschoben wurde und es nächste Woche sonst wieder nicht drankäme. ' +
      'So bleibt der Rhythmus im Mittel erhalten.</p></div>' +

      '<div class="card"><h3>App</h3>' +
      '<button class="btn" data-act="reload">App neu laden</button> ' +
      '<button class="btn" data-act="selftest">Selbsttest</button> ' +
      '<button class="btn" data-act="role-view">Gerät als Nur-Lese-Ansicht nutzen</button> ' +
      '<button class="btn danger" data-act="reset">Alles zurücksetzen</button>' +
      '<p class="muted small">Version ' + APP_VERSION + ' · Dieses Gerät: Wand-iPad</p></div>';
  }

  function onChange(e) {
    var el = e.target, act = el.getAttribute && el.getAttribute('data-change');
    if (!act || !data) return;
    var s = data.settings;
    if (act === 'night-on') s.nightOn = el.checked;
    if (act === 'night-from') s.nightFrom = +el.value;
    if (act === 'night-to') s.nightTo = +el.value;
    if (act === 'remind-day') s.remindDay = +el.value;
    if (act === 'remind-hour') s.remindHour = +el.value;
    if (act === 'pull') { s.pullForward = el.checked; changed(); return; }
    if (act === 'pin-on') {
      if (el.checked) { s.pinOn = true; }
      else {
        el.checked = true;
        confirmBox('PIN ausschalten?', 'Dann kann jede Person die Verwaltung öffnen.', 'Ausschalten', function () { s.pinOn = false; persist(); render(); });
        return;
      }
    }
    persist();
    render();
  }

  function changePin() {
    askPin('Neue PIN', '4 Ziffern', function (first) {
      setTimeout(function () {
        askPin('Neue PIN wiederholen', '', function (second) {
          if (second !== first) { toast('Die PINs stimmen nicht überein'); return true; }
          data.settings.pin = first; data.settings.pinOn = true; data.settings.pinChanged = true;
          persist(); render(); toast('PIN geändert');
          return true;
        });
      }, 0);
      return 'keep';
    });
  }

  function saveGithub() {
    var gh = data.settings.github;
    gh.owner = $('gh-owner').value.trim();
    gh.repo = $('gh-repo').value.trim();
    var tok = $('gh-token') ? $('gh-token').value.trim() : '';
    if (tok) S.setToken(tok);
    persist();
    renderAdmin();
    if (S.getToken()) { toast('Wird hochgeladen …'); doSync(true); }
    else toast('Gespeichert');
  }

  // ---- Backup

  function markBackup() {
    data.settings.lastBackup = new Date().toISOString();
    persist();
    render();
    toast('Backup gespeichert');
  }

  function exportBackup() {
    var txt = S.serialize(data), name = S.backupFileName();
    var file = null, canShareFile = false;
    try {
      file = new File([txt], name, { type: 'application/json' });
      canShareFile = !!(navigator.canShare && navigator.share && navigator.canShare({ files: [file] }));
    } catch (e) { canShareFile = false; }
    openModal('<h2>Backup exportieren</h2>' +
      '<p>Wähle, wie du das Backup sichern möchtest. Am besten in die Dateien-App (iCloud Drive) oder per Mail an dich selbst.</p>' +
      '<div class="actions left">' +
      (canShareFile ? '<button class="btn primary" data-act="bk-share">Teilen / In Dateien sichern</button>' : '') +
      '<button class="btn" data-act="bk-download">Als Datei herunterladen</button>' +
      '<button class="btn" data-act="bk-copy">Als Text kopieren</button></div>' +
      '<label class="field">Backup als Text<textarea id="bk-text" readonly rows="5">' + esc(txt) + '</textarea></label>' +
      '<div class="actions"><button class="btn" data-act="close">Schliessen</button></div>', {
      'bk-share': function () {
        navigator.share({ files: [file], title: name }).then(function () { closeModal(); markBackup(); })
          .catch(function (err) { if (!err || err.name !== 'AbortError') toast('Teilen hat nicht geklappt'); });
      },
      'bk-download': function () {
        try {
          var url = URL.createObjectURL(new Blob([txt], { type: 'application/json' }));
          var a = document.createElement('a');
          a.href = url; a.download = name;
          document.body.appendChild(a); a.click();
          setTimeout(function () { URL.revokeObjectURL(url); document.body.removeChild(a); }, 2000);
          closeModal();
          confirmBox('Hat das Speichern geklappt?', 'Wenn die Datei gesichert ist, wird das Backup-Datum aktualisiert.', 'Ja, gesichert', markBackup);
        } catch (e) { toast('Herunterladen nicht möglich – bitte „Als Text kopieren“ nutzen'); }
      },
      'bk-copy': function () {
        copyText(txt, function (ok) {
          if (ok) { closeModal(); markBackup(); toast('Kopiert – z.B. in eine Notiz einfügen'); }
          else { var ta = $('bk-text'); ta.removeAttribute('readonly'); ta.focus(); ta.select(); toast('Text markiert – bitte „Kopieren“ wählen'); }
        });
      }
    });
  }

  function copyText(txt, cb) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function () { cb(true); }, function () { cb(fallback()); });
    } else cb(fallback());
    function fallback() {
      try {
        var ta = $('bk-text');
        ta.removeAttribute('readonly');
        ta.focus(); ta.setSelectionRange(0, txt.length);
        var ok = document.execCommand('copy');
        ta.setAttribute('readonly', '');
        return ok;
      } catch (e) { return false; }
    }
  }

  function importBackup() {
    openModal('<h2>Backup importieren</h2>' +
      '<p>Achtung: Alle aktuellen Daten auf diesem iPad werden durch das Backup ersetzt.</p>' +
      '<label class="field">Backup-Datei<input id="im-file" type="file" accept=".json,application/json,text/plain"></label>' +
      '<label class="field">… oder Backup-Text einfügen<textarea id="im-text" rows="5" placeholder="{ &quot;app&quot;: &quot;aemtchenplan&quot;, … }"></textarea></label>' +
      '<p id="im-err" class="bad small"></p>' +
      '<div class="actions"><button class="btn" data-act="close">Abbrechen</button>' +
      '<button class="btn primary" data-act="im-do">Importieren</button></div>', {
      'im-do': function () {
        var f = $('im-file').files && $('im-file').files[0];
        if (f) {
          var rd = new FileReader();
          rd.onload = function () { doImport(String(rd.result)); };
          rd.onerror = function () { $('im-err').textContent = 'Die Datei konnte nicht gelesen werden.'; };
          rd.readAsText(f);
        } else if ($('im-text').value.trim()) doImport($('im-text').value);
        else $('im-err').textContent = 'Bitte eine Datei wählen oder Text einfügen.';
      }
    });
  }

  function doImport(txt) {
    var parsed;
    try { parsed = S.parseBackup(txt, curWeek); } catch (e) { $('im-err').textContent = e.message; return; }
    adoptData(parsed, 'Backup einspielen?');
  }

  /** Fragt nach und ersetzt dann alle Daten (Backup, GitHub). */
  function adoptData(parsed, title, stand) {
    var weeks = Object.keys(parsed.weeks).length;
    var keepPin = data && data.settings && data.settings.pin ? data.settings : null;
    confirmBox(title, (stand ? 'Stand: ' + stand + '\n' : '') + parsed.people.length + ' Personen, ' + parsed.chores.length + ' Ämtchen, ' + weeks +
      ' Wochen Historie.' + (data ? ' Die aktuellen Daten werden ersetzt.' : ''), 'Übernehmen', function () {
      if (keepPin && parsed.settings.pinChanged !== true) {
        parsed.settings.pin = keepPin.pin; parsed.settings.pinChanged = keepPin.pinChanged; parsed.settings.pinOn = keepPin.pinOn;
      }
      data = parsed;
      loadInfo = { source: 'main', mainBroken: false, warn: [] };
      if (role !== 'wand' || view === 'welcome') { role = 'wand'; S.setRole('wand'); startWall(); }
      else { catchUp(); changed(); }
      toast('Daten übernommen');
    }, !!data);
  }

  function restoreFromGithub(t) {
    toast('Lade Daten von GitHub …');
    Y.fetchPublic(t).then(function (payload) {
      if (!payload) { toast('Auf GitHub sind noch keine Daten'); return; }
      var parsed;
      try { parsed = S.parseBackup(JSON.stringify(payload), curWeek); } catch (e) { toast(e.message); return; }
      adoptData(parsed, 'Von GitHub wiederherstellen?', fmtStamp(payload.exported));
    }, function (e) { toast(e.message || 'Laden fehlgeschlagen'); });
  }

  // ------------------------------------------------------------------ Willkommen / Daten fehlen

  function renderWelcome() {
    var auto = Y.target({});
    var h = '<div class="welcome"><h1>Ämtchenplan</h1>';
    if (welcome.lost) {
      h += '<div class="card status rot"><div class="status-head"><span class="lamp big rot"></span><b>Achtung: Auf diesem Gerät wurden keine Daten gefunden</b></div>' +
        '<p>Eigentlich sollte hier euer Ämtchenplan gespeichert sein. Möglicherweise hat Safari die Webdaten gelöscht. ' +
        'Bitte aus einem Backup wiederherstellen – erst danach weitermachen.</p></div>';
      welcome.step = 'wall';
    }
    if (welcome.step === 'role') {
      var narrow = window.innerWidth < 700;
      var wall = '<button class="choice" data-act="w-role-wall"><b>Wand-iPad</b><span>Hier wird der Plan angezeigt, abgehakt und verwaltet.</span></button>';
      var viewer = '<button class="choice" data-act="w-role-view"><b>Nur ansehen</b><span>Für Handys: Plan, eigene Ämtchen und offene Ämtchen lesen.</span></button>';
      h += '<p>Wie wird dieses Gerät genutzt?</p>' + (narrow ? viewer + wall : wall + viewer);
    } else {
      h += '<p>' + (welcome.lost ? 'Wiederherstellen:' : 'Wie möchtest du beginnen?') + '</p>' +
        '<div class="card"><h3>Von GitHub wiederherstellen</h3>' +
        (auto.ok ? '<p class="muted small">Holt den zuletzt hochgeladenen Stand von ' + esc(auto.owner + '/' + auto.repo) + '.</p>'
          : '<div class="row2"><label class="field">GitHub-Name<input id="w-owner" type="text" autocapitalize="off"></label>' +
            '<label class="field">Repository<input id="w-repo" type="text" autocapitalize="off" value="aemtchenplan"></label></div>') +
        '<button class="btn primary" data-act="w-github">Von GitHub holen</button></div>' +
        '<div class="card"><h3>Aus Backup-Datei</h3><button class="btn" data-act="backup-import">Backup-Datei wählen</button></div>' +
        '<div class="card"><h3>Neu beginnen</h3><p class="muted small">Mit Beispieldaten, die du danach anpasst.</p>' +
        '<button class="btn' + (welcome.lost ? ' danger' : '') + '" data-act="w-new">Neu beginnen</button></div>' +
        (welcome.lost ? '' : '<button class="btn ghost" data-act="w-back">‹ Zurück</button>');
    }
    h += '</div>';
    $('view-welcome').innerHTML = '<div class="content">' + h + '</div>';
  }

  function welcomeAction(act) {
    if (act === 'w-role-wall') { welcome.step = 'wall'; renderWelcome(); }
    if (act === 'w-role-view') { S.setRole('ansicht'); startViewer(); }
    if (act === 'w-back') { welcome.step = 'role'; renderWelcome(); }
    if (act === 'w-new') {
      var go = function () {
        data = S.defaultData(curWeek);
        loadInfo = { source: 'neu', mainBroken: false, warn: [] };
        role = 'wand'; S.setRole('wand');
        startWall();
      };
      if (welcome.lost) confirmBox('Wirklich neu beginnen?', 'Die alten Daten sind dann endgültig weg, ausser du hast ein Backup.', 'Neu beginnen', go, true);
      else go();
    }
    if (act === 'w-github') {
      var t = Y.target({});
      if (!t.ok) t = Y.target({ owner: $('w-owner').value, repo: $('w-repo').value });
      if (!t.ok) { toast('Bitte GitHub-Name und Repository eintragen'); return; }
      restoreFromGithub(t);
    }
  }

  // ------------------------------------------------------------------ Nur-Lese-Ansicht (Handys)

  function startViewer() {
    role = 'ansicht';
    data = null;
    show('viewer');
    fetchViewer();
    setInterval(function () { if (!document.hidden) fetchViewer(); }, VIEW_REFRESH_MS);
  }

  function viewerTarget() { var v = S.getViewer(); return Y.target({ owner: v.owner, repo: v.repo }); }

  function fetchViewer(manual) {
    var t = viewerTarget();
    if (!t.ok || viewerBusy) { renderViewer(); return; }
    viewerBusy = true;
    if (manual) renderViewer();
    Y.fetchPublic(t).then(function (payload) {
      var v = S.getViewer();
      if (payload && payload.data) { v.cache = payload; v.fetchedAt = new Date().toISOString(); v.error = null; }
      else v.error = 'Es sind noch keine Daten freigegeben. Am Wand-iPad unter Verwaltung → Einstellungen → „Handy-Ansicht über GitHub“ einrichten.';
      S.setViewer(v);
    }, function (e) {
      var v = S.getViewer();
      v.error = (e && e.message) || 'Laden fehlgeschlagen';
      S.setViewer(v);
    }).then(function () { viewerBusy = false; renderViewer(); });
  }

  function statusIcon(item, w) {
    if (!L.isTask(item)) return '';
    var st = L.itemStatus(item, w, curWeek);
    if (st === 'erledigt' || st === 'nachgeholt') return ' <span class="ok">✓</span>';
    if (st === 'erlassen') return ' <span class="muted">(erlassen)</span>';
    var reps = Math.max(1, item.reps || 1), n = L.doneCount(item);
    return reps > 1 ? ' <span class="muted">' + n + '/' + reps + '</span>' : '';
  }

  function renderViewer() {
    if (view !== 'viewer') return;
    var v = S.getViewer(), t = viewerTarget();
    var h = '<div class="v-head"><div><b>Ämtchenplan</b><br><small class="muted">Nur-Lese-Ansicht</small></div>';
    if (!t.ok) {
      $('view-viewer').innerHTML = '<div class="content viewer">' + h + '</div>' +
        '<div class="card"><h3>Wo liegen die Daten?</h3><p class="muted small">Die App läuft nicht unter einer github.io-Adresse. Bitte GitHub-Name und Repository eintragen.</p>' +
        '<label class="field">GitHub-Name<input id="v-owner" type="text" autocapitalize="off" value="' + esc(v.owner || '') + '"></label>' +
        '<label class="field">Repository<input id="v-repo" type="text" autocapitalize="off" value="' + esc(v.repo || 'aemtchenplan') + '"></label>' +
        '<button class="btn primary" data-act="v-save-repo">Speichern</button></div>' + viewerFooter() + '</div>';
      return;
    }
    var payload = v.cache;
    var stand = payload ? payload.exported : null;
    var old = stand && Date.now() - new Date(stand).getTime() > 26 * 3600 * 1000;
    h += '<div class="v-stand' + (old ? ' old' : '') + '">Stand: ' + esc(fmtStamp(stand)) +
      '<button class="btn small" data-act="v-refresh">' + (viewerBusy ? '…' : '↻') + '</button></div></div>';
    if (v.error) h += '<p class="' + (payload ? 'muted small' : 'bad') + '">' + esc(v.error) + '</p>';
    if (old) h += '<p class="warn-text small">Die Daten sind älter als einen Tag. Ist das Wand-iPad online?</p>';
    if (!payload) {
      $('view-viewer').innerHTML = '<div class="content viewer">' + h + (viewerBusy ? '<p class="muted">Lade …</p>' : '') + viewerFooter() + '</div>';
      return;
    }
    var d;
    try { d = S.migrate(JSON.parse(JSON.stringify(payload.data)), curWeek); } catch (e) {
      $('view-viewer').innerHTML = '<div class="content viewer">' + h + '<p class="bad">Die Daten sind beschädigt.</p></div>';
      return;
    }
    var people = peopleSorted(false, d);
    var me = personById(v.personId, d);
    if (!me || me.removed) {
      h += '<div class="card"><h3>Wer bist du?</h3><p class="muted small">Wird nur auf diesem Handy gemerkt.</p><div class="pick">' +
        people.map(function (p) {
          return '<button class="pick-btn" data-act="v-person" data-id="' + esc(p.id) + '"><span class="dot" style="--c:' + esc(p.color) + '"></span><b>' + esc(p.name) + '</b></button>';
        }).join('') + '</div></div>';
      $('view-viewer').innerHTML = '<div class="content viewer">' + h + viewerFooter() + '</div>';
      return;
    }
    var weeks = L.plan(d, curWeek, 9);
    var open = L.openItems(d, curWeek);
    var cur = weeks[0];

    function personLine(r, w, mine) {
      var p = personById(r.personId, d);
      if (!p || p.removed) return '';
      var txt = r.choreId === L.FERIEN ? '<i class="muted">Ferien</i>' : r.choreId === L.FREI ? '<span class="free">frei</span>' : esc(choreName(r, d));
      var extras = (weeks.filter(function (x) { return x.w === w; })[0].extras || []).filter(function (e) { return e.personId === p.id; });
      return '<div class="v-line' + (mine ? ' mine' : '') + '" style="--c:' + esc(p.color) + '"><span class="dot"></span><span class="v-name">' + esc(p.name) +
        '</span><span class="v-what">' + txt + (w === curWeek ? statusIcon(r, w) : '') +
        extras.map(function (e) { return '<br><small>+ ' + esc(choreName(e, d)) + (w === curWeek ? statusIcon(e, w) : '') + '</small>'; }).join('') +
        '</span></div>';
    }

    // Meine Karte
    var myRow = null;
    cur.rows.forEach(function (r) { if (r.personId === me.id) myRow = r; });
    var myOpen = open.filter(function (o) { return o.personId === me.id; });
    h += '<div class="card mine-card" style="--c:' + esc(me.color) + '"><div class="small muted">Diese Woche · ' + esc(L.weekLabel(curWeek)) + '</div>' +
      '<div class="mine-big">' + (myRow ? (myRow.choreId === L.FERIEN ? 'Ferien' : myRow.choreId === L.FREI ? 'frei 🙂' : esc(choreName(myRow, d)) +
        ((myRow.reps || 1) > 1 ? ' <span class="reps">' + myRow.reps + '×</span>' : '') + '<span class="mine-st">' + statusIcon(myRow, curWeek) + '</span>') : '–') + '</div>' +
      (cur.extras || []).filter(function (e) { return e.personId === me.id; }).map(function (e) {
        return '<div>+ ' + esc(choreName(e, d)) + statusIcon(e, curWeek) + '</div>';
      }).join('') +
      (myOpen.length ? '<div class="note overdue">Noch offen: ' + myOpen.map(function (o) { return esc(o.name) + ' (' + L.weekShort(o.w) + ')'; }).join(', ') + '. Bitte nachholen und am iPad abhaken.</div>' : '') +
      '</div>';

    h += '<h3>Alle diese Woche</h3><div class="card tight">' + cur.rows.map(function (r) { return personLine(r, curWeek, r.personId === me.id); }).join('') + '</div>';

    if (open.length) {
      h += '<h3>Noch offen</h3><div class="card tight">' + open.map(function (o) {
        var p = personById(o.personId, d);
        return '<div class="v-line' + (o.personId === me.id ? ' mine' : '') + '" style="--c:' + esc(p ? p.color : '#999') + '"><span class="dot"></span><span class="v-name">' +
          esc(p ? p.name : '?') + '</span><span class="v-what">' + esc(o.name) + ' <small class="muted">(' + L.weekShort(o.w) + ')</small></span></div>';
      }).join('') + '</div>';
    }

    h += '<h3>Nächste Wochen</h3>' + weeks.slice(1).map(function (r) {
      return '<div class="card tight"><div class="v-week">' + esc(L.weekLabel(r.w)) + '</div>' +
        r.rows.map(function (x) { return personLine(x, r.w, x.personId === me.id); }).join('') + '</div>';
    }).join('');
    h += '<p class="small"><button class="btn small ghost" data-act="v-change-person">Andere Person wählen</button></p>';
    $('view-viewer').innerHTML = '<div class="content viewer">' + h + viewerFooter() + '</div>';
  }

  function viewerFooter() {
    return '<p class="muted small v-foot">Änderungen und Abhaken nur am Wand-iPad. Die Daten werden alle 5 Minuten neu geladen. ' +
      (isPhone() ? '' : '<button class="btn small ghost" data-act="v-role">Gerätetyp ändern</button>') + '</p>';
  }

  function viewerAction(act, el) {
    var v = S.getViewer();
    if (act === 'v-refresh') fetchViewer(true);
    if (act === 'v-person') { v.personId = el.getAttribute('data-id'); S.setViewer(v); renderViewer(); window.scrollTo(0, 0); }
    if (act === 'v-change-person') { delete v.personId; S.setViewer(v); renderViewer(); }
    if (act === 'v-save-repo') { v.owner = $('v-owner').value.trim(); v.repo = $('v-repo').value.trim(); S.setViewer(v); fetchViewer(true); }
    if (act === 'v-role') {
      confirmBox('Gerätetyp ändern?', 'Danach kannst du neu wählen, ob dieses Gerät das Wand-iPad oder eine Nur-Lese-Ansicht ist.', 'Ändern', function () {
        S.setRole(null); location.reload();
      });
    }
  }

  // ------------------------------------------------------------------ Dialoge

  function openModal(html, handlers, cls) {
    modalState = { handlers: handlers || {} };
    var m = $('modal');
    m.innerHTML = '<div class="sheet ' + (cls || '') + '">' + html + '</div>';
    m.className = '';
    updateNight();
  }
  function closeModal() {
    modalState = null;
    var m = $('modal');
    m.className = 'hidden';
    m.innerHTML = '';
  }

  function confirmBox(title, text, okLabel, onOk, danger) {
    openModal('<h2>' + esc(title) + '</h2><p class="pre">' + esc(text) + '</p>' +
      '<div class="actions"><button class="btn" data-act="close">Abbrechen</button>' +
      '<button class="btn ' + (danger ? 'danger-fill' : 'primary') + '" data-act="ok">' + esc(okLabel) + '</button></div>', {
      ok: function () { closeModal(); onOk(); }
    });
  }

  var toastTimer = null, toastFn = null;
  function toast(t, actionLabel, fn) {
    var el = $('toast');
    toastFn = fn || null;
    el.innerHTML = esc(t) + (actionLabel ? ' <button class="toast-btn" data-act="toast-action">' + esc(actionLabel) + '</button>' : '');
    el.className = 'on' + (actionLabel ? ' has-action' : '');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = ''; toastFn = null; }, actionLabel ? 7000 : 2600);
  }

  // ------------------------------------------------------------------ Klicks

  function findAct(el) {
    while (el && el !== document) {
      if (el.getAttribute && el.getAttribute('data-act')) return el;
      el = el.parentNode;
    }
    return null;
  }

  function onClick(e) {
    lastTouch = Date.now();
    var el = findAct(e.target);
    if (!el || el.disabled) return;
    var act = el.getAttribute('data-act');

    if (act === 'wake') { wakeUntil = Date.now() + WAKE_MS; updateNight(); return; }
    if (act === 'toast-action') {
      var fn = toastFn; toastFn = null; $('toast').className = '';
      if (fn) fn();
      return;
    }
    if (modalState) {
      if (act === 'close') { closeModal(); return; }
      if (modalState.handlers[act]) { modalState.handlers[act](el); return; }
    }
    if (act.indexOf('w-') === 0) { welcomeAction(act); return; }
    if (act.indexOf('v-') === 0) { viewerAction(act, el); return; }
    if (act === 'backup-import') { importBackup(); return; }
    if (!data) return;
    switch (act) {
      case 'tick': tickItem(el); break;
      case 'catchup': catchupItem(el); break;
      case 'go-main': show('main'); break;
      case 'open-preview': show('preview'); break;
      case 'open-admin': openAdmin(); break;
      case 'tab': adminTab = el.getAttribute('data-tab'); renderAdmin(); break;
      case 'swap': openSwap(+el.getAttribute('data-w')); break;
      case 'apply-sugg': applySuggestion(+el.getAttribute('data-i')); break;
      case 'open-done': openAction(el, 'done'); break;
      case 'open-waive': openAction(el, 'waive'); break;
      case 'open-unwaive': openAction(el, 'unwaive'); break;
      case 'person-new': editPerson(null); break;
      case 'person-edit': editPerson(el.getAttribute('data-id')); break;
      case 'person-up': movePerson(el.getAttribute('data-id'), -1); break;
      case 'person-down': movePerson(el.getAttribute('data-id'), 1); break;
      case 'abs-add': addAbsence(); break;
      case 'abs-del': delAbsence(el.getAttribute('data-id')); break;
      case 'chore-new': editChore(null); break;
      case 'chore-edit': editChore(el.getAttribute('data-id')); break;
      case 'stats-year': statsAll = false; renderAdmin(); break;
      case 'stats-all': statsAll = true; renderAdmin(); break;
      case 'pin-change': changePin(); break;
      case 'backup-export': exportBackup(); break;
      case 'gh-save': saveGithub(); break;
      case 'gh-token-del':
        confirmBox('Token entfernen?', 'Dann lädt das iPad keine Daten mehr auf GitHub hoch.', 'Entfernen', function () { S.setToken(''); renderAdmin(); }, true);
        break;
      case 'gh-restore': restoreFromGithub(syncTarget()); break;
      case 'reload': location.reload(); break;
      case 'selftest': location.href = 'test.html'; break;
      case 'role-view':
        confirmBox('Dieses Gerät als Nur-Lese-Ansicht nutzen?', 'Die Daten bleiben auf dem Gerät gespeichert, werden aber nicht mehr angezeigt oder hochgeladen. Zurück geht es über „Gerätetyp ändern“.', 'Umstellen', function () {
          S.setRole('ansicht'); location.reload();
        }, true);
        break;
      case 'reset':
        confirmBox('Alles zurücksetzen?', 'Alle Personen, Ämtchen, Abwesenheiten und die ganze Historie werden gelöscht und die Beispieldaten neu angelegt. Mach vorher ein Backup!', 'Alles löschen', function () {
          data = S.defaultData(curWeek);
          catchUp();
          changed();
          show('main');
        }, true);
        break;
    }
  }

  // ------------------------------------------------------------------ Service Worker

  function registerSW() {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
    var hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      setInterval(function () { try { reg.update(); } catch (e) { /* offline */ } }, 6 * 3600 * 1000);
    }).catch(function () { /* z.B. ohne https */ });
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (hadController) location.reload();
    });
  }

  // ------------------------------------------------------------------ Start

  function startWall() {
    role = 'wand';
    catchUp();
    persist();
    show('main');
    setTimeout(runCheck, 400);
    requestPersist();
    scheduleSync(true);
  }

  function init() {
    curWeek = L.weekOfDate(new Date());
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('touchstart', function () { lastTouch = Date.now(); }, { passive: true });
    $('night').addEventListener('touchstart', function (e) {
      e.preventDefault();
      wakeUntil = Date.now() + WAKE_MS; updateNight();
    });
    window.addEventListener('resize', function () { if (view === 'main') fitRows(); });
    window.addEventListener('orientationchange', function () { setTimeout(function () { if (view === 'main') fitRows(); }, 300); });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      if (role === 'ansicht') fetchViewer(); else tick();
    });
    setInterval(tick, 15000);
    registerSW();

    role = S.getRole();
    // Handys sind immer nur Ansicht – auch wenn dort früher (Version 1) Daten angelegt wurden.
    // Diese alten Handy-Daten bleiben unangetastet im Speicher, werden aber nicht mehr gezeigt.
    if (isPhone()) {
      if (role !== 'ansicht') S.setRole('ansicht');
      startViewer();
      return;
    }
    if (role === 'ansicht') { startViewer(); return; }

    var local = S.loadLocal(curWeek);
    if (local.data && !role) { role = 'wand'; S.setRole('wand'); }   // Update von Version 1
    if (local.data) {
      data = local.data;
      loadInfo = { source: local.source, mainBroken: local.mainBroken, warn: local.warn || [] };
      startWall();
      // Ist die Kopie in IndexedDB neuer (z.B. weil localStorage nicht schreiben konnte)? Dann diese nehmen.
      S.loadIdb(curWeek, function (idb) {
        if (idb && idb.count > S.savedCount() && !S.validate(idb.data).fatal.length) {
          data = idb.data;
          S.setMeta(idb);
          loadInfo = { source: 'idb', mainBroken: true, warn: idb.warn || [] };
          catchUp(); persist(); render(); scheduleCheck();
        }
      });
      return;
    }
    // Keine Daten im localStorage: IndexedDB versuchen, sonst Willkommen / Warnung
    S.loadIdb(curWeek, function (idb) {
      if (idb) {
        data = idb.data;
        S.setMeta(idb);
        loadInfo = { source: 'idb', mainBroken: true, warn: idb.warn || [] };
        role = 'wand'; S.setRole('wand');
        startWall();
        return;
      }
      welcome.lost = role === 'wand' || local.mainBroken;
      welcome.step = welcome.lost ? 'wall' : 'role';
      show('welcome');
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
