// GENERATED from docs/core.js by `npm run build`. Do not edit here.
/* OweHowMuch shared maths. Edit only docs/core.js; `npm run build` copies it to backend/Core.gs.
   Money is always a whole number of the currency's smallest unit. No floats. */
var Core = (function () {
  'use strict';

  // code: [decimal places, symbol]
  var CURRENCIES = {
    SGD: [2, 'S$'], MYR: [2, 'RM'], USD: [2, 'US$'], EUR: [2, '€'], GBP: [2, '£'], AUD: [2, 'A$'],
    JPY: [0, '¥'], KRW: [0, '₩'], TWD: [2, 'NT$'], CNY: [2, 'CN¥'], HKD: [2, 'HK$'],
    THB: [2, '฿'], IDR: [0, 'Rp'], VND: [0, '₫'], PHP: [2, '₱'], INR: [2, '₹']
  };
  var MAX_AMOUNT = 100000000000; // small enough that amount * weight stays exact, see mulDiv

  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function isInt(n) { return typeof n === 'number' && isFinite(n) && Math.floor(n) === n; }
  function fail(msg) { var e = new Error(msg); e.code = 'invalid'; throw e; }
  function sum(o) { return Object.keys(o).reduce(function (t, k) { return t + o[k]; }, 0); }

  /* "1,234.50" -> 123450. Returns null for anything unclear, such as "12,5" or "1.234". */
  function parseAmount(text, cur) {
    if (!has(CURRENCIES, cur)) return null;
    var dp = CURRENCIES[cur][0], s = String(text == null ? '' : text).trim();
    if (/,/.test(s)) {
      if (!/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) return null;
      s = s.replace(/,/g, '');
    }
    var m = /^(\d*)(?:\.(\d*))?$/.exec(s);
    if (!m || (!m[1] && !m[2])) return null;
    var frac = m[2] || '';
    if (frac.length > dp) return null;
    while (frac.length < dp) frac += '0';
    var digits = ((m[1] || '0') + frac).replace(/^0+(?=\d)/, '');
    if (digits.length > 12) return null;
    var n = Number(digits);
    return n <= MAX_AMOUNT ? n : null;
  }

  function plain(minor, cur) { // "1234.50", for input boxes
    var dp = CURRENCIES[cur][0], s = String(Math.abs(minor));
    while (s.length <= dp) s = '0' + s;
    return (minor < 0 ? '-' : '') + (dp ? s.slice(0, -dp) + '.' + s.slice(-dp) : s);
  }

  function format(minor, cur) { // "S$1,234.50"
    var p = plain(Math.abs(minor), cur).split('.');
    return (minor < 0 ? '−' : '') + CURRENCIES[cur][1] + p[0].replace(/\B(?=(\d{3})+$)/g, ',') + (p[1] ? '.' + p[1] : '');
  }

  function hash(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 1000003;
    return h;
  }

  /* floor(a*b/c) and the remainder, exact even when a*b would pass 2^53 (weights here total 50,000 at most). */
  function mulDiv(a, b, c) {
    var q = Math.floor(a / c), r = a % c;      // a = q*c + r
    var x = r * b;                              // r < c, so this stays small
    return [q * b + Math.floor(x / c), x % c];
  }

  /* Divide total by whole-number weights. Leftover units go to the largest remainders; ties go round the
     table from a starting point set by the expense id, so the same person isn't always a cent worse off. */
  function allocate(total, weights, seed) {
    var ids = Object.keys(weights).filter(function (k) { return weights[k] > 0; }).sort();
    var all = ids.reduce(function (t, k) { return t + weights[k]; }, 0);
    if (!all) fail('Nobody is sharing this.');
    var start = hash(String(seed || '')) % ids.length, left = total, out = {};
    var rows = ids.map(function (id, i) {
      var d = mulDiv(total, weights[id], all);
      out[id] = d[0]; left -= d[0];
      return { id: id, rem: d[1], turn: (i - start + ids.length) % ids.length };
    });
    rows.sort(function (a, b) { return b.rem - a.rem || a.turn - b.turn; });
    for (var i = 0; i < left; i++) out[rows[i].id] += 1;
    return out;
  }

  /* -> {personId: minor}, always summing exactly to total, or throws with a message fit to show. */
  function split(total, type, input, seed) {
    if (!isInt(total) || total < 1 || total > MAX_AMOUNT) fail('Enter an amount above zero.');
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Choose who is sharing this.');
    var ids = Object.keys(input), w = {};
    ids.forEach(function (id) {
      var v = input[id];
      if (!isInt(v) || v < 0) fail('Use whole, positive numbers in the split.');
      if (v > 0) w[id] = v;
    });
    ids = Object.keys(w);
    if (!ids.length) fail('Choose who is sharing this.');
    if (ids.length > 50) fail('That is too many people for one bill.');
    if (type === 'equal') { ids.forEach(function (id) { w[id] = 1; }); return allocate(total, w, seed); }
    if (type === 'exact') { if (sum(w) !== total) fail('The amounts don’t add up to the total.'); return w; }
    if (type === 'percent') { if (sum(w) !== 10000) fail('The percentages don’t add up to 100.'); return allocate(total, w, seed); }
    if (type === 'shares') {
      ids.forEach(function (id) { if (w[id] > 1000) fail('Use 1,000 shares or fewer each.'); });
      return allocate(total, w, seed);
    }
    fail('Unknown kind of split.');
  }

  /* Net per currency per person. Positive: they are owed. Negative: they owe. */
  function balances(expenses) {
    var out = {};
    expenses.forEach(function (e) {
      if (e.deleted) return;
      var c = out[e.currency] || (out[e.currency] = {});
      Object.keys(e.payers).forEach(function (p) { c[p] = (c[p] || 0) + e.payers[p]; });
      Object.keys(e.shares).forEach(function (p) { c[p] = (c[p] || 0) - e.shares[p]; });
    });
    return out;
  }

  /* Who should pay whom, in the fewest payments that clear everyone. Worked out from balances, so someone may
     pay a person they never shared a bill with. Paying any one of these leaves one fewer. -> [{from,to,amount,currency}] */
  function debts(expenses) {
    var all = balances(expenses), out = [];
    Object.keys(all).sort().forEach(function (cur) {
      var net = all[cur], ids = Object.keys(net).filter(function (p) { return net[p]; }).sort();
      circles(ids, net).forEach(function (ring) { clear(ring, net, cur, out); });
    });
    return out.sort(function (a, b) { return a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : b.amount - a.amount || (a.from + a.to < b.from + b.to ? -1 : 1); });
  }

  /* Split people into as many separate circles as possible, each of which settles up within itself. Every extra
     circle saves a payment. Tries every combination, so past 12 people it settles for one big circle. */
  function circles(ids, net) {
    var n = ids.length;
    if (!n) return [];
    if (n > 12) return [ids];
    var size = 1 << n, total = [0], best = [0], drop = [0], m, i;
    for (m = 1; m < size; m++) {
      best[m] = -1;
      for (i = 0; i < n; i++) if (m & (1 << i)) {
        var rest = m ^ (1 << i);
        total[m] = total[rest] + net[ids[i]];
        if (best[rest] > best[m]) { best[m] = best[rest]; drop[m] = i; }
      }
      if (total[m] === 0) best[m]++;
    }
    var out = [];
    for (m = size - 1; m; m ^= 1 << drop[m]) {
      if (total[m] === 0) out.push([]);
      out[out.length - 1].push(ids[drop[m]]);
    }
    return out;
  }

  /* Line up those who owe against those who are owed. Going by id, not size, means paying one leaves the others as they were. */
  function clear(ring, net, cur, out) {
    ring = ring.slice().sort();
    var owe = ring.filter(function (p) { return net[p] < 0; }), due = ring.filter(function (p) { return net[p] > 0; });
    var i = 0, j = 0, a = owe.length ? -net[owe[0]] : 0, b = due.length ? net[due[0]] : 0;
    while (i < owe.length && j < due.length) {
      var amt = Math.min(a, b);
      out.push({ from: owe[i], to: due[j], amount: amt, currency: cur });
      a -= amt; b -= amt;
      if (!a && ++i < owe.length) a = -net[owe[i]];
      if (!b && ++j < due.length) b = net[due[j]];
    }
  }

  /* A rate is kept as typed, like "3.2", meaning 1 of the other currency = 3.2 of the group's.
     Worked out with whole numbers throughout (BigInt), so there is no rounding until the last step. */
  function cleanRate(s) {
    var m = /^(\d{0,9})(?:\.(\d{0,8}))?$/.exec(String(s == null ? '' : s).trim().replace(/,(?=\d{3})/g, ''));
    if (!m) return null;
    var whole = (m[1] || '').replace(/^0+/, '') || '0', part = (m[2] || '').replace(/0+$/, '');
    return whole === '0' && !part ? null : whole + (part ? '.' + part : '');
  }
  function ratio(amount, cur, other, rate, back) {
    var r = cleanRate(rate);
    if (!r || !isInt(amount) || amount < 0) return null;
    var dot = r.indexOf('.'), dp = dot < 0 ? 0 : r.length - dot - 1, B = BigInt, ten = function (n) { return B('1' + '0'.repeat(n)); };
    var top = B(amount) * ten(CURRENCIES[back ? cur : other][0]) * (back ? B(r.replace('.', '')) : ten(dp));
    var low = ten(CURRENCIES[back ? other : cur][0]) * (back ? ten(dp) : B(r.replace('.', '')));
    var v = Number((top * B(2) + low) / (low * B(2))); // half a cent rounds up
    return v <= MAX_AMOUNT ? v : null;
  }
  function convert(amount, cur, other, rate) { return ratio(amount, cur, other, rate, false); }  // the group's currency -> the other one
  function unconvert(amount, cur, other, rate) { return ratio(amount, cur, other, rate, true); } // the other one -> the group's currency

  var CATEGORIES = { food: 'Food and drink', groceries: 'Groceries', transport: 'Transport', stay: 'Stay', fun: 'Fun', shopping: 'Shopping', health: 'Health and beauty', home: 'Home and bills', other: 'Other' };

  function validDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s));
    if (!m) return false;
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return +m[1] >= 2000 && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
  }

  return { CURRENCIES: CURRENCIES, MAX_AMOUNT: MAX_AMOUNT, parseAmount: parseAmount, plain: plain, format: format,
    split: split, balances: balances, debts: debts, validDate: validDate,
    cleanRate: cleanRate, convert: convert, unconvert: unconvert, CATEGORIES: CATEGORIES };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Core;
