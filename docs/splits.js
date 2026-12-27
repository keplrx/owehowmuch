/* Moves a split between Equally, Amounts, Percent and Shares without losing it.
   The form keeps `src`: the last split someone actually typed, as {type, val:{id:text}, on:{id:bool}}.
   Every other view is worked out from src, so looking around changes nothing and going back restores it exactly. */
var Splits = (function () {
  'use strict';
  function pct(bp) { return bp ? Core.plain(bp, 'SGD').replace(/\.?0+$/, '') : ''; } // 3333 -> "33.33"
  function sum(o) { return Object.keys(o).reduce(function (t, p) { return t + o[p]; }, 0); }

  /* Text -> whole numbers, as Core.split wants them. bad(id) is called for anything unreadable. */
  function read(s, ids, cur, bad) {
    var out = {};
    ids.forEach(function (p) {
      if (s.type === 'equal') { if (s.on[p]) out[p] = 1; return; }
      var t = String(s.val[p] || '').trim(), v;
      if (!t) return;
      v = s.type === 'exact' ? Core.parseAmount(t, cur) : s.type === 'percent' ? Core.parseAmount(t, 'SGD') : /^\d{1,4}$/.test(t) ? +t : null;
      if (v === null) { if (bad) bad(p); return; }
      if (v) out[p] = v;
    });
    return out;
  }
  function attempt(total, type, input, id) { try { return Core.split(total, type, input, id); } catch (e) { return null; } }

  /* Amounts for a split. Half-finished ones stay half-finished: 60% assigned gives 60% of the money. */
  function amounts(type, n, total, id) {
    if (type === 'exact') return n;
    if (!total || !Object.keys(n).length) return {};
    if (type === 'percent') {
      var t = sum(n), out = {};
      if (t < 10000) { // the unassigned part gets a pretend person, then is dropped
        var all = Object.assign({}, n); all['~'] = 10000 - t;
        out = attempt(total, 'percent', all, id) || {}; delete out['~'];
        return out;
      }
      if (t > 10000) { Object.keys(n).forEach(function (p) { out[p] = Math.round(total * n[p] / 10000); }); return out; }
    }
    return attempt(total, type, n, id) || {};
  }

  /* Hundredths of a percent. Rounding is shared out so a complete split still makes exactly 100%. */
  function percents(n, whole) {
    var ids = Object.keys(n).sort(), out = {}, left = Math.round(10000 * Math.min(1, sum(n) / whole));
    if (sum(n) > whole) { ids.forEach(function (p) { out[p] = Math.round(10000 * n[p] / whole); }); return out; }
    ids.forEach(function (p) { out[p] = Math.floor(10000 * n[p] / whole); left -= out[p]; });
    ids.sort(function (a, b) { return (10000 * n[b]) % whole - (10000 * n[a]) % whole; });
    for (var i = 0; i < left; i++) out[ids[i % ids.length]]++;
    return out;
  }

  /* The smallest whole-number ratio that gives the same money to the cent, or the closest there is. */
  function shares(n, id) {
    var ids = Object.keys(n), total = sum(n), max = 0, best = null, miss = Infinity;
    ids.forEach(function (p) { max = Math.max(max, n[p]); });
    for (var k = 1; k <= 1000 && miss; k++) {
      var w = {}; ids.forEach(function (p) { w[p] = Math.max(1, Math.round(n[p] * k / max)); });
      var got = attempt(total, 'shares', w, id); if (!got) break;
      var off = ids.reduce(function (t, p) { return t + Math.abs(got[p] - n[p]); }, 0);
      if (off < miss) { miss = off; best = w; }
    }
    return best || {};
  }

  /* src shown as another type -> {val, on} for the form. total may be null if no amount is typed yet. */
  function show(src, type, ids, total, cur, id) {
    var n = read(src, ids, cur), some = Object.keys(n).length > 0, on = {}, val = {}, w = {};
    ids.forEach(function (p) { on[p] = some && src.type !== 'equal' ? !!n[p] : !!src.on[p]; });
    if (type === src.type) { ids.forEach(function (p) { val[p] = src.val[p] || ''; }); return { val: val, on: on }; }
    if (some && type !== 'equal') {
      if (type === 'exact') w = amounts(src.type, n, total, id);
      else if (type === 'percent') w = src.type === 'exact' ? percents(n, total || sum(n)) : percents(n, sum(n));
      else w = src.type === 'equal' ? n : shares(src.type === 'percent' && total ? amounts('percent', n, total, id) : n, id);
    }
    ids.forEach(function (p) { val[p] = !w[p] ? '' : type === 'exact' ? Core.plain(w[p], cur) : type === 'percent' ? pct(w[p]) : String(w[p]); });
    return { val: val, on: on };
  }
  return { read: read, show: show, pct: pct };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Splits;
