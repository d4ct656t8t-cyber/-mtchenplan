/*
 * Ämtchenplan – Oberfläche
 * Verbindet Logic (Berechnung) und Store (Speicher) mit der Anzeige.
 */
(function () {
  'use strict';

  var APP_VERSION = '1.0.0';
  var IDLE_MS = 3 * 60 * 1000;   // nach 3 Minuten ohne Berührung zurück zur Hauptseite
  var WAKE_MS = 60 * 1000;       // Nachtmodus: Antippen weckt für 1 Minute

  var L = Logic, S = Store;
  var data, curWeek;
  var view = 'main', adminTab = 'pruefung', unlocked = false, statsAll = false;
  var checkResult = null, suggest = null, suggestBusy = false, checkTimer = null;
  var wakeUntil = 0, lastTouch = Date.now(), saveFailed = false;
  var modalState = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function q(s) { return '„' + s + '“'; }

  // ------------------------------------------------------------------ Daten

  function persist() { saveFailed = !S.save(data); }

  function peopleSorted(includeInactive) {
    return data.people.filter(function (p) { return !p.removed && (includeInactive || p.active !== false); })
      .slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
  }
  function personById(id) {
    for (var i = 0; i < data.people.length; i++) if (data.people[i].id === id) return data.people[i];
    return null;
  }
  function choreById(id) {
    for (var i = 0; i < data.chores.length; i++) if (data.chores[i].id === id) return data.chores[i];
    return null;
  }

  /** Verpasste und aktuelle Woche einfrieren. */
  function catchUp() {
    var recs = L.catchUp(data, curWeek);
    if (!recs.length) return;
    recs.forEach(function (r) { data.weeks[r.w] = r; });
    Object.keys(data.swaps).forEach(function (k) { if (+k <= curWeek) delete data.swaps[k]; });
    persist();
  }

  /** Nach jeder Änderung: speichern, neu zeichnen, Prüfung neu anstossen. */
  function changed() {
    persist();
    checkResult = null; suggest = null;
    render();
    scheduleCheck();
  }

  function scheduleCheck() {
    if (checkTimer) clearTimeout(checkTimer);
    checkTimer = setTimeout(runCheck, 250);
  }

  function runCheck() {
    checkTimer = null;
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

  // ------------------------------------------------------------------ Navigation

  function show(v) {
    view = v;
    $('view-main').className = 'view' + (v === 'main' ? '' : ' hidden');
    $('view-preview').className = 'view panel' + (v === 'preview' ? '' : ' hidden');
    $('view-admin').className = 'view panel' + (v === 'admin' ? '' : ' hidden');
    if (v === 'main') { unlocked = false; closeModal(); }
    render();
    updateNight();
  }

  function render() {
    if (view === 'main') renderMain();
    if (view === 'preview') renderPreview();
    if (view === 'admin') renderAdmin();
  }

  // ------------------------------------------------------------------ Hauptseite

  function renderMain() {
    $('kw-num').textContent = L.weekShort(curWeek);
    $('kw-range').textContent = ' · ' + L.weekRangeText(curWeek);
    updateClock();

    var rec = data.weeks[curWeek];
    var rows = rec ? rec.rows.filter(function (r) { var p = personById(r.personId); return p && !p.removed; }) : [];
    var html = rows.map(function (r) {
      var p = personById(r.personId);
      var color = p.color || '#888';
      var what, cls = 'row';
      if (r.choreId === L.FERIEN) {
        cls += ' is-away';
        what = '<span class="away">Ferien</span>';
      } else if (r.choreId === L.FREI) {
        cls += ' is-free';
        what = '<span class="free">frei</span><span class="desc">Geniess die Woche!</span>';
      } else {
        var c = choreById(r.choreId);
        var name = c ? c.name : r.choreName;
        var reps = r.reps || (c && c.reps) || 1;
        what = '<span class="chore">' + esc(name) + '</span>' +
          (reps > 1 ? '<span class="reps">' + reps + '×</span>' : '') +
          (c && c.desc ? '<span class="desc">' + esc(c.desc) + '</span>' : '');
      }
      return '<div class="' + cls + '" style="--c:' + esc(color) + '">' +
        '<div class="who"><span class="dot"></span><span class="name">' + esc(p.name) + '</span></div>' +
        '<div class="what">' + what + '</div></div>';
    }).join('');
    if (!rows.length) html = '<div class="empty">Noch keine Personen eingetragen. Tippe unten auf „Plan &amp; Verwaltung“.</div>';
    var box = $('rows');
    box.innerHTML = html;
    fitRows();
    renderHints();
  }

  /** Schriftgrösse so wählen, dass alle Zeilen gut lesbar Platz haben. */
  function fitRows() {
    var box = $('rows');
    var n = box.children.length || 1;
    var h = box.clientHeight || window.innerHeight * 0.75;
    var w = window.innerWidth;
    var fs = Math.min(h / n * 0.34, w * 0.052, 72);
    box.style.fontSize = Math.max(16, Math.round(fs)) + 'px';
  }

  function renderHints() {
    if (view !== 'main') return;
    var hints = [];
    if (saveFailed) hints.push({ cls: 'bad', t: 'Speichern hat nicht geklappt – bitte ein Backup machen.' });
    if (checkResult && checkResult.status === 'rot') hints.push({ cls: 'bad', t: '● ' + checkResult.messages[0] });
    if (checkResult && checkResult.status === 'gelb') hints.push({ cls: 'warn', t: '● Der Plan geht nicht ganz im Takt auf (Details in der Verwaltung).' });
    var rec = data.weeks[curWeek];
    if (rec && rec.delayed && rec.delayed.length && rec.present < peopleSorted().length) {
      hints.push({ cls: '', t: 'Wegen Ferien diese Woche verschoben: ' + rec.delayed.map(function (d) { return d.name; }).join(', ') });
    }
    var lb = data.settings.lastBackup ? new Date(data.settings.lastBackup) : null;
    var days = lb ? Math.floor((Date.now() - lb.getTime()) / 86400000) : null;
    if (days === null) hints.push({ cls: '', t: 'Noch kein Backup gemacht.' });
    else if (days > 30) hints.push({ cls: '', t: 'Letztes Backup vor ' + days + ' Tagen.' });
    $('hints').innerHTML = hints.map(function (h) { return '<div class="hint ' + h.cls + '">' + esc(h.t) + '</div>'; }).join('');
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function updateClock() {
    var d = new Date();
    var t = d.getHours() + ':' + pad(d.getMinutes());
    $('clock').textContent = t;
    $('today').textContent = L.longDate(d);
    $('night-clock').textContent = t;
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
    var on = view === 'main' && isNight(new Date()) && Date.now() > wakeUntil && !modalState;
    $('night').className = on ? '' : 'hidden';
  }

  // ------------------------------------------------------------------ Takt

  function tick() {
    var w = L.weekOfDate(new Date());
    if (w !== curWeek) {
      curWeek = w;
      catchUp();
      checkResult = null; suggest = null;
      render();
      scheduleCheck();
    }
    updateClock();
    if (view !== 'main' && Date.now() - lastTouch > IDLE_MS) show('main');
    updateNight();
  }

  // ------------------------------------------------------------------ Vorschau

  function renderPreview() {
    var weeks = L.plan(data, curWeek, 9);
    var people = peopleSorted();
    var notes = L.holidayNotes(data, weeks);
    var head = '<tr><th class="wk">Woche</th>' + people.map(function (p) {
      return '<th><span class="dot" style="--c:' + esc(p.color) + '"></span>' + esc(p.name) + '</th>';
    }).join('') + '</tr>';
    var body = weeks.map(function (r) {
      var swappedIds = {};
      (r.swapped || []).forEach(function (pr) { swappedIds[pr[0]] = swappedIds[pr[1]] = true; });
      var extra = [];
      if (r.delayed && r.delayed.length) extra.push('verschoben: ' + r.delayed.map(function (d) { return d.name; }).join(', '));
      if (r.pulled && r.pulled.length) extra.push('vorgezogen: ' + r.pulled.map(function (id) { var c = choreById(id); return c ? c.name : ''; }).join(', '));
      var cells = people.map(function (p) {
        var row = null;
        r.rows.forEach(function (x) { if (x.personId === p.id) row = x; });
        if (!row) return '<td class="na">–</td>';
        var txt, cls = '';
        if (row.choreId === L.FERIEN) { txt = 'Ferien'; cls = 'away'; }
        else if (row.choreId === L.FREI) { txt = 'frei'; cls = 'free'; }
        else { var c = choreById(row.choreId); txt = c ? c.name : row.choreName; }
        var tags = '';
        if (row.shift === 1) tags += ' <span class="tag">+1</span>';
        if (row.shift === -1) tags += ' <span class="tag">−1</span>';
        if (swappedIds[p.id]) tags += ' <span class="tag">⇄</span>';
        return '<td class="' + cls + (swappedIds[p.id] ? ' swapped' : '') + '">' + esc(txt) + tags + '</td>';
      }).join('');
      return '<tr class="' + (r.w === curWeek ? 'current' : '') + '">' +
        '<td class="wk"><b>' + L.weekShort(r.w) + (r.w === curWeek ? ' · jetzt' : '') + '</b><br><small>' +
        esc(L.weekRangeText(r.w)) + '</small>' +
        (extra.length ? '<div class="wk-note">' + esc(extra.join(' · ')) + '</div>' : '') +
        '<button class="btn small swap-btn" data-act="swap" data-w="' + r.w + '">⇄ Tauschen</button></td>' +
        cells + '</tr>';
    }).join('');

    $('view-preview').innerHTML =
      '<div class="bar"><button class="btn" data-act="go-main">‹ Zurück</button><h1>Plan der nächsten 8 Wochen</h1>' +
      '<button class="btn" data-act="open-admin">Verwaltung</button></div>' +
      '<div class="content"><div class="table-wrap"><table class="plan">' + head + body + '</table></div>' +
      (notes.length ? '<div class="notes">' + notes.map(function (n) { return '<div>⚠︎ ' + esc(n.text) + '</div>'; }).join('') + '</div>' : '') +
      '<p class="muted small">„+1“ = eine Woche später als geplant, „−1“ = eine Woche früher, „⇄“ = getauscht. ' +
      'Die laufende Woche bleibt fix; spätere Wochen werden bei Änderungen neu berechnet.</p></div>';
  }

  function openSwap(w) {
    var rec = L.plan(data, w, 1)[0];
    var frozen = !!data.weeks[w];
    var present = rec.rows.filter(function (r) { var p = personById(r.personId); return p && !p.removed && r.choreId !== L.FERIEN; });
    var sel = [];
    function label(r) {
      if (r.choreId === L.FREI) return 'frei';
      var c = choreById(r.choreId);
      return c ? c.name : r.choreName;
    }
    function draw() {
      var swaps = frozen ? (data.weeks[w].swapped || []) : (data.swaps[w] || []);
      openModal(
        '<h2>Tauschen in ' + L.weekShort(w) + '</h2><p class="muted">Wähle zwei Personen, die ihre Ämtchen tauschen.</p>' +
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
            var v = entered;
            var res = onDone(v);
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

  var TABS = [['pruefung', 'Prüfung'], ['personen', 'Personen'], ['abwesend', 'Abwesenheiten'],
    ['aemtchen', 'Ämtchen'], ['statistik', 'Statistik'], ['einstellungen', 'Einstellungen']];

  function renderAdmin() {
    var scrollEl = document.querySelector('#view-admin .content');
    var scroll = scrollEl ? scrollEl.scrollTop : 0;
    var body = '';
    if (adminTab === 'pruefung') body = tabCheck();
    if (adminTab === 'personen') body = tabPeople();
    if (adminTab === 'abwesend') body = tabAbsences();
    if (adminTab === 'aemtchen') body = tabChores();
    if (adminTab === 'statistik') body = tabStats();
    if (adminTab === 'einstellungen') body = tabSettings();
    $('view-admin').innerHTML =
      '<div class="bar"><button class="btn" data-act="go-main">‹ Hauptseite</button><h1>Verwaltung</h1>' +
      '<button class="btn" data-act="open-preview">Vorschau</button></div>' +
      '<div class="tabs">' + TABS.map(function (t) {
        var lamp = t[0] === 'pruefung' && checkResult ? '<span class="lamp ' + checkResult.status + '"></span>' : '';
        return '<button class="tab' + (t[0] === adminTab ? ' on' : '') + '" data-act="tab" data-tab="' + t[0] + '">' + lamp + t[1] + '</button>';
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
      (c.ms !== undefined ? ' · Simulation über 104 Wochen in ' + c.ms + ' ms' : '') + '</p></div>';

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

    // Ferien-Engpässe der nächsten 12 Wochen
    var notes = L.holidayNotes(data, L.plan(data, curWeek, 13));
    if (notes.length) {
      h += '<h3>Ferien-Engpässe</h3>' + notes.map(function (n) { return '<div class="item">⚠︎ ' + esc(n.text) + '</div>'; }).join('');
    }

    // Fairness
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

  function fmtDate(iso) {
    var p = iso.split('-');
    return (+p[2]) + '.' + (+p[1]) + '.' + p[0];
  }

  // ---- Ämtchen

  function intervalText(n) { return n === 1 ? 'jede Woche' : 'alle ' + n + ' Wochen'; }
  var EFFORT = { 1: 'leicht', 2: 'mittel', 3: 'viel' };

  function tabChores() {
    var list = data.chores.filter(function (c) { return !c.archived; });
    var need = L.neededSlots(data);
    return '<p class="muted">Benötigte Plätze pro Woche: <b>' + L.fmtNum(need, 2) + '</b> von <b>' + peopleSorted().length + '</b> (aktive Personen)</p>' +
      '<div class="list">' + list.map(function (c) {
        var status = c.paused ? ' <span class="pill">pausiert</span>' : (c.startWeek > curWeek ? ' <span class="pill">ab ' + L.weekShort(c.startWeek) + '</span>' : '');
        return '<div class="item' + (c.paused ? ' dim' : '') + '"><span class="grow"><b>' + esc(c.name) + '</b>' + status + '<br><small class="muted">' +
          intervalText(c.interval) + ' · ' + c.reps + '× pro Woche · Aufwand ' + c.effort + ' (' + EFFORT[c.effort] + ')' +
          (c.desc ? ' · ' + esc(c.desc) : '') + '</small></span>' +
          '<button class="btn small" data-act="chore-edit" data-id="' + esc(c.id) + '">Bearbeiten</button></div>';
      }).join('') + '</div>' +
      '<button class="btn primary" data-act="chore-new">+ Ämtchen hinzufügen</button>' +
      '<p class="muted small">Änderungen wirken ab nächster Woche. Die laufende Woche bleibt, wie sie ist.</p>';
  }

  function editChore(id) {
    var isNew = !id;
    var c = isNew ? { name: '', desc: '', interval: 1, reps: 1, effort: 2, startWeek: curWeek + 1, paused: false } : choreById(id);
    var effort = c.effort;
    var opts = [];
    if (!isNew && c.startWeek <= curWeek) opts.push([c.startWeek, 'bereits aktiv']);
    for (var w = curWeek + 1; w <= curWeek + 26; w++) opts.push([w, L.weekLabel(w)]);
    function val(id2, def) { return modalState && $(id2) ? $(id2).value : def; }
    function draw() {
      var paused = modalState && $('f-paused') ? $('f-paused').checked : c.paused;
      openModal('<h2>' + (isNew ? 'Neues Ämtchen' : 'Ämtchen bearbeiten') + '</h2>' +
        '<label class="field">Name<input id="f-name" type="text" maxlength="40" value="' + esc(val('f-name', c.name)) + '" autocomplete="off"></label>' +
        '<label class="field">Kurze Beschreibung (optional)<input id="f-desc" type="text" maxlength="60" value="' + esc(val('f-desc', c.desc)) + '" autocomplete="off"></label>' +
        '<div class="row2"><label class="field">Intervall: alle … Wochen<input id="f-int" type="number" inputmode="numeric" min="1" max="52" value="' + esc(val('f-int', c.interval)) + '"></label>' +
        '<label class="field">Durchgänge pro Woche<input id="f-reps" type="number" inputmode="numeric" min="1" max="14" value="' + esc(val('f-reps', c.reps)) + '"></label></div>' +
        '<div class="field">Aufwand<div class="seg">' + [1, 2, 3].map(function (e) {
          return '<button class="' + (e === effort ? 'on' : '') + '" data-act="pick-effort" data-e="' + e + '">' + e + ' · ' + EFFORT[e] + '</button>';
        }).join('') + '</div></div>' +
        '<label class="field">Gültig ab<select id="f-start">' + opts.map(function (o) {
          return '<option value="' + o[0] + '"' + (String(o[0]) === String(val('f-start', c.startWeek)) ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
        }).join('') + '</select></label>' +
        (isNew ? '' : switchHtml('f-paused', paused, 'Pausiert')) +
        '<div class="actions">' + (isNew ? '' : '<button class="btn danger" data-act="chore-del">Löschen</button>') +
        '<span class="grow"></span><button class="btn" data-act="close">Abbrechen</button>' +
        '<button class="btn primary" data-act="chore-save">Speichern</button></div>', {
        'pick-effort': function (el) { effort = +el.getAttribute('data-e'); draw(); },
        'chore-save': function () {
          var nm = $('f-name').value.trim();
          if (!nm) { $('f-name').focus(); return; }
          var obj = isNew ? { id: S.newId('c'), archived: false } : c;
          obj.name = nm;
          obj.desc = $('f-desc').value.trim();
          obj.interval = Math.max(1, Math.min(52, parseInt($('f-int').value, 10) || 1));
          obj.reps = Math.max(1, Math.min(14, parseInt($('f-reps').value, 10) || 1));
          obj.effort = effort;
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
    var st = L.stats(data, year);
    var key = statsAll ? 'all' : 'year';
    var ids = Object.keys(st.choreNames);
    var people = st.people.filter(function (p) { return p[key].weeks || p[key].ferien || (!p.removed && p.active); });
    var h = '<div class="seg inline"><button class="' + (statsAll ? '' : 'on') + '" data-act="stats-year">Dieses Jahr (' + year + ')</button>' +
      '<button class="' + (statsAll ? 'on' : '') + '" data-act="stats-all">Gesamt</button></div>';
    if (!people.length) return h + '<p class="muted">Noch keine Daten.</p>';
    h += '<div class="table-wrap"><table class="stats"><tr><th>Person</th><th>Punkte</th><th>Wochen</th><th>Punkte / Woche</th><th>frei</th><th>Ferien</th>' +
      ids.map(function (id) { return '<th>' + esc(st.choreNames[id]) + '</th>'; }).join('') + '</tr>' +
      people.map(function (p) {
        var b = p[key];
        return '<tr><td><span class="dot" style="--c:' + esc(p.color || '#999') + '"></span>' + esc(p.name) + (p.removed ? ' <small class="muted">(entfernt)</small>' : '') + '</td>' +
          '<td>' + b.points + '</td><td>' + b.weeks + '</td><td>' + (b.weeks ? L.fmtNum(b.points / b.weeks, 2) : '–') + '</td>' +
          '<td>' + b.frei + '</td><td>' + b.ferien + '</td>' +
          ids.map(function (id) { return '<td>' + (b.chores[id] || 0) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</table></div>' +
      '<p class="muted small">Gezählt wird, was zugeteilt war (inkl. laufender Woche). Punkte = Aufwand des Ämtchens. ' +
      '„Wochen“ = anwesende Wochen; Ferien erzeugen keine Schulden.</p>';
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

  function tabSettings() {
    var s = data.settings;
    var lb = s.lastBackup ? new Date(s.lastBackup) : null;
    return '<div class="card"><h3>Nachtmodus</h3>' +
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

      '<div class="card"><h3>Backup</h3>' +
      '<p>' + (lb ? 'Letztes Backup: ' + lb.getDate() + '.' + (lb.getMonth() + 1) + '.' + lb.getFullYear() : 'Noch kein Backup gemacht.') + '</p>' +
      '<button class="btn primary" data-act="backup-export">Backup exportieren</button> ' +
      '<button class="btn" data-act="backup-import">Backup importieren</button>' +
      '<p class="muted small">Safari kann Webdaten löschen. Das Backup enthält alles: Personen, Ämtchen, Abwesenheiten, Historie und Einstellungen.</p></div>' +

      '<div class="card"><h3>App</h3>' +
      '<button class="btn" data-act="reload">App neu laden</button> ' +
      '<button class="btn" data-act="selftest">Selbsttest</button> ' +
      '<button class="btn danger" data-act="reset">Alles zurücksetzen</button>' +
      '<p class="muted small">Version ' + APP_VERSION + '</p></div>';
  }

  function onChange(e) {
    var el = e.target, act = el.getAttribute && el.getAttribute('data-change');
    if (!act) return;
    var s = data.settings;
    if (act === 'night-on') s.nightOn = el.checked;
    if (act === 'night-from') s.nightFrom = +el.value;
    if (act === 'night-to') s.nightTo = +el.value;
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
    try { parsed = S.parseBackup(txt); } catch (e) { $('im-err').textContent = e.message; return; }
    var weeks = Object.keys(parsed.weeks).length;
    confirmBox('Backup einspielen?', parsed.people.length + ' Personen, ' + parsed.chores.length + ' Ämtchen, ' + weeks +
      ' Wochen Historie. Die aktuellen Daten werden ersetzt.', 'Einspielen', function () {
      data = parsed;
      catchUp();
      changed();
      toast('Backup eingespielt');
    }, true);
  }

  // ------------------------------------------------------------------ Dialoge

  /** Öffnet (oder ersetzt) den Dialog. handlers: { aktion: function(element) } */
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

  var toastTimer = null;
  function toast(t) {
    var el = $('toast');
    el.textContent = t;
    el.className = 'on';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = ''; }, 2600);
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
    if (modalState) {
      if (act === 'close') { closeModal(); return; }
      if (modalState.handlers[act]) { modalState.handlers[act](el); return; }
    }
    switch (act) {
      case 'go-main': show('main'); break;
      case 'open-preview': show('preview'); break;
      case 'open-admin': openAdmin(); break;
      case 'tab': adminTab = el.getAttribute('data-tab'); renderAdmin(); break;
      case 'swap': openSwap(+el.getAttribute('data-w')); break;
      case 'apply-sugg': applySuggestion(+el.getAttribute('data-i')); break;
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
      case 'backup-import': importBackup(); break;
      case 'reload': location.reload(); break;
      case 'selftest': location.href = 'test.html'; break;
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

  function init() {
    curWeek = L.weekOfDate(new Date());
    data = S.load(curWeek).data;
    catchUp();
    persist();
    show('main');
    setTimeout(runCheck, 400);
    setInterval(tick, 15000);

    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('touchstart', function () { lastTouch = Date.now(); }, { passive: true });
    $('night').addEventListener('touchstart', function (e) {
      e.preventDefault();
      wakeUntil = Date.now() + WAKE_MS; updateNight();
    });
    window.addEventListener('resize', function () { if (view === 'main') fitRows(); });
    window.addEventListener('orientationchange', function () { setTimeout(function () { if (view === 'main') fitRows(); }, 300); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) tick(); });
    if (navigator.storage && navigator.storage.persist) { try { navigator.storage.persist(); } catch (e) { /* egal */ } }
    registerSW();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
