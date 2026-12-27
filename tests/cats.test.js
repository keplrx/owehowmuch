const test = require('node:test'), assert = require('node:assert'), Cats = require('../docs/cats.js'), Core = require('../docs/core.js');
test('guesses a category from the name', () => {
  const want = { 'Grab from KSL': 'transport', 'Dinner': 'food', 'Zi char!': 'food', 'Escape room': 'fun', 'Hanoi Spa': 'health', 'NTUC run': 'groceries', 'Airbnb': 'stay', 'June rent': 'home', 'Parents visiting': 'other', 'Barbara': 'other', 'Spain': 'other', 'Busy day': 'other', '': 'other', 'Taxis': 'transport', 'Shopping at IKEA': 'shopping', 'Dinner then taxi': 'transport' };
  for (const [t, c] of Object.entries(want)) assert.equal(Cats.guess(t), c, t);
});
test('totals leave out payments and deleted bills, and add up', () => {
  const e = (d, amount, shares, o) => ({ description: d, amount, shares, type: 'expense', deleted: false, ...o });
  const all = [e('Dinner', 100, { a: 60, b: 40 }), e('Lunch', 50, { b: 50 }), e('Mystery', 30, { a: 30 }, { category: 'fun' }), e('Taxi', 9, { a: 9 }, { deleted: true }), e('Settling up', 99, { a: 99 }, { type: 'settlement' })];
  assert.deepEqual(Cats.totals(all).map(t => [t.cat, t.amount, t.bills.length]), [['food', 150, 2], ['fun', 30, 1]]);
  assert.deepEqual(Cats.totals(all, 'a').map(t => [t.cat, t.amount]), [['food', 60], ['fun', 30]]);
  for (const c of Cats.totals(all)) assert.ok(Core.CATEGORIES[c.cat]);
});
