/*
 * Ämtchenplan – Abgleich mit GitHub
 * Das Wand-iPad schreibt die Daten über die GitHub-API in eine Datei auf dem Branch „daten“.
 * Die Handys lesen diese Datei ohne Konto über raw.githubusercontent.com.
 * Bewusst nicht auf „main“: Sonst würde GitHub Pages bei jedem Häkchen die Seite neu bauen.
 */
var Sync = (function () {
  'use strict';

  var API = 'https://api.github.com';
  var shaCache = {}, branchOk = {};

  /** Besitzer und Repository aus der Adresse ablesen (https://NAME.github.io/REPO/). */
  function repoFromLocation(loc) {
    if (!loc && typeof location !== 'undefined') loc = location;
    if (!loc || !loc.hostname) return null;
    var m = /^([a-z0-9-]+)\.github\.io$/i.exec(loc.hostname);
    if (!m) return null;
    var seg = (loc.pathname || '/').split('/').filter(Boolean)[0];
    if (!seg || /\.html?$/i.test(seg)) return { owner: m[1], repo: m[1] + '.github.io' };
    return { owner: m[1], repo: seg };
  }

  /** Ziel aus den Einstellungen; leere Felder werden aus der Adresse ergänzt. */
  function target(gh, loc) {
    gh = gh || {};
    var auto = repoFromLocation(loc) || {};
    var t = {
      owner: (gh.owner || auto.owner || '').trim(),
      repo: (gh.repo || auto.repo || '').trim(),
      branch: (gh.branch || 'daten').trim(),
      path: (gh.path || 'aemtchenplan.json').trim()
    };
    t.ok = !!(t.owner && t.repo);
    return t;
  }

  function rawUrl(t) {
    return 'https://raw.githubusercontent.com/' + encodeURIComponent(t.owner) + '/' + encodeURIComponent(t.repo) + '/' +
      encodeURIComponent(t.branch) + '/' + t.path.split('/').map(encodeURIComponent).join('/');
  }
  function repoUrl(t) { return API + '/repos/' + encodeURIComponent(t.owner) + '/' + encodeURIComponent(t.repo); }
  function key(t) { return t.owner + '/' + t.repo + '/' + t.branch + '/' + t.path; }

  /** UTF-8-Text als Base64 (für die GitHub-API). */
  function b64(str) { return btoa(unescape(encodeURIComponent(str))); }

  function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject({ status: 0, message: 'Zeitüberschreitung' }); }, ms);
      promise.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
    });
  }

  function api(token, method, url, body) {
    var opts = {
      method: method,
      cache: 'no-store',
      headers: {
        'Accept': 'application/vnd.github+json',
        'Authorization': 'Bearer ' + token,
        'X-GitHub-Api-Version': '2022-11-28'
      }
    };
    if (body) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return withTimeout(fetch(url, opts).then(function (res) {
      return res.text().then(function (txt) {
        var json = null;
        try { json = txt ? JSON.parse(txt) : null; } catch (e) { json = null; }
        return { status: res.status, json: json };
      });
    }, function () { return Promise.reject({ status: 0, message: 'Keine Verbindung' }); }), 20000);
  }

  function fail(r) {
    var msg = (r.json && r.json.message) || '';
    var text;
    if (r.status === 0) text = 'Keine Internetverbindung';
    else if (r.status === 401) text = 'Token ungültig oder abgelaufen';
    else if (r.status === 403) text = /rate limit/i.test(msg) ? 'GitHub-Limit erreicht, später nochmals' : 'Der Token darf in dieses Repository nicht schreiben';
    else if (r.status === 404) text = 'Repository nicht gefunden (Name prüfen oder Token hat keinen Zugriff)';
    else if (r.status === 422) text = 'GitHub hat die Daten abgelehnt';
    else text = 'GitHub-Fehler ' + r.status;
    return { status: r.status, message: text };
  }

  /** Legt den Branch „daten“ an, falls es ihn noch nicht gibt. */
  function ensureBranch(t, token) {
    var k = t.owner + '/' + t.repo + '/' + t.branch;
    if (branchOk[k]) return Promise.resolve();
    return api(token, 'GET', repoUrl(t) + '/branches/' + encodeURIComponent(t.branch)).then(function (r) {
      if (r.status === 200) { branchOk[k] = true; return; }
      if (r.status !== 404) throw fail(r);
      return api(token, 'GET', repoUrl(t)).then(function (repo) {
        if (repo.status !== 200) throw fail(repo);
        var def = repo.json.default_branch || 'main';
        return api(token, 'GET', repoUrl(t) + '/git/ref/heads/' + encodeURIComponent(def));
      }).then(function (ref) {
        if (ref.status !== 200) throw fail(ref);
        return api(token, 'POST', repoUrl(t) + '/git/refs', { ref: 'refs/heads/' + t.branch, sha: ref.json.object.sha });
      }).then(function (made) {
        if (made.status !== 201 && made.status !== 422) throw fail(made);   // 422: existiert schon
        branchOk[k] = true;
      });
    });
  }

  function currentSha(t, token) {
    var url = repoUrl(t) + '/contents/' + t.path.split('/').map(encodeURIComponent).join('/') + '?ref=' + encodeURIComponent(t.branch);
    return api(token, 'GET', url).then(function (r) {
      if (r.status === 200) return r.json.sha;
      if (r.status === 404) return null;
      throw fail(r);
    });
  }

  /** Schreibt den Text in die Datei. Promise → { sha } oder Fehler { status, message }. */
  function upload(t, token, content) {
    var url = repoUrl(t) + '/contents/' + t.path.split('/').map(encodeURIComponent).join('/');
    var retried = false;
    function put(sha) {
      var body = { message: 'Ämtchenplan: Daten aktualisiert', content: b64(content), branch: t.branch };
      if (sha) body.sha = sha;
      return api(token, 'PUT', url, body).then(function (r) {
        if (r.status === 200 || r.status === 201) {
          shaCache[key(t)] = r.json && r.json.content ? r.json.content.sha : null;
          return { sha: shaCache[key(t)] };
        }
        if ((r.status === 409 || r.status === 422) && !retried) {
          retried = true;
          return currentSha(t, token).then(put);
        }
        throw fail(r);
      });
    }
    return ensureBranch(t, token).then(function () {
      return shaCache[key(t)] ? put(shaCache[key(t)]) : currentSha(t, token).then(put);
    }).catch(function (e) { throw e && e.message ? e : fail({ status: 0 }); });
  }

  /** Öffentliche Datei lesen (ohne Token). Promise → geparstes Objekt, oder null wenn es sie noch nicht gibt. */
  function fetchPublic(t) {
    var url = rawUrl(t) + '?v=' + Math.floor(Date.now() / 60000);
    return withTimeout(fetch(url, { cache: 'no-store' }).then(function (res) {
      if (res.status === 404) return null;
      if (!res.ok) throw { status: res.status, message: 'Daten konnten nicht geladen werden (' + res.status + ')' };
      return res.text().then(function (txt) { return JSON.parse(txt); });
    }, function () { return Promise.reject({ status: 0, message: 'Keine Internetverbindung' }); }), 20000);
  }

  return {
    repoFromLocation: repoFromLocation, target: target, rawUrl: rawUrl, b64: b64,
    upload: upload, fetchPublic: fetchPublic
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Sync;
