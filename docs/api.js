/* Talks to the Apps Script backend, and keeps this phone's session and last-seen data. */
var Api = (function () {
  'use strict';
  var mem = {};
  function get(k) { try { return JSON.parse(localStorage.getItem('ohm.' + k)); } catch (e) { return mem[k] || null; } }
  function set(k, v) { mem[k] = v; try { v == null ? localStorage.removeItem('ohm.' + k) : localStorage.setItem('ohm.' + k, JSON.stringify(v)); } catch (e) {} }

  /* An invite is "#i=<deploymentId>.<code>". Accepts a whole pasted message too. */
  function parseInvite(text) {
    var m = /#i=([A-Za-z0-9_-]{3,200})\.([A-Za-z0-9_-]{32})(?![A-Za-z0-9_-])/.exec(String(text || ''));
    return m ? { dep: m[1], code: m[2] } : null;
  }
  function newId() {
    var b = new Uint8Array(15); crypto.getRandomValues(b);
    return btoa(String.fromCharCode.apply(null, b)).replace(/\+/g, '-').replace(/\//g, '_');
  }
  var local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);

  function call(dep, body) {
    var url = (local ? '' : 'https://script.google.com') + '/macros/s/' + encodeURIComponent(dep) + '/exec';
    var stop = new AbortController(), timer = setTimeout(function () { stop.abort(); }, 40000);
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: stop.signal, credentials: 'omit' })
      .then(function (r) { return r.text(); }, function () { throw { code: 'offline', message: 'Couldn’t reach OweHowMuch. Check your connection and try again.' }; })
      .then(function (t) {
        var j; try { j = JSON.parse(t); } catch (e) { throw { code: 'server', message: 'Google had a hiccup. Try again in a moment.' }; }
        if (!j.ok) throw { code: j.error || 'server', message: j.message || 'Something went wrong. Try again.', left: j.left, retryAt: j.retryAt, current: j.current };
        return j;
      }).catch(function (e) { throw e && e.code && e.message && typeof e.code === 'string' ? e : { code: 'offline', message: 'The connection dropped. Try again.' }; })
      .finally(function () { clearTimeout(timer); });
  }
  return { get: get, set: set, parseInvite: parseInvite, newId: newId, call: call };
})();
