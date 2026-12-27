const test = require('node:test'), assert = require('node:assert');
const C = require('../docs/core.js');
const total = o => Object.values(o).reduce((a, b) => a + b, 0);

test('reads amounts exactly, refuses unclear ones', () => {
  const ok = { '12': 1200, '12.5': 1250, '.05': 5, '1,234.50': 123450, '0.29': 29, '1.10': 110, '4.35': 435, '10.': 1000, '007': 700 };
  for (const k in ok) assert.equal(C.parseAmount(k, 'SGD'), ok[k], k);
  for (const k of ['', '.', '12,5', '1.234', '-5', '1e3', 'abc', '1,23', '12 5', '99999999999999']) assert.equal(C.parseAmount(k, 'SGD'), null, k);
  assert.equal(C.parseAmount('1500', 'JPY'), 1500);
  assert.equal(C.parseAmount('15.5', 'JPY'), null);
  assert.equal(C.parseAmount('5', 'constructor'), null);
});
test('formats', () => {
  assert.equal(C.format(123450, 'SGD'), 'S$1,234.50');
  assert.equal(C.format(-5, 'MYR'), '−RM0.05');
  assert.equal(C.format(1234567, 'JPY'), '¥1,234,567');
  assert.equal(C.plain(5, 'SGD'), '0.05');
});
test('a hundred thousand random splits never lose or invent a cent', () => {
  let s = 7; const rnd = n => (s = (s * 48271) % 2147483647) % n;
  for (let i = 0; i < 100000; i++) {
    const n = 1 + rnd(12), amt = i % 50 ? 1 + rnd(5000000) : C.MAX_AMOUNT - rnd(1000), type = ['equal', 'percent', 'shares', 'exact'][i % 4], inp = {};
    let left = type === 'percent' ? 10000 : amt;
    for (let k = 0; k < n; k++) {
      const v = type === 'equal' ? 1 : type === 'shares' ? 1 + rnd(1000) : k === n - 1 ? left : Math.min(left, rnd(Math.ceil(left / 2) + 1));
      inp['p' + k] = v; left -= v;
    }
    const out = C.split(amt, type, inp, 'e' + i);
    assert.equal(total(out), amt);
    const w = total(inp);
    for (const p in out) {
      assert.ok(Number.isInteger(out[p]) && out[p] >= 0);
      if (type !== 'exact') { const ex = BigInt(amt) * BigInt(inp[p]) / BigInt(w); assert.ok(BigInt(out[p]) === ex || BigInt(out[p]) === ex + 1n); }
    }
  }
});
test('leftover cents are repeatable but shared round over many bills', () => {
  const inp = { a: 1, b: 1, c: 1 }, got = { a: 0, b: 0, c: 0 };
  assert.deepEqual(C.split(1000, 'equal', inp, 'x'), C.split(1000, 'equal', { c: 1, b: 1, a: 1 }, 'x'));
  for (let i = 0; i < 3000; i++) { const o = C.split(1000, 'equal', inp, 'id' + i); for (const p in o) if (o[p] === 334) got[p]++; }
  for (const p in got) assert.ok(got[p] > 700 && got[p] < 1300, JSON.stringify(got));
});
test('refuses bad splits', () => {
  for (const a of [[100, 'exact', { a: 50, b: 49 }], [100, 'percent', { a: 5000, b: 4999 }], [100, 'equal', {}], [0, 'equal', { a: 1 }], [1.5, 'equal', { a: 1 }], [100, 'exact', { a: -50, b: 150 }], [100, 'shares', { a: 1001 }], [100, 'nope', { a: 1 }], [100, 'equal', [1]]])
    assert.throws(() => C.split(...a), { code: 'invalid' });
});
const bill = (o) => ({ currency: 'SGD', deleted: false, ...o });
test('balances, debts and settling up', () => {
  const x = [bill({ payers: { a: 9000 }, shares: { a: 3000, b: 3000, c: 3000 } }), bill({ payers: { b: 2000 }, shares: { a: 1000, b: 1000 } })];
  assert.deepEqual(C.balances(x), { SGD: { a: 5000, b: -2000, c: -3000 } });
  assert.deepEqual(C.debts(x), [{ from: 'c', to: 'a', amount: 3000, currency: 'SGD' }, { from: 'b', to: 'a', amount: 2000, currency: 'SGD' }]);
  x.push(bill({ payers: { b: 2000 }, shares: { a: 2000 } }), bill({ payers: { c: 3000 }, shares: { a: 3000 } }));
  assert.deepEqual(C.debts(x), []);
  assert.deepEqual(C.balances(x).SGD, { a: 0, b: 0, c: 0 });
  x.push(bill({ deleted: true, payers: { a: 5 }, shares: { b: 5 } }), bill({ currency: 'MYR', payers: { a: 700 }, shares: { b: 700 } }));
  assert.deepEqual(C.debts(x), [{ from: 'b', to: 'a', amount: 700, currency: 'MYR' }]);
});
test('debts always agree with balances, several payers included', () => {
  let s = 99; const rnd = n => (s = (s * 48271) % 2147483647) % n, ps = ['a', 'b', 'c', 'd', 'e'], xs = [];
  for (let i = 0; i < 400; i++) {
    const amt = 1 + rnd(90000), p1 = rnd(amt + 1), a = ps[rnd(5)], b = ps[(ps.indexOf(a) + 1 + rnd(4)) % 5], inp = {};
    ps.forEach(p => { if (rnd(2)) inp[p] = 1 + rnd(9); }); inp[a] = 1;
    xs.push(bill({ payers: { [a]: p1, [b]: amt - p1 }, shares: C.split(amt, 'shares', inp, 'i' + i) }));
  }
  const net = {}; C.debts(xs).forEach(d => { net[d.from] = (net[d.from] || 0) - d.amount; net[d.to] = (net[d.to] || 0) + d.amount; });
  assert.deepEqual(ps.map(p => net[p] || 0), ps.map(p => C.balances(xs).SGD[p] || 0));
});
test('dates', () => {
  for (const d of ['2026-12-27', '2028-02-29']) assert.ok(C.validDate(d));
  for (const d of ['2026-02-29', '2026-13-01', '27/12/2026', '1999-01-01', '']) assert.ok(!C.validDate(d));
});
test('debts are the fewest payments, and paying one always leaves one fewer', () => {
  const net = o => [bill({ payers: Object.fromEntries(Object.entries(o).filter(x => x[1] > 0)), shares: Object.fromEntries(Object.entries(o).filter(x => x[1] < 0).map(([k, v]) => [k, -v])) })];
  assert.deepEqual(C.debts(net({ a: -10, b: -20, c: 20, d: 10 })).map(d => d.from + d.to + d.amount), ['bc20', 'ad10']);
  const zero = (v) => { let best = 0; const go = (i, sums) => { if (i === v.length) { if (sums.every(s => !s)) best = Math.max(best, sums.length); return; } for (let k = 0; k <= sums.length; k++) { const n = sums.slice(); n[k] = (n[k] || 0) + v[i]; go(i + 1, n); } }; go(0, []); return v.length - best; };
  let s = 3, moved = 0, tried = 0; const rnd = n => (s = (s * 48271) % 2147483647) % n;
  for (let i = 0; i < 400; i++) {
    const n = 2 + rnd(5), v = Array.from({ length: n }, () => (1 + rnd(6)) * (rnd(2) ? 1 : -1)); v.push(-v.reduce((a, b) => a + b, 0));
    const o = {}; v.forEach((x, k) => { if (x) o['p' + k] = x; });
    let xs = net(o), d = C.debts(xs);
    assert.equal(d.length, zero(Object.values(o)), JSON.stringify(o));
    while (d.length) {
      const p = d[rnd(d.length)], want = d.filter(x => x !== p); xs = xs.concat(bill({ payers: { [p.from]: p.amount }, shares: { [p.to]: p.amount } }));
      const next = C.debts(xs); assert.equal(next.length, d.length - 1); tried++; if (JSON.stringify(next) !== JSON.stringify(want)) moved++; d = next;
    }
  }
  console.log('list reshuffled after a payment in', moved, 'of', tried);
  const big = {}; for (let k = 0; k < 49; k++) big['q' + k] = k % 2 ? 7 : -7; big.z = 7; assert.ok(C.debts(net(big)).length <= 49);
});
