/* OweHowMuch: screens. Everything shown is built with h(), which only ever sets text, so a friend's
   bill name can't inject code. The address after # is the current screen, so Back works on Android. */
(function () {
  'use strict';
  // Another site could show this page inside itself and trick someone into tapping it, so only run in our own tab.
  if (window.top !== window.self) { document.getElementById('app').textContent = 'Open OweHowMuch in its own tab.'; return; }
  var S = Api.get('session');            // {dep, code, token}
  var seen = S && Api.get('state');      // last data seen, drawn straight away, only if it belongs to this sign-in
  var state = seen && seen.t === S.token ? seen.s : null;
  var syncing = false, offline = false, drafts = {}, links = {}, installEvent = null, wantInstall = false;
  var app = document.getElementById('app');
  var ua = navigator.userAgent;
  var isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  var isAndroid = /Android/.test(ua);
  var standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  var inApp = /FBAN|FBAV|Instagram|Line\/|MicroMessenger|; wv\)/.test(ua);

  // iPhones save the address you're on when there's no manifest, which carries the invite into the new icon.
  if (isIOS && !standalone) document.getElementById('manifest').remove();

  /* ---------- helpers ---------- */
  function h(tag, attrs) {
    var svg = tag === 'svg' || tag === 'path', el = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach(function (x) { add(el, x); });
    else el.append(c);
  }
  var ICON = { back: 'M15 5l-7 7 7 7', gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5', sync: 'M20 11a8 8 0 0 0-14-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14 4l2-2M20 20v-5h-5', edit: 'M4 20h4L19 9l-4-4L4 16v4M13 7l4 4' };
  function icon(name, label, fn) { return h('button', { class: 'icon', type: 'button', 'aria-label': label, onclick: fn }, h('svg', { viewBox: '0 0 24 24', class: name === 'sync' ? 'spin' : '', 'aria-hidden': 'true' }, h('path', { d: ICON[name] }))); }
  function go(p, replace) { if (replace) { history.replaceState(null, '', '#' + p); route(); } else location.hash = p; }
  function back(to) { return icon('back', 'Back', function () { go(to, true); }); }
  function toast(t) { var el = document.getElementById('toast'); el.textContent = t; el.className = 'on'; clearTimeout(toast.t); toast.t = setTimeout(function () { el.className = ''; }, 2600); }
  function show() { app.replaceChildren(); for (var i = 0; i < arguments.length; i++) add(app, arguments[i]); }
  function person(id) { return state.people.find(function (p) { return p.id === id; }) || { id: id, name: 'Someone' }; }
  function name(id, mid) { return id === state.me ? (mid ? 'you' : 'You') : person(id).name; }
  function group(id) { return state.groups.find(function (g) { return g.id === id; }); }
  function bill(id) { return state.expenses.find(function (e) { return e.id === id; }); }
  function inGroup(id) { return state.expenses.filter(function (e) { return e.groupId === id; }); }
  function amOwner() { return person(state.me).role === 'owner'; }
  function listed(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function niceDate(s) {
    if (s === today()) return 'Today';
    var d = new Date(s + 'T12:00:00');
    return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  }
  function when(ms) {
    var d = new Date(ms), y = d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: y }) + ', ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }
  function copy(text, done) {
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { toast(done); }, function () { prompt('Copy this:', text); });
  }
  function share(text) {
    if (navigator.share) navigator.share({ text: text }).catch(function (e) { if (e.name !== 'AbortError') copy(text, 'Copied'); });
    else copy(text, 'Copied');
  }
  function inviteUrl(dep, code) { return location.origin + location.pathname + '#i=' + dep + '.' + code; }

  /* ---------- data ---------- */
  function ours() { var now = Api.get('session'); return !!(S && now && now.token === S.token); } // another tab may have signed in as someone else
  function forget() { if (ours()) { Api.set('session', null); Api.set('state', null); } S = null; state = null; drafts = {}; links = {}; }
  function take(j) {
    if (j.state && (!state || state.me !== j.state.me || j.state.rev >= state.rev)) { state = j.state; if (ours()) Api.set('state', { t: S.token, s: state }); }
    offline = false;
    return j;
  }
  function call(body) {
    var mine = S;
    return Api.call(S.dep, Object.assign({ token: S.token }, body)).then(function (j) { return mine === S ? take(j) : j; }, function (e) {
      if (e.code === 'auth' && mine === S) signedOut();
      throw e;
    });
  }
  function signedOut() {
    var inv = S, open = Api.parseInvite(location.hash); forget();
    if (open && open.code !== inv.code) return; // already showing a newer invite
    gate(inv, 'You’ve been signed out. Enter your PIN, or ask for a new link if this one no longer works.');
  }
  function sync(manual) {
    if (!S || syncing) return;
    syncing = true; app.classList.add('busy');
    call({ action: 'sync', rev: state ? state.rev : undefined }).then(function (j) {
      if (manual) toast('Up to date');
      if (!j.unchanged || manual) refresh();
    }, function (e) {
      if (e.code === 'auth') return;
      var was = offline; offline = true;
      if (manual) toast(e.message);
      if (!was || !state) refresh(e.message);
    }).finally(function () { syncing = false; app.classList.remove('busy'); });
  }
  // Redraw after new data, but never under someone who is typing.
  function refresh(err) { if (S && !/^#\/(add|edit|settle|rate|group-new|group-edit)/.test(location.hash) && !app.querySelector('input:focus, .gate form')) route(err, true); }

  /* Runs a save: locks the button, shows what went wrong in the form, keeps the same opId for a retry.
     o = {key, d: the draft, say: message when done, to: function giving the next screen} */
  function save(form, body, o) {
    var btn = form.querySelector('[type=submit]'), label = btn.textContent, d = o.d || {};
    if (btn.disabled) return;
    btn.disabled = true; btn.textContent = 'Saving…'; form.querySelector('.err').hidden = true; d.sending = true;
    call(body).then(function (j) {
      if (o.key && drafts[o.key] === d) delete drafts[o.key];
      if (o.got) o.got(j);
      toast(o.say);
      if (form.isConnected) go(o.to(), true); else refresh(); // they've moved on: don't drag them back
    }, function (e) {
      d.sending = false;
      if (e.code === 'auth') return;
      var cur = e.current;
      // Our first try did save but the reply got lost, and the details have changed since. Apply them as an edit.
      if (e.code === 'conflict' && body.baseVersion === 0 && cur && cur.version === 1 && cur.createdBy === state.me) {
        body.baseVersion = d.base = 1; btn.disabled = false; btn.textContent = label;
        return save(form, body, o);
      }
      btn.disabled = false; btn.textContent = label;
      if (e.code === 'offline' || e.code === 'server') sync(); // it may have gone in
      if (!form.isConnected) return toast('Not saved. ' + e.message);
      if (e.code === 'changed') { d.stale = true; call({ action: 'sync' }).then(function () { if (form.isConnected) route(); toast('This debt has just changed. Check the new amount.'); }, function (x) { problem(form, x, o); }); return; }
      problem(form, e, o);
    });
  }
  function problem(form, e, o) {
    var box = form.querySelector('.err'); box.hidden = false; document.getElementById('toast').className = '';
    box.replaceChildren(h('div', {}, e.code === 'conflict' ? 'Someone changed this while you were editing. Load their version, then make your change again.' : e.message));
    if (e.code === 'conflict') box.append(h('button', { class: 'link', type: 'button', onclick: function () {
      call({ action: 'sync' }).then(function () { if (o && o.key) delete drafts[o.key]; if (o && o.edit) go(o.edit, true); else route(); }, function (x) { problem(form, x, o); });
    } }, 'Load their version'));
    box.scrollIntoView({ block: 'nearest' });
  }
  /* The draft for a form. A new-item draft is dropped once that item exists, or while it's being saved. */
  function draft(key, exists, make) {
    var d = drafts[key];
    if (d && (d.stale || d.sending || (d.base === 0 && exists(d.id)))) d = null;
    return d || (drafts[key] = make());
  }
  function errBox() { return h('div', { class: 'err', role: 'alert', hidden: true }); }
  document.addEventListener('input', function (ev) { var f = ev.target.form, box = f && f.querySelector('.err'); if (box && !box.querySelector('button')) box.hidden = true; });

  /* ---------- joining ---------- */
  function gate(inv, note) {
    var form = h('form', { onsubmit: function (ev) {
      ev.preventDefault();
      var i = Api.parseInvite(form.link.value);
      if (i) gate(i); else { form.querySelector('.err').hidden = false; form.querySelector('.err').textContent = 'That doesn’t look like an invite link. Copy the whole message you were sent.'; }
    } }, h('div', {}, h('label', { for: 'link' }, 'Invite link'), h('input', { id: 'link', name: 'link', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'Paste it here' })), errBox(), h('button', { class: 'btn', type: 'submit' }, 'Continue'));
    if (!inv) return show(h('div', { class: 'gate' }, h('h1', { class: 'say' }, 'Owe how much?'), h('p', {}, note || 'Split bills with friends and see who owes what. You need an invite link to get in.'), form, homeLink()));

    show(h('div', { class: 'gate' }, h('p', { class: 'brand' }, 'OweHowMuch'), h('p', {}, 'Checking your invite…')));
    Api.call(inv.dep, { action: 'hello', code: inv.code }).then(function (j) { pin(inv, j, note); }, function (e) {
      if (e.code === 'auth') return gate(null, 'This invite link no longer works. Ask whoever sent it for a new one.');
      show(h('div', { class: 'gate' }, h('p', { class: 'brand' }, 'OweHowMuch'), h('p', {}, e.message), h('button', { class: 'btn', onclick: function () { gate(inv, note); } }, 'Try again')));
    });
  }
  function homeLink() { return S && state ? h('button', { class: 'link', type: 'button', onclick: function () { go('/', true); } }, 'Stay signed in as ' + person(state.me).name) : null; }
  function pin(inv, who, note) {
    var first = null;
    var say = h('h1', { class: 'say' }, 'Hi ' + who.name), sub = h('p', {}, note || (who.hasPin ? 'Enter your 6-digit PIN.' : 'Choose a 6-digit PIN. You’ll need it if you open OweHowMuch on another device.'));
    var input = h('input', { class: 'pin', name: 'pin', type: 'password', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 6, autocomplete: who.hasPin ? 'current-password' : 'new-password', 'aria-label': '6-digit PIN' });
    var btn = h('button', { class: 'btn', type: 'submit' }, who.hasPin ? 'Open' : 'Next');
    var form = h('form', { onsubmit: function (ev) {
      ev.preventDefault();
      var v = input.value, box = form.querySelector('.err'); box.hidden = true;
      function bad(t) { box.textContent = t; box.hidden = false; input.value = ''; input.focus(); }
      if (!/^\d{6}$/.test(v)) return bad('Your PIN needs to be 6 digits.');
      if (!who.hasPin && first === null) { first = v; input.value = ''; sub.textContent = 'Enter it once more to check.'; btn.textContent = 'Set PIN'; return input.focus(); }
      if (!who.hasPin && first !== v) { first = null; sub.textContent = 'Choose a 6-digit PIN.'; btn.textContent = 'Next'; return bad('Those two didn’t match. Start again.'); }
      btn.disabled = true; btn.textContent = 'Opening…';
      Api.call(inv.dep, { action: 'join', code: inv.code, pin: v }).then(function (j) {
        S = { dep: inv.dep, code: inv.code, token: j.token }; state = null; drafts = {}; links = {};
        Api.set('session', S); take(j);
        if (standalone) go('/', true); else { wantInstall = true; go('i=' + inv.dep + '.' + inv.code, true); }
      }, function (e) {
        btn.disabled = false; btn.textContent = 'Open';
        if (e.code === 'auth') return gate(null, 'This invite link no longer works. Ask whoever sent it for a new one.');
        if (e.code === 'locked') return bad('Too many wrong tries. Try again after ' + new Date(e.retryAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) + '.');
        // A reply can get lost after the PIN was set, so from here on treat it as set.
        if (!who.hasPin) { who = { name: who.name, hasPin: true }; sub.textContent = 'Enter your 6-digit PIN.'; }
        bad(e.code === 'pin' ? 'That PIN isn’t right. ' + e.left + (e.left === 1 ? ' try' : ' tries') + ' left.' : e.message);
      });
    } }, input, errBox(), btn);
    show(h('div', { class: 'gate' }, h('p', { class: 'brand' }, 'OweHowMuch'), say, sub, form, homeLink()));
    input.focus();
  }
  function install() {
    var steps, btn = null;
    if (inApp) steps = ['Open this page in ' + (isIOS ? 'Safari' : 'Chrome') + ', using the menu in the corner. Your invite link works there too.', 'Then follow the steps to add it to your home screen.'];
    else if (isIOS) steps = ['Tap the Share button. It may be inside the … menu.', 'Choose Add to Home Screen.', 'Open it from the new icon and enter your PIN once more.'];
    else if (installEvent) { steps = null; btn = h('button', { class: 'btn', onclick: function () { var ev = installEvent; installEvent = null; ev.prompt(); ev.userChoice.then(function (r) { if (r.outcome === 'accepted') { wantInstall = false; go('/', true); } else route(); }); } }, 'Install'); }
    else if (isAndroid) steps = ['Tap the ⋮ menu in your browser.', 'Choose Install app or Add to Home screen.'];
    else steps = ['On your phone, open this same invite link to add it to your home screen.'];
    show(h('div', { class: 'gate' }, h('p', { class: 'brand' }, 'OweHowMuch'), h('h1', { class: 'say' }, 'Keep it one tap away'),
      steps ? h('ol', {}, steps.map(function (s) { return h('li', {}, s); })) : h('p', {}, 'Install it so it opens like any other app.'), btn,
      h('button', { class: 'btn' + (btn ? ' line' : ''), onclick: function () { wantInstall = false; go('/', true); } }, btn ? 'Not now' : 'Carry on here')));
  }

  /* ---------- home ---------- */
  function money(byCur, sign) { return Object.keys(byCur).sort().filter(function (c) { return byCur[c] * sign > 0; }).map(function (c) { return Core.format(Math.abs(byCur[c]), c); }); }
  function bolds(list) { var out = []; list.forEach(function (t, i) { if (i) out.push(i === list.length - 1 ? ' and ' : ', '); out.push(h('b', {}, t)); }); return out; }
  function sentence(byCur, open) { // open: you still have debts that happen to cancel out
    var owed = money(byCur, 1), owe = money(byCur, -1);
    if (!owed.length && !owe.length) return [open ? 'You owe as much as you’re owed.' : 'You’re all square.'];
    if (!owe.length) return ['You’re owed ', bolds(owed), '.'];
    if (!owed.length) return ['You owe ', bolds(owe), '.'];
    return ['You’re owed ', bolds(owed), ' and you owe ', bolds(owe), '.'];
  }
  function mine(expenses) { var b = Core.balances(expenses), o = {}; Object.keys(b).forEach(function (c) { o[c] = b[c][state.me] || 0; }); return o; }
  function debtText(d) { return d.to === state.me ? name(d.from) + ' owes you ' : d.from === state.me ? 'You owe ' + name(d.to) + ' ' : name(d.from) + ' owes ' + name(d.to) + ' '; }
  function mineOpen(expenses) { return Core.debts(expenses).some(function (d) { return d.from === state.me || d.to === state.me; }); }
  function netLabel(byCur, open) {
    var owed = money(byCur, 1), owe = money(byCur, -1);
    if (!owed.length && !owe.length) return h('span', { class: 'small' }, open ? 'Evens out' : 'All square');
    return [owed.length ? h('div', {}, h('span', { class: 'small' }, 'You’re owed '), h('div', { class: 'amt owed' }, owed.join(' + '))) : null, owe.length ? h('div', {}, h('span', { class: 'small' }, 'You owe '), h('div', { class: 'amt owe' }, owe.join(' + '))) : null];
  }
  /* What's between you and each person, added up over your groups. Each group is simplified on its own, as that's where it gets settled. */
  function myDebts() {
    var net = {};
    state.groups.forEach(function (g) { Core.debts(inGroup(g.id)).forEach(function (d) {
      if (d.from !== state.me && d.to !== state.me) return;
      var owed = d.to === state.me, k = d.currency + ' ' + (owed ? d.from : d.to);
      net[k] = (net[k] || 0) + (owed ? d.amount : -d.amount);
    }); });
    return Object.keys(net).filter(function (k) { return net[k]; }).sort(function (a, b) { return Math.abs(net[b]) - Math.abs(net[a]); }).map(function (k) {
      var p = k.split(' '), v = net[k];
      return { from: v > 0 ? p[1] : state.me, to: v > 0 ? state.me : p[1], amount: Math.abs(v), currency: p[0] };
    });
  }
  function home() {
    var live = state.groups.filter(function (g) { return !g.archived; }), old = state.groups.filter(function (g) { return g.archived; });
    var ds = myDebts();
    function row(g) {
      var fresh = newCount(g);
      return h('li', {}, h('a', { class: 'row', href: '#/g/' + g.id }, h('span', { class: 'main' }, h('strong', {}, g.name), h('span', { class: 'small' }, listed(g.memberIds.map(function (id) { return name(id, g.memberIds[0] !== id); }))), fresh ? h('span', { class: 'new' }, fresh + ' new') : null), h('span', { class: 'end' }, netLabel(mine(inGroup(g.id)), mineOpen(inGroup(g.id))))));
    }
    show(h('div', { class: 'answer' },
      h('div', { class: 'bar' }, h('div', { class: 'title' }, 'OweHowMuch'), icon('sync', 'Refresh', function () { sync(true); }), icon('gear', 'Settings', function () { go('/settings'); })),
      h('h1', { class: 'say' }, sentence(mine(state.expenses), ds.length)),
      ds.length ? h('ul', { class: 'lines' }, ds.map(function (d) { return h('li', {}, debtText(d) + Core.format(d.amount, d.currency)); })) : null,
      offline ? h('p', { class: 'lines' }, 'You’re offline. This is what you last saw.') : null),
    h('section', {}, h('div', { class: 'head' }, h('h2', {}, 'Groups'), h('button', { class: 'link', onclick: function () { go('/group-new'); } }, 'New group')),
      live.length ? h('ul', { class: 'rows' }, live.map(row)) : h('p', { class: 'empty' }, 'No groups yet. Make one for a trip, a flat or your usual makan friends, then add the first bill.')),
    old.length ? h('section', {}, h('h2', {}, 'Archived'), h('ul', { class: 'rows' }, old.map(row))) : null,
    live.length ? dock('Add a bill', live.length === 1 ? '/add/' + live[0].id : '/add') : null);
  }
  function dock(text, to) { return h('div', { class: 'dock' }, h('button', { class: 'btn', onclick: function () { go(to); } }, text)); }

  /* ---------- activity ---------- */
  /* Worked out from the bills already on the phone: when each was added, and its latest change.
     Every edit in between is in the bill's own History. */
  function events(g) {
    var out = [{ at: g.createdAt, by: g.createdBy, text: 'made this group' }];
    if (g.version > 1) out.push({ at: g.updatedAt, by: g.updatedBy, text: 'updated the group' });
    inGroup(g.id).forEach(function (e) {
      var pay = e.type === 'settlement', what = pay ? name(Object.keys(e.payers)[0], true) + ' paying ' + name(Object.keys(e.shares)[0], true) : e.description;
      out.push({ at: e.createdAt, by: e.createdBy, bill: e, text: (pay ? 'recorded ' : 'added ') + what });
      if (e.version > 1) out.push({ at: e.updatedAt, by: e.updatedBy, bill: e, text: (e.deleted ? 'deleted ' : 'updated ') + what });
    });
    return out.sort(function (a, b) { return b.at - a.at; });
  }
  /* The time up to which this phone has seen a group's activity. A group's first appearance counts as seen. */
  function seenUpTo(g, mark) {
    var all = Api.get('seen'); if (!all || all.me !== state.me) all = { me: state.me, groups: {} };
    if (mark || !(g.id in all.groups)) { all.groups[g.id] = events(g)[0].at; Api.set('seen', all); }
    return all.groups[g.id];
  }
  function isNew(ev, since) { return ev.at > since && ev.by !== state.me; }
  function newCount(g) { var since = seenUpTo(g); return events(g).filter(function (ev) { return isNew(ev, since); }).length; }
  var since = {};
  function activityPage(g, keep) {
    if (!keep || !(g.id in since)) since[g.id] = seenUpTo(g); // new marks stay put while you're reading
    var last = null, list = h('ul', { class: 'rows' });
    events(g).forEach(function (ev) {
      var d = new Date(ev.at), day = niceDate(d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2));
      if (day !== last) { list.append(h('li', { class: 'day' }, day)); last = day; }
      var inside = [h('span', { class: 'main' }, h('span', {}, name(ev.by) + ' ' + ev.text), h('div', { class: 'small' }, d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), isNew(ev, since[g.id]) ? h('span', { class: 'new' }, 'New') : null)),
        ev.bill ? h('span', { class: 'end amt' }, Core.format(ev.bill.amount, ev.bill.currency)) : null];
      list.append(h('li', {}, ev.bill ? h('a', { class: 'row', href: '#/b/' + ev.bill.id }, inside) : h('div', { class: 'row' }, inside)));
    });
    show(topBar(g.name + ' activity', '/g/' + g.id), h('section', {}, list));
    seenUpTo(g, true);
  }

  /* ---------- another currency ---------- */
  /* Converting only changes what's shown. Every debt stays in the group's own currency. */
  function newApi() { return state.api >= 2; } // a backend from before converting and categories
  function sym(c) { return Core.CURRENCIES[c][1]; }
  function rateText(cur, to, rate) { // 3.2 reads as 3.20, like money
    var dp = (String(rate).split('.')[1] || '').length;
    return sym(to) + '1 = ' + sym(cur) + (dp === 1 ? rate + '0' : rate);
  }
  function inOther(g, amount) { // in the group's chosen currency, or '' if it hasn't one
    var v = g.convert ? Core.convert(amount, g.currency, g.convert.to, g.convert.rate) : null;
    return v ? Core.format(v, g.convert.to) : ''; // too big, or less than a cent: show the group's own
  }
  function origText(e) { return Core.format(e.orig.amount, e.orig.currency) + ' at ' + rateText(e.currency, e.orig.currency, e.orig.rate); }
  function ratePage(g) {
    var key = location.hash, cur = g.currency, on = g.convert, was = JSON.stringify(on || null), had = drafts[key];
    if (had && !had.sending && had.base !== g.version) { if (had.was === was) had.base = g.version; else had.stale = true; } // the group moved on: only a new rate makes the draft old
    var d = draft(key, function () { return false; }, function () { return { base: g.version, was: was, to: on ? on.to : cur === 'SGD' ? 'MYR' : 'SGD', rate: on ? on.rate : '' }; });
    var one = h('span'), rate = h('input', { id: 'rate', value: d.rate, inputmode: 'decimal', autocomplete: 'off', placeholder: '0.00', oninput: function (ev) { d.rate = ev.target.value; tell(); } }), eg = h('p', { class: 'small', 'aria-live': 'polite' });
    function tell(note) {
      one.textContent = sym(d.to) + '1 = ' + sym(cur); rate.className = rate.value.length > 6 ? 'long' : '';
      var hundred = 100 * Math.pow(10, Core.CURRENCIES[cur][0]), v = Core.convert(hundred, cur, d.to, d.rate);
      eg.textContent = note || (v ? Core.format(hundred, cur) + ' shows as ' + Core.format(v, d.to) + '.' : 'How many ' + sym(cur) + ' you get for ' + sym(d.to) + '1.');
    }
    function save_(ev, convert, say) {
      var gr = { id: g.id, name: g.name, currency: cur, memberIds: g.memberIds, convert: convert }, print = JSON.stringify(gr);
      if (d.print !== print) { d.print = print; d.op = Api.newId(); }
      save(form, { action: 'saveGroup', group: gr, baseVersion: d.base, opId: d.op }, { key: key, d: d, edit: '/rate/' + g.id, say: say, to: function () { return '/g/' + g.id; } });
    }
    var form = h('form', { novalidate: true, onsubmit: function (ev) {
      ev.preventDefault();
      var r = Core.cleanRate(d.rate);
      if (!r) return problem(form, { code: 'invalid', message: 'Type the rate as a number, like 3.2.' });
      save_(ev, { to: d.to, rate: r }, 'Now showing ' + d.to);
    } },
      h('p', {}, 'See who owes what in another currency. Everyone in ' + g.name + ' gets the same rate, and the bills themselves stay in ' + cur + '.'),
      h('div', {}, h('label', { for: 'to' }, 'Show amounts in'), h('select', { id: 'to', onchange: function (ev) { d.to = ev.target.value; d.rate = rate.value = ''; tell(); } }, Object.keys(Core.CURRENCIES).filter(function (c) { return c !== cur; }).map(function (c) { var o = h('option', { value: c }, c + ' (' + sym(c) + ')'); o.selected = c === d.to; return o; }))),
      h('div', {}, h('label', { for: 'rate' }, 'Exchange rate'), h('div', { class: 'money' }, one, rate), eg,
        h('button', { class: 'link', type: 'button', onclick: function (ev) {
          var b = ev.target, to = d.to, typed = d.rate; b.disabled = true; b.textContent = 'Asking Google…';
          call({ action: 'rates' }).then(function (j) {
            if (d.to !== to || d.rate !== typed || !form.isConnected) return; // they've moved on
            var v = j.rates[cur] / j.rates[to];
            if (!(v > 0)) return tell('Google has no rate for this right now. Type one in.');
            d.rate = rate.value = String(+v.toPrecision(4)).indexOf('e') < 0 ? String(+v.toPrecision(4)) : v.toFixed(8); tell();
            if (document.activeElement === rate) rate.select(); // already in the box: typing replaces it, not adds to it
            eg.textContent += ' Cards and money changers will differ a little.';
          }, function (x) { if (x.code !== 'auth') tell(x.message); }).finally(function () { b.disabled = false; b.textContent = 'Use Google’s rate'; });
        } }, 'Use Google’s rate')),
      errBox(), h('button', { class: 'btn', type: 'submit' }, 'Save rate'),
      on ? h('button', { class: 'btn line', type: 'button', onclick: function (ev) { save_(ev, null, 'Back to ' + cur); } }, 'Stop converting') : null);
    show(topBar('Convert ' + cur, '/g/' + g.id), form); tell();
  }

  /* ---------- spending ---------- */
  var spendMine = true;
  function spendingPage(g) {
    var rows = Cats.totals(inGroup(g.id), spendMine ? state.me : null), total = rows.reduce(function (t, r) { return t + r.amount; }, 0), top = rows.length ? rows[0].amount : 0;
    show(topBar(g.name + ' spending', '/g/' + g.id),
      h('section', { class: 'first' }, seg('Whose spending?', 'whose', [['me', 'My share'], ['all', 'Everyone']], spendMine ? 'me' : 'all', function (v) { spendMine = v === 'me'; spendingPage(g); var el = app.querySelector('[name=whose]:checked'); if (el) el.focus(); }),
        h('p', { class: 'total' }, h('strong', {}, Core.format(total, g.currency)), g.convert && total ? h('span', { class: 'small' }, inOther(g, total)) : null)),
      h('section', {}, !rows.length ? h('p', { class: 'empty' }, spendMine ? 'You’re not on any bills here yet.' : 'No bills yet.') : h('ul', { class: 'rows' }, rows.map(function (r) {
        var bar = h('i', {}); bar.style.width = Math.max(1, r.amount / top * 100) + '%';
        return h('li', {}, h('details', {}, h('summary', { class: 'spend' }, badge(r.cat), h('span', { class: 'main' }, Core.CATEGORIES[r.cat]), h('span', { class: 'small' }, Math.round(r.amount / total * 100) + '%'), h('span', { class: 'amt' }, Core.format(r.amount, g.currency)), h('span', { class: 'track', 'aria-hidden': 'true' }, bar)),
          h('ul', { class: 'inner' }, r.bills.map(function (e) { return h('li', {}, h('a', { class: 'row', href: '#/b/' + e.id }, h('span', { class: 'main' }, e.description), h('span', { class: 'amt' }, Core.format(spendMine ? e.shares[state.me] : e.amount, e.currency)))); }))));
      }))));
  }
  function seg(legend, nm, opts, now, pick) {
    return h('fieldset', {}, h('legend', { class: 'sr' }, legend), h('div', { class: 'seg' }, opts.map(function (o) { return h('label', {}, h('input', { type: 'radio', name: nm, value: o[0], checked: o[0] === now, onchange: function () { pick(o[0]); } }), h('span', {}, o[1])); })));
  }

  var CAT_ICON = {
    food: 'M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 3c-2 1-3 3.500-3 6.500V13h3m0-10v18', groceries: 'M4 10h16l-1.600 9H5.600zM8 10l3-6M16 10l-3-6',
    transport: 'M5 11l1.500-5h11L19 11M3 11h18v6H3zM5.500 17v2.500M18.500 17v2.500M6.500 14h1.500M16 14h1.500', stay: 'M3 6v13M3 16h18v3M21 16v-3a3 3 0 0 0-3-3h-8v6M6.500 12h.01',
    fun: 'M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4zM14 10v4', shopping: 'M6 8h12l1 12H5zM9 8a3 3 0 0 1 6 0',
    health: 'M12 20s-7-4.500-7-10a4 4 0 0 1 7-2.500A4 4 0 0 1 19 10c0 5.500-7 10-7 10z', home: 'M4 11l8-7 8 7M6 10v10h12V10M10 20v-5h4v5',
    other: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', pay: 'M4 9h15l-4-4M20 15H5l4 4'
  };
  function badge(c) { return h('span', { class: 'badge' }, h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, h('path', { d: CAT_ICON[c] }))); }

  /* ---------- group ---------- */
  function billRow(e) {
    var pays = Object.keys(e.payers), sub, end, my = (e.payers[state.me] || 0) - (e.shares[state.me] || 0);
    if (e.type === 'settlement') {
      return h('li', { class: e.deleted ? 'gone' : '' }, h('a', { class: 'row', href: '#/b/' + e.id }, badge('pay'), h('span', { class: 'main' }, h('strong', {}, name(pays[0]) + ' paid ' + name(Object.keys(e.shares)[0], true)), h('span', { class: 'small' }, e.deleted ? 'Deleted' : 'Settling up')), h('span', { class: 'end amt' }, Core.format(e.amount, e.currency))));
    }
    sub = listed(pays.map(function (p) { return name(p); })) + ' paid ' + Core.format(e.amount, e.currency);
    end = e.deleted ? h('span', { class: 'small' }, 'Deleted') : !e.shares[state.me] && !e.payers[state.me] ? h('span', { class: 'small' }, 'Not yours') : my === 0 ? h('span', { class: 'small' }, 'Even') :
      [h('div', { class: 'small' }, my > 0 ? 'You lent' : 'You borrowed'), h('div', { class: 'amt ' + (my > 0 ? 'owed' : 'owe') }, Core.format(Math.abs(my), e.currency))];
    return h('li', { class: e.deleted ? 'gone' : '' }, h('a', { class: 'row', href: '#/b/' + e.id }, badge(Cats.of(e)), h('span', { class: 'main' }, h('strong', {}, e.description), h('span', { class: 'small' }, sub)), h('span', { class: 'end' }, end)));
  }
  var openOthers = {};
  function groupPage(g, showDeleted) {
    var fresh = newCount(g), all = inGroup(g.id), ds = Core.debts(all), gone = all.filter(function (e) { return e.deleted; }).length, last = null, list = h('ul', { class: 'rows' });
    var isMine = function (d) { return d.from === state.me || d.to === state.me; }, yours = ds.filter(isMine), others = ds.filter(function (d) { return !isMine(d); });
    function debtRow(d) {
      var other = inOther(g, d.amount), own = Core.format(d.amount, d.currency);
      return h('li', { class: 'row' }, h('span', { class: 'main' }, h('div', {}, debtText(d).trim()), h('span', { class: 'amt big' }, other || own), other ? h('span', { class: 'small' }, ' ' + own) : null),
        g.archived ? null : h('button', { class: 'btn line mini', 'aria-label': 'Settle up: ' + debtText(d) + own, onclick: function () { go('/settle/' + g.id + '/' + d.from + '/' + d.to + '/' + d.currency); } }, 'Settle up'));
    }
    // Added up from the rows below, each rounded to a cent, so the two always agree.
    var mineOther = g.convert && yours.every(function (d) { return inOther(g, d.amount); }) ? yours.reduce(function (t, d) { var v = Core.convert(d.amount, g.currency, g.convert.to, g.convert.rate); return t + (d.to === state.me ? v : -v); }, 0) : 0;
    all.filter(function (e) { return showDeleted || !e.deleted; }).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : b.createdAt - a.createdAt; }).forEach(function (e) {
      if (e.date !== last) { list.append(h('li', { class: 'day' }, niceDate(e.date))); last = e.date; }
      list.append(billRow(e));
    });
    show(h('div', { class: 'answer' },
      h('div', { class: 'bar' }, back('/'), h('div', { class: 'title' }, g.name), icon('sync', 'Refresh', function () { sync(true); }), icon('edit', 'Edit group', function () { go('/group-edit/' + g.id); })),
      h('h1', { class: 'say' }, sentence(mine(all), mineOpen(all))), mineOther ? h('p', { class: 'lines' }, 'That’s ' + Core.format(Math.abs(mineOther), g.convert.to) + ' at ' + rateText(g.currency, g.convert.to, g.convert.rate) + '.') : null, g.archived ? h('p', { class: 'lines' }, 'This group is archived, so its bills can’t change.') : null),
    h('nav', { class: 'tabs', 'aria-label': g.name }, h('a', { href: '#/activity/' + g.id }, 'Activity', fresh ? h('span', { class: 'new' }, fresh + ' new') : null),
      all.length && Cats.totals(all).length ? h('a', { href: '#/spending/' + g.id }, 'Spending') : null, newApi() && !g.archived ? h('a', { href: '#/rate/' + g.id }, g.convert ? 'Change rate' : 'Convert') : null),
    ds.length ? h('section', {}, h('div', { class: 'head' }, h('h2', {}, 'Who pays who'), h('a', { class: 'link', href: '#/share/' + g.id }, 'Share')), h('p', { class: 'small' }, 'The fewest payments that clear everyone.'),
      yours.length ? h('ul', { class: 'rows' }, yours.map(debtRow)) : null,
      others.length ? (yours.length ? h('details', { class: 'more', open: !!openOthers[g.id], ontoggle: function (ev) { openOthers[g.id] = ev.target.open; } }, h('summary', { class: 'link' }, others.length === 1 ? '1 payment between others' : others.length + ' payments between others'), h('ul', { class: 'rows' }, others.map(debtRow))) : h('ul', { class: 'rows' }, others.map(debtRow))) : null) : null,
    h('section', {}, h('div', { class: 'head' }, h('h2', {}, 'Bills'), gone ? h('button', { class: 'link', onclick: function () { groupPage(g, !showDeleted); } }, showDeleted ? 'Hide deleted' : 'Show deleted') : null),
      list.children.length ? list : h('p', { class: 'empty' }, 'Nothing here yet. Add the first bill and everyone in the group will see it.')),
    g.archived ? null : dock('Add a bill', '/add/' + g.id));
  }

  /* ---------- share ---------- */
  var shareOwn = {}; // groups being shared in their own currency, not the converted one
  function sharePage(g, keep) {
    if (!keep) sync(); // send the latest, not what this phone last saw
    var who = function (id) { return person(id).name; }; // real names: 'You' means nothing in a group chat
    var other = g.convert && !shareOwn[g.id];
    var info = { title: g.name, when: when(Date.now()), rate: other ? rateText(g.currency, g.convert.to, g.convert.rate) : '', debts: Core.debts(inGroup(g.id)).map(function (d) { return { fromId: d.from, from: who(d.from), to: who(d.to), amount: other && inOther(g, d.amount) || Core.format(d.amount, d.currency) }; }) };
    var words = Share.text(info), pic = h('img', { class: 'pic', alt: words }), send = h('button', { class: 'btn', disabled: true }, 'Share picture');
    show(topBar('Share ' + g.name, '/g/' + g.id), h('section', { class: 'stack first' },
      offline ? h('p', { class: 'err' }, 'You’re offline, so this may be out of date.') : null,
      g.convert ? seg('Which currency?', 'cur', [['other', 'In ' + g.convert.to], ['own', 'In ' + g.currency]], other ? 'other' : 'own', function (v) { shareOwn[g.id] = v === 'own'; sharePage(g, true); var el = app.querySelector('[name=cur]:checked'); if (el) el.focus(); }) : null, pic, send,
      h('button', { class: 'btn line', onclick: function () { copy(words, 'Copied. Paste it in your chat.'); } }, 'Copy as text')));
    Share.picture(info).then(function (p) {
      pic.src = p.url; send.disabled = false;
      var can = false; try { can = !!navigator.canShare && navigator.canShare({ files: [p.file] }); } catch (x) {}
      if (!can) send.textContent = 'Save picture';
      send.onclick = function () {
        if (can) return navigator.share({ files: [p.file] }).catch(function (x) { if (x.name !== 'AbortError') toast('Couldn’t share it. Press and hold the picture to save it.'); });
        var a = h('a', { href: URL.createObjectURL(p.file), download: g.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() + ' owes.png' }); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
      };
    }, function () { pic.remove(); send.remove(); toast('Couldn’t draw the picture. Copy the text instead.'); });
  }

  /* ---------- one bill ---------- */
  /* What an edit changed, in words, from the versions either side of it. */
  function changes(was, now) {
    var out = [], same = function (a, b) { return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(function (k) { return a[k] === b[k]; }); };
    var payers = function (r) { return listed(Object.keys(r.payers).map(function (p) { return name(p); })); };
    if (was.description !== now.description) out.push('Name: ' + was.description + ' → ' + now.description);
    if (was.amount !== now.amount) out.push('Amount: ' + Core.format(was.amount, was.currency) + ' → ' + Core.format(now.amount, now.currency));
    if (was.date !== now.date) out.push('Date: ' + niceDate(was.date) + ' → ' + niceDate(now.date));
    if (payers(was) !== payers(now)) out.push('Paid by: ' + payers(was) + ' → ' + payers(now));
    if (was.splitType !== now.splitType || !same(was.splitInput, now.splitInput)) {
      var ids = Object.keys(Object.assign({}, was.shares, now.shares)).filter(function (p) { return was.shares[p] !== now.shares[p]; });
      ids.forEach(function (p) { out.push(name(p) + (p === state.me ? 'r' : '’s') + ' share: ' + Core.format(was.shares[p] || 0, was.currency) + ' → ' + Core.format(now.shares[p] || 0, now.currency)); });
      if (!ids.length) out.push('Split method changed, same amounts');
    }
    if (Cats.of(was) !== Cats.of(now) && (was.category || now.category)) out.push('Category: ' + Core.CATEGORIES[Cats.of(was)] + ' → ' + Core.CATEGORIES[Cats.of(now)]);
    if (was.note !== now.note) out.push(now.note ? 'Note: ' + now.note : 'Note removed');
    return out;
  }
  function billPage(e) {
    var g = group(e.groupId), settle = e.type === 'settlement', hist = h('div');
    var kinds = { equal: 'Split equally', exact: 'Split by amount', percent: 'Split by percentage', shares: 'Split by shares' };
    var form = h('form', { onsubmit: function (ev) {
      ev.preventDefault();
      form.op = form.op || Api.newId();
      save(form, { action: 'deleteExpense', id: e.id, deleted: !e.deleted, baseVersion: e.version, opId: form.op }, { say: e.deleted ? 'Restored' : 'Deleted', to: function () { return '/g/' + g.id; } });
    } }, errBox(), g.archived ? null : h('button', { class: 'btn line' + (e.deleted ? '' : ' danger'), type: 'submit' }, e.deleted ? 'Restore' + (settle ? ' payment' : ' bill') : 'Delete' + (settle ? ' payment' : ' bill')));
    show(h('div', { class: 'answer' },
      h('div', { class: 'bar' }, back('/g/' + g.id), h('div', { class: 'title' }, g.name), e.deleted || g.archived ? null : icon('edit', 'Edit', function () { go('/edit/' + e.id); })),
      h('h1', { class: 'say' }, settle ? [name(Object.keys(e.payers)[0]) + ' paid ' + name(Object.keys(e.shares)[0], true) + ' ', h('b', {}, Core.format(e.amount, e.currency)), '.'] : [e.description + ', ', h('b', {}, Core.format(e.amount, e.currency))]),
      h('p', { class: 'lines' }, niceDate(e.date) + (settle ? '' : '. ' + listed(Object.keys(e.payers).map(function (p) { return name(p); })) + ' paid. ' + Core.CATEGORIES[Cats.of(e)] + '.') + (e.deleted ? ' Deleted.' : '')), e.orig ? h('p', { class: 'lines' }, (settle ? 'Paid as ' : 'Charged as ') + origText(e) + '.') : null),
    settle ? null : h('section', {}, h('h2', {}, kinds[e.splitType]), h('ul', { class: 'rows' }, Object.keys(e.shares).map(function (p) { return h('li', { class: 'row' }, h('span', { class: 'main' }, name(p)), h('span', { class: 'amt' }, Core.format(e.shares[p], e.currency))); }))),
    e.note ? h('section', {}, h('h2', {}, 'Note'), h('p', {}, e.note)) : null,
    h('section', {}, h('h2', {}, 'History'),
      h('p', {}, 'Added by ' + name(e.createdBy, true) + ', ' + when(e.createdAt)),
      e.version > 1 ? h('p', {}, (e.deleted ? 'Deleted by ' : 'Last updated by ') + name(e.updatedBy, true) + ', ' + when(e.updatedAt)) : null, hist, e.version < 2 ? null : h('button', { class: 'link', onclick: function (ev) {
      var b = ev.target; b.disabled = true; b.textContent = 'Loading…';
      call({ action: 'history', id: e.id }).then(function (j) {
        b.remove();
        hist.replaceChildren(h('ul', { class: 'rows' }, j.items.map(function (i, n) {
          var word = { created: 'added', edited: 'changed', deleted: 'deleted', restored: 'restored' }[i.action] || 'changed';
          return h('li', { class: 'row' }, h('span', { class: 'main' }, name(i.by) + ' ' + word + ' this', h('div', { class: 'small' }, when(i.at)),
            i.action === 'edited' && j.items[n + 1] ? changes(j.items[n + 1].record, i.record).map(function (t) { return h('div', { class: 'small' }, t); }) : null), h('span', { class: 'amt' }, Core.format(i.record.amount, i.record.currency)));
        })));
      }, function (x) { b.disabled = false; b.textContent = 'See what changed'; toast(x.message); });
    } }, 'See what changed')), h('div', { class: 'stack' }, form));
  }

  /* ---------- add or edit a bill ---------- */
  function pickGroup() {
    show(topBar('Which group?', '/'), h('section', {}, h('ul', { class: 'rows' }, state.groups.filter(function (g) { return !g.archived; }).map(function (g) { return h('li', {}, h('button', { class: 'row', onclick: function () { go('/add/' + g.id, true); } }, h('strong', {}, g.name))); }))));
  }
  function topBar(title, to) { return h('div', { class: 'top' }, h('div', { class: 'bar' }, back(to), h('h1', { class: 'title' }, title))); }
  function options(ids, sel) { return ids.map(function (id) { var o = h('option', { value: id }, name(id)); if (id === sel) o.selected = true; return o; }); }

  function billForm(g, e) {
    var key = location.hash, cur = g.currency, multi = e && Object.keys(e.payers).length > 1;
    var ids = g.memberIds.slice(); if (e) Object.keys(e.splitInput).concat(Object.keys(e.payers)).forEach(function (p) { if (ids.indexOf(p) < 0) ids.push(p); });
    ids.sort(function (a, b) { return (b === state.me) - (a === state.me) || (name(a) < name(b) ? -1 : 1); });
    // The draft survives going back, a failed save or a sync. Values are kept as typed.
    var d = draft(key, bill, function () { return e ? { id: e.id, base: e.version, description: e.description, amount: Core.plain(e.amount, cur), payer: Object.keys(e.payers)[0], date: e.date, note: e.note, type: e.splitType, on: {}, val: {}, cat: e.category || '', orig: e.orig || null, other: !!e.orig, typed: e.orig ? Core.plain(e.orig.amount, e.orig.currency) : '' }
      : { id: Api.newId(), base: 0, description: '', amount: '', payer: state.me, date: today(), note: '', type: 'equal', on: {}, val: {}, cat: '', orig: null, other: false, typed: '' }; });
    // Paid in the other currency: d.typed is what they typed, d.amount what it comes to in the group's. A bill keeps the rate it was added with.
    var fx = d.orig ? { to: d.orig.currency, rate: d.orig.rate } : g.convert && !multi && newApi() ? g.convert : null;
    if (d.other && d.otherCur && (!fx || fx.to !== d.otherCur)) { d.other = false; d.typed = ''; } // the group stopped converting, or changed currency: keep what it came to
    d.otherCur = fx && fx.to;
    if (!d.ready) {
      d.ready = true;
      ids.forEach(function (p) { d.on[p] = e ? e.splitInput[p] > 0 : true; });
      if (e) ids.forEach(function (p) { var v = e.splitInput[p] || 0; d.val[p] = d.type === 'exact' ? (v ? Core.plain(v, cur) : '') : d.type === 'percent' ? Splits.pct(v) : String(v); });
    }
    if (!d.src) typed();
    function typed() { d.src = { type: d.type, val: Object.assign({}, d.val), on: Object.assign({}, d.on) }; } // someone changed the split itself
    function view(t) { var v = Splits.show(d.src, t, ids, Core.parseAmount(d.amount, cur), cur, d.id); d.type = t; d.val = v.val; d.on = v.on; drawWho(); }
    function newTotal() {
      if (d.type === 'exact' && d.src.type !== 'exact') return view('exact'); // these amounts came from a rule, so apply it to the new total
      if (d.type === 'percent' || d.type === 'shares') typed();               // these don't depend on the total: keep what's shown
      recalc();
    }
    function input() { return Splits.read(d, ids, cur, function (p) { throw { message: 'Check the number for ' + name(p, true) + '.' }; }); } // what the server is sent
    var left = h('div', { class: 'left', 'aria-live': 'polite' }), whoBox = h('div'), moneyBox = h('div'), eq = h('p', { class: 'small eq', 'aria-live': 'polite' });
    function fromOther() { var v = Core.parseAmount(d.typed, fx.to); v = v ? Core.unconvert(v, cur, fx.to, fx.rate) : null; return v ? Core.plain(v, cur) : ''; }
    function sayEq() {
      if (!fx) return;
      var a = Core.parseAmount(d.amount, cur), o = d.other ? a && Core.format(a, cur) : a && Core.convert(a, cur, fx.to, fx.rate); if (o && !d.other) o = Core.format(o, fx.to);
      eq.textContent = (o ? '= ' + o + ' at ' : 'At ') + rateText(cur, fx.to, fx.rate);
    }
    function drawMoney() {
      var c = d.other ? fx.to : cur;
      moneyBox.replaceChildren(); add(moneyBox, [h('label', { for: 'amount' }, 'How much?'),
        fx ? seg('Which currency?', 'paidin', [['own', cur], ['other', fx.to]], d.other ? 'other' : 'own', function (v) { d.other = v === 'other'; d.typed = d.other ? d.amount : ''; if (!d.other) d.amount = moneyBox.querySelector('#amount').value; else d.amount = fromOther(); drawMoney(); if (d.type === 'exact' && d.src.type !== 'exact') view('exact'); else recalc(); moneyBox.querySelector('[name=paidin]:checked').focus(); }) : null,
        h('div', { class: 'money' }, h('span', {}, sym(c)), h('input', { id: 'amount', value: d.other ? d.typed : d.amount, inputmode: Core.CURRENCIES[c][0] ? 'decimal' : 'numeric', autocomplete: 'off', placeholder: Core.plain(0, c), oninput: function (ev) { if (d.other) { d.typed = ev.target.value; d.amount = fromOther(); } else d.amount = ev.target.value; sayEq(); newTotal(); } })), fx ? eq : null]);
      sayEq();
    }
    var cat = h('select', { id: 'cat', onchange: function (ev) { d.cat = ev.target.value; } }, Object.keys(Core.CATEGORIES).map(function (c) { return h('option', { value: c }, Core.CATEGORIES[c]); }));
    function drawCat() { cat.value = d.cat || Cats.guess(d.description); }
    function recalc() {
      var amt = Core.parseAmount(d.amount, cur), inp, got = {}, msg = '';
      try {
        inp = input();
        var t = Object.keys(inp).reduce(function (s, p) { return s + inp[p]; }, 0);
        if (d.type === 'exact' && amt && t !== amt) msg = t < amt ? Core.format(amt - t, cur) + ' left to assign' : Core.format(t - amt, cur) + ' too much';
        else if (d.type === 'percent' && t !== 10000) msg = t < 10000 ? Splits.pct(10000 - t) + '% left to assign' : Splits.pct(t - 10000) + '% too much';
        else if (amt) got = Core.split(amt, d.type, inp, d.id);
      } catch (x) { msg = amt ? x.message : ''; }
      left.textContent = msg;
      whoBox.querySelectorAll('.got').forEach(function (el) { el.textContent = got[el.dataset.p] ? Core.format(got[el.dataset.p], cur) : ''; });
    }
    function drawWho() {
      whoBox.replaceChildren.apply(whoBox, ids.map(function (p) {
        var got = h('span', { class: 'got amt', 'data-p': p });
        if (d.type === 'equal') return h('div', { class: 'who' }, h('label', {}, h('input', { type: 'checkbox', checked: !!d.on[p], onchange: function (ev) { d.on[p] = ev.target.checked; typed(); recalc(); } }), name(p)), got);
        return h('div', { class: 'who' }, h('label', { for: 'v-' + p }, name(p)), d.type === 'exact' ? null : got,
          h('input', { class: 'val', id: 'v-' + p, value: d.val[p] || '', inputmode: d.type === 'shares' ? 'numeric' : 'decimal', autocomplete: 'off', placeholder: '0', oninput: function (ev) { d.val[p] = ev.target.value; typed(); recalc(); } }), d.type === 'percent' ? '%' : null);
      }));
      recalc();
    }
    var form = h('form', { novalidate: true, onsubmit: function (ev) {
      ev.preventDefault();
      var amt = Core.parseAmount(d.amount, cur), inp;
      try {
        if (!d.description.trim()) throw { message: 'Say what the bill was for.' };
        if (!amt) throw { message: (d.other ? d.typed : d.amount).trim() ? 'Check the amount. Write it like ' + Core.plain(1250, d.other ? fx.to : cur) + '.' : 'Enter the amount.' };
        if (!Core.validDate(d.date)) throw { message: 'Choose a date.' };
        inp = input(); Core.split(amt, d.type, inp, d.id);
        if (multi && amt !== e.amount) throw { message: 'Several people paid this bill, so its total can’t change here.' };
      } catch (x) { return problem(form, { code: 'invalid', message: x.message }); }
      var payers = {}; if (multi) payers = e.payers; else payers[d.payer] = amt;
      var ex = { id: d.id, groupId: g.id, type: 'expense', description: d.description.trim(), amount: amt, currency: cur, date: d.date, payers: payers, splitType: d.type, splitInput: inp, note: d.note.trim() };
      if (newApi()) { ex.category = cat.value; ex.orig = d.other ? { currency: fx.to, amount: Core.parseAmount(d.typed, fx.to), rate: fx.rate } : null; }
      // Same details, same opId: a retry can't add the bill twice. Different details need a new one.
      var print = JSON.stringify(ex); if (d.print !== print) { d.print = print; d.op = Api.newId(); }
      save(form, { action: 'saveExpense', expense: ex, baseVersion: d.base, opId: d.op }, { key: key, d: d, edit: '/edit/' + d.id, say: e ? 'Bill changed' : 'Bill added', to: function () { return e ? '/b/' + e.id : '/g/' + g.id; } });
    } },
      moneyBox,
      h('div', {}, h('label', { for: 'desc' }, 'What for?'), h('input', { id: 'desc', value: d.description, maxlength: 120, autocomplete: 'off', placeholder: 'Dinner, cab, tickets', oninput: function (ev) { d.description = ev.target.value; drawCat(); } })),
      newApi() ? h('div', {}, h('label', { for: 'cat' }, 'Category'), cat) : null,
      h('div', { class: 'two' },
        h('div', {}, h('label', { for: 'payer' }, 'Who paid?'), multi ? h('p', {}, listed(Object.keys(e.payers).map(function (p) { return name(p); }))) : h('select', { id: 'payer', onchange: function (ev) { d.payer = ev.target.value; } }, options(ids, d.payer))),
        h('div', {}, h('label', { for: 'date' }, 'When?'), h('input', { id: 'date', type: 'date', value: d.date, oninput: function (ev) { d.date = ev.target.value; } }))),
      h('fieldset', {}, h('legend', {}, 'Split how?'), h('div', { class: 'seg' }, [['equal', 'Equally'], ['exact', 'Amounts'], ['percent', 'Percent'], ['shares', 'Shares']].map(function (o) { return h('label', {}, h('input', { type: 'radio', name: 'type', value: o[0], checked: d.type === o[0], onchange: function () { view(o[0]); } }), h('span', {}, o[1])); })), left, whoBox),
      h('div', {}, h('label', { for: 'note' }, 'Note (optional)'), h('textarea', { id: 'note', rows: 2, maxlength: 500, value: d.note, oninput: function (ev) { d.note = ev.target.value; } })),
      errBox(), h('button', { class: 'btn', type: 'submit' }, e ? 'Save changes' : 'Add bill'));
    show(topBar(e ? 'Edit bill' : 'Add to ' + g.name, e ? '/b/' + e.id : '/g/' + g.id), form);
    var before = d.amount; if (d.other) d.amount = fromOther(); // the rate may have changed since this was typed
    drawMoney(); drawCat(); drawWho(); if (d.amount !== before) newTotal();
    if (!e && !d.amount) form.querySelector('#amount').focus();
  }

  /* ---------- settling up ---------- */
  function settleForm(g, e, from, to, cur) {
    var key = location.hash, owed = 0;
    if (!e) Core.debts(inGroup(g.id)).forEach(function (x) { if (x.from === from && x.to === to && x.currency === cur) owed = x.amount; });
    if (e) { from = Object.keys(e.payers)[0]; to = Object.keys(e.shares)[0]; cur = e.currency; }
    if (!e && !owed) return go('/g/' + g.id, true); // nothing left to settle
    if (!e && drafts[key] && drafts[key].owed !== owed) drafts[key].stale = true; // the debt has moved on
    var d = draft(key, bill, function () { return { id: e ? e.id : Api.newId(), base: e ? e.version : 0, owed: owed, amount: e || owed ? Core.plain(e ? e.amount : owed, cur) : '', date: e ? e.date : today(), note: e ? e.note : '' }; });
    // They may pay in the group's other currency. Paying exactly what the debt shows as clears all of it, down to the last cent.
    var whole = e ? e.amount : owed, fx = e && e.orig ? { to: e.orig.currency, rate: e.orig.rate } : g.convert && newApi() && cur === g.currency ? g.convert : null;
    if (fx && !Core.convert(whole, cur, fx.to, fx.rate)) fx = null;
    if (fx && d.otherCur !== fx.to + fx.rate) { d.otherCur = fx.to + fx.rate; d.typed = Core.plain(Core.convert(whole, cur, fx.to, fx.rate), fx.to); if (d.other === undefined) d.other = !e || !!e.orig; }
    var paidOther = function () { return !!(fx && d.other); }, moneyBox = h('div'), eq = h('p', { class: 'small eq', 'aria-live': 'polite' });
    function total() {
      if (!paidOther()) return Core.parseAmount(d.amount, cur);
      var v = Core.parseAmount(d.typed, fx.to); if (!v) return null;
      return v === Core.convert(whole, cur, fx.to, fx.rate) ? whole : Core.unconvert(v, cur, fx.to, fx.rate);
    }
    function sayEq() { var v = total(), o = v && (paidOther() ? Core.format(v, cur) : fx && Core.convert(v, cur, fx.to, fx.rate) ? Core.format(Core.convert(v, cur, fx.to, fx.rate), fx.to) : ''); eq.textContent = fx ? (o ? '= ' + o + ' at ' : 'At ') + rateText(cur, fx.to, fx.rate) : ''; }
    function drawMoney() {
      var on = paidOther(), c = on ? fx.to : cur;
      moneyBox.replaceChildren(); add(moneyBox, [h('label', { for: 'amount' }, name(from) + ' paid ' + name(to, true)),
        fx ? seg('Which currency?', 'paidin', [['other', fx.to], ['own', cur]], on ? 'other' : 'own', function (v) { d.other = v === 'other'; drawMoney(); moneyBox.querySelector('[name=paidin]:checked').focus(); }) : null,
        h('div', { class: 'money' }, h('span', {}, sym(c)), h('input', { id: 'amount', value: on ? d.typed : d.amount, inputmode: Core.CURRENCIES[c][0] ? 'decimal' : 'numeric', autocomplete: 'off', oninput: function (ev) { if (paidOther()) d.typed = ev.target.value; else d.amount = ev.target.value; sayEq(); } })), fx ? eq : null]);
      sayEq();
    }
    var form = h('form', { novalidate: true, onsubmit: function (ev) {
      ev.preventDefault();
      var amt = total();
      if (!amt) return problem(form, { code: 'invalid', message: 'Enter the amount that was paid.' });
      if (!Core.validDate(d.date)) return problem(form, { code: 'invalid', message: 'Choose a date.' });
      var ex = { id: d.id, groupId: g.id, type: 'settlement', description: 'Settling up', amount: amt, currency: cur, date: d.date, payers: {}, splitType: 'exact', splitInput: {}, note: d.note.trim() };
      ex.payers[from] = amt; ex.splitInput[to] = amt;
      if (newApi()) ex.orig = paidOther() ? { currency: fx.to, amount: Core.parseAmount(d.typed, fx.to), rate: fx.rate } : null;
      var print = JSON.stringify(ex); if (d.print !== print) { d.print = print; d.op = Api.newId(); }
      // Left out for a backend from before debts were simplified, which would compare it with a different sum.
      // owedSeen lets the server stop a second person recording the same payment.
      save(form, { action: 'saveExpense', expense: ex, baseVersion: d.base, opId: d.op, owedSeen: e || state.debts !== 'simplified' ? undefined : owed }, { key: key, d: d, edit: '/edit/' + d.id, say: 'Payment recorded', to: function () { return '/g/' + g.id; } });
    } },
      h('p', {}, 'Use this once the money has changed hands. OweHowMuch keeps the record; it doesn’t send money.'),
      moneyBox,
      h('div', {}, h('label', { for: 'date' }, 'When?'), h('input', { id: 'date', type: 'date', value: d.date, oninput: function (ev) { d.date = ev.target.value; } })),
      h('div', {}, h('label', { for: 'note' }, 'Note (optional)'), h('input', { id: 'note', value: d.note, maxlength: 500, placeholder: 'PayNow, cash', oninput: function (ev) { d.note = ev.target.value; } })),
      errBox(), h('button', { class: 'btn', type: 'submit' }, 'Record payment'));
    show(topBar(e ? 'Edit payment' : 'Settle up', e ? '/b/' + e.id : '/g/' + g.id), form); drawMoney();
  }

  /* ---------- group form ---------- */
  function groupForm(g) {
    var key = location.hash, used = g && inGroup(g.id).length > 0;
    var d = draft(key, group, function () { return g ? { id: g.id, base: g.version, name: g.name, currency: g.currency, on: g.memberIds.slice() } : { id: Api.newId(), base: 0, name: '', currency: 'SGD', on: [state.me] }; });
    var ppl = state.people.filter(function (p) { return p.active || d.on.indexOf(p.id) >= 0; }).sort(function (a, b) { return (b.id === state.me) - (a.id === state.me) || (a.name < b.name ? -1 : 1); });
    var form = h('form', { novalidate: true, onsubmit: function (ev) {
      ev.preventDefault();
      if (!d.name.trim()) return problem(form, { code: 'invalid', message: 'Give the group a name.' });
      var gr = { id: d.id, name: d.name.trim(), currency: d.currency, memberIds: d.on };
      var print = JSON.stringify(gr); if (d.print !== print) { d.print = print; d.op = Api.newId(); }
      save(form, { action: 'saveGroup', group: gr, baseVersion: d.base, opId: d.op }, { key: key, d: d, edit: '/group-edit/' + d.id, say: g ? 'Group changed' : 'Group made', to: function () { return group(d.id) ? '/g/' + d.id : '/'; } });
    } },
      h('div', {}, h('label', { for: 'gname' }, 'Name'), h('input', { id: 'gname', value: d.name, maxlength: 60, autocomplete: 'off', placeholder: 'JB weekend', oninput: function (ev) { d.name = ev.target.value; } })),
      h('div', {}, h('label', { for: 'gcur' }, 'Currency'), h('select', { id: 'gcur', disabled: !!used, onchange: function (ev) { d.currency = ev.target.value; } }, Object.keys(Core.CURRENCIES).map(function (c) { var o = h('option', { value: c }, c + ' (' + Core.CURRENCIES[c][1] + ')'); o.selected = c === d.currency; return o; })), used ? h('p', { class: 'small' }, 'Fixed once a group has bills.') : null),
      h('fieldset', {}, h('legend', {}, 'Who’s in it?'), ppl.map(function (p) {
        return h('div', { class: 'who' }, h('label', {}, h('input', { type: 'checkbox', checked: d.on.indexOf(p.id) >= 0, disabled: !g && p.id === state.me, onchange: function (ev) { d.on = d.on.filter(function (x) { return x !== p.id; }); if (ev.target.checked) d.on.push(p.id); } }), name(p.id)));
      }), h('p', { class: 'small' }, amOwner() ? h('a', { href: '#/people' }, 'Add someone new') : 'Someone missing? Ask ' + ((state.people.find(function (p) { return p.role === 'owner'; }) || {}).name || 'the owner') + ' to invite them.')),
      errBox(), h('button', { class: 'btn', type: 'submit' }, g ? 'Save changes' : 'Make group'),
      g ? h('button', { class: 'btn line', type: 'button', onclick: function (ev) {
        var b = ev.target; b.disabled = true;
        call({ action: 'archiveGroup', id: g.id, archived: !g.archived, baseVersion: g.version, opId: d.arch = d.arch || Api.newId() }).then(function () { delete drafts[key]; toast(g.archived ? 'Back in your groups' : 'Archived'); go('/', true); }, function (x) { b.disabled = false; if (x.code !== 'auth') problem(form, x); });
      } }, g.archived ? 'Bring back this group' : 'Archive this group') : null);
    show(topBar(g ? 'Edit group' : 'New group', g ? '/g/' + g.id : '/'), form);
  }

  /* ---------- people (owner) and settings ---------- */
  function people() {
    var box = h('input', { id: 'pname', maxlength: 40, autocomplete: 'off', placeholder: 'Their name' }), op = null, pid = null, last = '';
    function linkFor(id) { return inviteUrl(S.dep, links[id]); }
    function msg(p) { return 'Hi ' + p.name + ', join me on OweHowMuch to split bills. This link is only for you, so don’t pass it on: ' + linkFor(p.id); }
    function act(b, body, id, done) { b.disabled = true; call(body).then(function (j) { if (j.code) links[id] = j.code; toast(done); route(); }, function (x) { b.disabled = false; toast(x.message); }); }
    var form = h('form', { onsubmit: function (ev) {
      ev.preventDefault(); var n = box.value.trim(); if (!n) return problem(form, { code: 'invalid', message: 'Type their name first.' });
      if (n !== last) { last = n; op = Api.newId(); pid = Api.newId(); }
      save(form, { action: 'addPerson', id: pid, name: n, opId: op }, { say: 'Link ready to send', got: function (j) { links[pid] = j.code; }, to: function () { return '/people'; } });
    } }, h('div', {}, h('label', { for: 'pname' }, 'Add someone'), box), errBox(), h('button', { class: 'btn', type: 'submit' }, 'Make invite link'));
    show(topBar('People', '/settings'), form, h('section', {}, h('ul', { class: 'rows' }, state.people.map(function (p) {
      var meRow = p.id === state.me;
      return h('li', {}, h('div', { class: 'row' }, h('span', { class: 'main' }, h('strong', {}, p.name), h('span', { class: 'small' }, meRow ? 'You' : !p.active ? 'Paused' : p.joined ? 'Joined' : 'Hasn’t opened their link yet')),
        meRow ? null : links[p.id] ? h('button', { class: 'btn mini', onclick: function () { share(msg(p)); } }, 'Send link') : null),
        meRow ? null : h('div', { class: 'pair' },
          h('button', { class: 'link', onclick: function (ev) { if (confirm('Make a new link for ' + p.name + '? Their old link stops working, they’re signed out everywhere and they’ll choose a new PIN. Their bills stay.')) act(ev.target, { action: 'reissue', id: p.id }, p.id, 'New link ready to send'); } }, 'New link'),
          h('button', { class: 'link', onclick: function (ev) { act(ev.target, { action: 'setActive', id: p.id, active: !p.active }, p.id, p.active ? p.name + ' can’t get in' : p.name + ' can get in again'); } }, p.active ? 'Pause' : 'Let back in')));
    }))));
  }
  function settings() {
    var out = h('button', { class: 'btn line', onclick: function () {
      if (!confirm('Sign out on this device? You’ll need your invite link and PIN to get back in.')) return;
      var old = S; forget(); Api.set('seen', null);
      Api.call(old.dep, { action: 'logout', token: old.token }).catch(function () {});
      history.replaceState(null, '', location.pathname); gate(null, 'You’re signed out.');
    } }, 'Sign out');
    show(topBar('Settings', '/'), h('section', { class: 'stack' }, h('p', {}, 'Signed in as ' + person(state.me).name + '.'),
      amOwner() ? h('button', { class: 'btn', onclick: function () { go('/people'); } }, 'Invite and manage people') : null,
      standalone ? null : h('button', { class: 'btn line', onclick: function () { wantInstall = true; go('i=' + S.dep + '.' + S.code); } }, 'Put it on your home screen'),
      h('button', { class: 'btn line', onclick: function () { copy(inviteUrl(S.dep, S.code), 'Copied. Keep it to yourself.'); } }, 'Copy my link for another device'), out,
      h('p', { class: 'small' }, (amOwner() ? 'Everything is saved in your own Google Sheet.' : 'Everything is saved in a private Google Sheet belonging to ' + ((state.people.find(function (p) { return p.role === 'owner'; }) || {}).name || 'the owner') + ', who can see all groups and bills.'))));
  }

  /* ---------- which screen ---------- */
  var lastHash = null;
  function route(err, keep) {
    var raw = location.hash.slice(1), inv = Api.parseInvite('#' + raw), y = scrollY;
    if (inv && S && isIOS && standalone) return go('/', true); // the icon can hold an older invite; the saved sign-in wins
    if (inv && !(S && S.code === inv.code && S.dep === inv.dep)) return gate(inv);
    if (!S) return gate(null);
    if (!state) {
      show(h('div', { class: 'gate' }, h('p', { class: 'brand' }, 'OweHowMuch'), h('p', {}, typeof err === 'string' ? err : 'Getting your groups…'), typeof err === 'string' ? h('button', { class: 'btn', onclick: function () { sync(); route(); } }, 'Try again') : null));
      return;
    }
    if (inv) { if (wantInstall && !standalone) return install(); return go('/', true); }
    var p = raw.split('/').slice(1), g, e;
    if (p[0] === 'g' && (g = group(p[1]))) groupPage(g);
    else if (p[0] === 'share' && (g = group(p[1]))) sharePage(g, keep === true);
    else if (p[0] === 'activity' && (g = group(p[1]))) activityPage(g, keep === true);
    else if (p[0] === 'spending' && (g = group(p[1]))) spendingPage(g);
    else if (p[0] === 'rate' && (g = group(p[1])) && !g.archived && newApi()) ratePage(g);
    else if (p[0] === 'b' && (e = bill(p[1]))) billPage(e);
    else if (p[0] === 'add' && !p[1]) pickGroup();
    else if (p[0] === 'add' && (g = group(p[1])) && !g.archived) billForm(g);
    else if (p[0] === 'edit' && (e = bill(p[1])) && !e.deleted) e.type === 'settlement' ? settleForm(group(e.groupId), e) : billForm(group(e.groupId), e);
    else if (p[0] === 'settle' && (g = group(p[1])) && p[2] && p[3] && Core.CURRENCIES[p[4]]) settleForm(g, null, p[2], p[3], p[4]);
    else if (p[0] === 'group-new') groupForm();
    else if (p[0] === 'group-edit' && (g = group(p[1]))) groupForm(g);
    else if (p[0] === 'settings') settings();
    else if (p[0] === 'people' && amOwner()) people();
    else { home(); }
    var top = app.querySelector('.title'); document.title = top && top.textContent !== 'OweHowMuch' ? top.textContent + ' | OweHowMuch' : 'OweHowMuch';
    scrollTo(0, keep === true ? y : 0);
    if (lastHash !== null && lastHash !== location.hash && !app.contains(document.activeElement)) app.focus({ preventScroll: true });
    lastHash = location.hash;
  }

  addEventListener('hashchange', function () { route(); });
  addEventListener('beforeinstallprompt', function (ev) { ev.preventDefault(); installEvent = ev; if (wantInstall && Api.parseInvite(location.hash)) route(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) sync(); });
  addEventListener('storage', function (ev) { if (ev.key === 'ohm.session' && !ours()) location.reload(); });
  addEventListener('online', function () { sync(); });
  setInterval(function () { if (!document.hidden) sync(); }, 60000);
  route(); sync();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(function (reg) { document.addEventListener('visibilitychange', function () { if (!document.hidden) reg.update().catch(function () {}); }); }).catch(function () {});
})();
