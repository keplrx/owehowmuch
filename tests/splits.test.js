const test = require('node:test'), assert = require('node:assert');
global.Core = require('../docs/core.js');
const S = require('../docs/splits.js'), ids = ['a', 'b', 'c'];
const src = (type, val, on = { a: true, b: true, c: true }) => ({ type, val: Object.fromEntries(ids.map((p, i) => [p, val[i] || ''])), on });
const see = (s, t, total = 4550, cur = 'SGD') => { const v = S.show(s, t, ids, total, cur, 'bill-1'); return t === 'equal' ? ids.map(p => v.on[p]) : ids.map(p => v.val[p]); };

test('uneven amounts carry to every type', () => {
  const s = src('exact', ['10', '5.50', '30']);
  assert.deepEqual(see(s, 'percent'), ['21.98', '12.09', '65.93']);
  assert.deepEqual(see(s, 'shares'), ['20', '11', '60']);
  assert.deepEqual(see(s, 'exact'), ['10', '5.50', '30']);
});
test('an even split with a leftover cent becomes 1:1:1, not 3334:3333:3333', () => {
  const v = Core.split(10000, 'equal', { a: 1, b: 1, c: 1 }, 'bill-1');
  assert.deepEqual(see(src('exact', ids.map(p => Core.plain(v[p], 'SGD'))), 'shares', 10000), ['1', '1', '1']);
});
test('people left out stay out', () => {
  for (const s of [src('exact', ['20', '', '25.50']), src('percent', ['40', '', '60']), src('shares', ['1', '0', '2']), src('equal', [], { a: true, b: false, c: true })])
    for (const t of ['equal', 'exact', 'percent', 'shares']) { const b = see(s, t)[1]; assert.ok(b === false || b === '' || b === '0', s.type + '>' + t); }
});
test('half-finished, overfull, blank, unreadable and no total yet', () => {
  assert.deepEqual(see(src('exact', ['10', '', '']), 'percent', 4000), ['25', '', '']);
  assert.deepEqual(see(src('percent', ['25', '', '']), 'exact', 4000), ['10.00', '', '']);
  assert.deepEqual(see(src('exact', ['60', '', '']), 'percent', 4000), ['150', '', '']);
  assert.deepEqual(see(src('exact', []), 'equal'), [true, true, true]);
  assert.deepEqual(see(src('exact', ['x', '10', '']), 'exact'), ['x', '10', '']);
  assert.deepEqual(see(src('percent', ['50', '30', '20']), 'exact', null), ['', '', '']);
  assert.deepEqual(see(src('percent', ['50', '30', '20']), 'shares', null), ['5', '3', '2']);
  assert.deepEqual(see(src('shares', ['1', '1', '2']), 'exact', 1000, 'JPY'), ['250', '250', '500']);
});
test('5,000 random splits: percent always totals 100, money matches or is within rounding', () => {
  let r = 5; const rnd = n => (r = (r * 48271) % 2147483647) % n;
  for (let i = 0; i < 5000; i++) {
    const a = 1 + rnd(20000), b = 1 + rnd(20000), c = 1 + rnd(20000), T = a + b + c, s = src('exact', [a, b, c].map(v => Core.plain(v, 'SGD')));
    const read = t => S.read({ type: t, ...S.show(s, t, ids, T, 'SGD', 'e' + i) }, ids, 'SGD');
    const p = read('percent'); assert.equal(p.a + p.b + p.c, 10000);
    for (const [t, slack] of [['percent', 1 + T / 10000], ['shares', 1 + T / 2000]]) {
      const got = Core.split(T, t, read(t), 'e' + i);
      [a, b, c].forEach((v, k) => assert.ok(Math.abs(got[ids[k]] - v) <= slack, `${t} ${a} ${b} ${c}`));
    }
  }
});
