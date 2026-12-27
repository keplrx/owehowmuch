const test = require('node:test'), assert = require('node:assert');
const { createMock, parseCell } = require('./gas-mock.js');
const Core = require('../docs/core.js');

const MIN = 60000;
let n = 0;
const id = (p = 'id') => p + '-' + String(++n).padStart(8, '0');
const fails = (r, code, note) => { assert.equal(r.ok, false, note || 'expected ' + code + ', got ok'); assert.equal(r.error, code, note || r.message); assert.ok(r.message && r.message.length < 200); return r; };
const good = r => { assert.equal(r.ok, true, JSON.stringify(r)); return r; };

/* An app with an owner (Nash) and friends who have all joined. */
function app(...names) {
  const m = createMock();
  m.run('setup');
  const join = (code, pin = '123456') => good(m.post({ action: 'join', code, pin }));
  const wrap = (code, r) => ({ id: r.state.me, code, token: r.token, call: (action, b = {}) => m.post({ action, token: r.token, ...b }) });
  const a = { m, nash: wrap(m.ownerCode(), join(m.ownerCode())) };
  for (const name of names) {
    const r = good(a.nash.call('addPerson', { id: id('person'), name, opId: id('op') }));
    a[name.toLowerCase()] = wrap(r.code, join(r.code));
  }
  a.group = (who, people, o = {}) => {
    const g = { id: id('group'), name: 'Trip', currency: 'SGD', memberIds: people.map(p => p.id), ...o };
    good(who.call('saveGroup', { group: g, baseVersion: 0, opId: id('op') }));
    return g;
  };
  return a;
}
const bill = (g, payer, sharers, amount = 1000, o = {}) => ({ id: id('bill'), groupId: g.id, type: 'expense', description: 'Dinner', amount, currency: g.currency, date: '2026-12-27',
  payers: { [payer.id]: amount }, splitType: 'equal', splitInput: Object.fromEntries(sharers.map(p => [p.id, 1])), note: '', ...o });
const save = (who, expense, baseVersion = 0, opId = id('op')) => who.call('saveExpense', { expense, baseVersion, opId });
const pay = (g, from, to, amount) => bill(g, from, [to], amount, { type: 'settlement', description: 'Payment', splitType: 'exact', splitInput: { [to.id]: amount } });
const clean = m => assert.deepEqual(m.stats.violations, []);

/* ---------- Setting up ---------- */

test('setup makes the tabs, owner, trigger and invite link', () => {
  const m = createMock();
  m.run('setup');
  for (const t of ['People', 'Groups', 'Expenses', 'Sessions', 'History', 'Start']) assert.equal(m.sheet(t).frozen, 1, t);
  assert.equal(m.spreadsheet.timeZone, 'Asia/Singapore');
  assert.deepEqual(m.triggers.map(t => [t.fn, t.days]), [['backup', 1]]);
  const [owner] = m.records('People');
  assert.equal(owner.name, 'Nash'); assert.equal(owner.role, 'owner');
  assert.match(m.ownerCode(), /^[\w-]{32}$/);
  const start = m.sheet('Start');
  assert.match(start.show(5, 2), /shows here once/);
  start.getRange('B3').setValue('https://script.google.com/macros/s/AKfy_c-9/exec');
  assert.equal(start.show(5, 2), 'https://keplrx.github.io/owehowmuch/#i=AKfy_c-9.' + m.ownerCode());
});
test('setup again changes nothing that works', () => {
  const { m, nash } = app('Bea');
  m.sheet('Start').getRange('B3').setValue('https://script.google.com/macros/s/ABC/exec');
  const before = [m.properties.get('PEPPER'), m.ownerCode(), m.sheet('Start').show(5, 2), JSON.stringify(m.records('People')), m.records('History').length];
  m.run('setup'); m.run('setup');
  assert.deepEqual([m.properties.get('PEPPER'), m.ownerCode(), m.sheet('Start').show(5, 2), JSON.stringify(m.records('People')), m.records('History').length], before);
  assert.equal(m.triggers.length, 1);
  good(nash.call('sync'));
  assert.ok(!m.logs.some(l => l.level === 'warn'));
  m.run('resetOwner'); m.sheet('Start').getRange('B4').setValue('');
  m.run('setup');
  assert.ok(m.logs.some(l => l.level === 'warn' && /resetOwner/.test(l.text)), 'says so when the code on Start is stale');
});
test('setup refuses to make a second owner when a People row is damaged', () => {
  const { m } = app();
  m.sheet('People').getRange(2, 6).setValue('{broken');
  assert.throws(() => m.run('setup'), /damaged/);
  assert.equal(m.sheet('People').getLastRow(), 2);
});
test('setup that died half way can be run again', () => {
  const m = createMock();
  m.beforeOp = (op, d) => { if (op === 'write' && d === 'People' && m.sheet('People').getLastRow() === 1) throw new Error('crash'); };
  assert.throws(() => m.run('setup'));
  m.beforeOp = null; m.run('setup');
  good(m.post({ action: 'join', code: m.ownerCode(), pin: '111111' }));
});
test('resetOwner gives a new link and closes the old way in', () => {
  const { m, nash } = app('Bea');
  m.run('resetOwner');
  assert.notEqual(m.ownerCode(), nash.code);
  fails(nash.call('sync'), 'auth');
  fails(m.post({ action: 'hello', code: nash.code }), 'auth');
  assert.deepEqual(m.post({ action: 'hello', code: m.ownerCode() }), { ok: true, name: 'Nash', hasPin: false });
});

/* ---------- Transport ---------- */

test('doGet gives away nothing', () => assert.doesNotMatch(createMock().get(), /\{|token|http/));
test('unreadable, oversized and unknown requests are invalid', () => {
  const { m, nash } = app();
  for (const raw of [undefined, '', 'nope', 'null', '[]', '7', '"x"', '['.repeat(50000), '{}']) fails(JSON.parse(m.postRaw(raw)), 'invalid', String(raw).slice(0, 10));
  for (const action of ['constructor', '__proto__', 'toString', 'setup', 'resetOwner', '', null, 5, ['sync'], {}]) fails(nash.call(action), 'invalid');
  fails(nash.call('sync', { pad: 'x'.repeat(102400) }), 'invalid');
  fails(nash.call('sync', { pad: '漢'.repeat(40000) }), 'invalid', 'counted in bytes');
  good(nash.call('sync', { pad: 'x'.repeat(90000) }));
});
test('unexpected errors become a plain server error', () => {
  const { m, nash } = app();
  m.beforeOp = op => { if (op === 'read') throw new Error('Service Spreadsheets failed secret-detail'); };
  const r = fails(nash.call('sync'), 'server');
  assert.doesNotMatch(JSON.stringify(r), /secret-detail|Code\.gs/);
  assert.ok(m.logs.some(l => l.level === 'error' && /secret-detail/.test(l.text)));
  m.beforeOp = null;
  m.properties.delete('PEPPER'); fails(nash.call('sync'), 'server');
});
test('busy when the lock is taken, for every write; reads carry on', () => {
  const { m, nash } = app();
  m.lockBusy = true;
  for (const a of ['join', 'saveGroup', 'archiveGroup', 'saveExpense', 'deleteExpense', 'logout', 'addPerson', 'reissue', 'setActive']) fails(nash.call(a, { code: nash.code, pin: '123456' }), 'busy', a);
  good(nash.call('sync')); good(m.post({ action: 'hello', code: nash.code }));
});

/* ---------- Getting in ---------- */

test('hello', () => {
  const { m, nash, bea } = app('Bea');
  assert.deepEqual(m.post({ action: 'hello', code: bea.code }), { ok: true, name: 'Bea', hasPin: true });
  for (const code of [undefined, null, '', 'x'.repeat(32), bea.code + ' ', bea.code.slice(1), { a: 1 }, [bea.code]]) fails(m.post({ action: 'hello', code }), 'auth');
  good(nash.call('setActive', { id: bea.id, active: false }));
  fails(m.post({ action: 'hello', code: bea.code }), 'auth');
  fails(m.post({ action: 'join', code: bea.code, pin: '123456' }), 'auth');
});
test('PIN: set once, checked after, locked at five wrong', () => {
  const { m, nash } = app();
  const { code } = good(nash.call('addPerson', { id: id('person'), name: 'Bea', opId: id('op') }));
  const join = pin => m.post({ action: 'join', code, pin });
  for (const pin of ['12345', '1234567', 'abcdef', 123456, '１２３４５６', '12345\n', '123456\n', null, undefined, ['123456']]) fails(join(pin), 'invalid');
  assert.equal(m.post({ action: 'hello', code }).hasPin, false);
  good(join('111111'));
  for (const left of [4, 3, 2, 1]) assert.equal(fails(join('999999'), 'pin').left, left);
  good(join('111111'));                                                        // a right one clears the count
  for (const left of [4, 3, 2, 1]) assert.equal(fails(join('999999'), 'pin').left, left);
  const until = m.clock.now + 15 * MIN;
  assert.equal(fails(join('999999'), 'locked').retryAt, until);
  assert.equal(fails(join('111111'), 'locked').retryAt, until);
  m.clock.advance(15 * MIN - 1); fails(join('111111'), 'locked');
  m.clock.advance(1); assert.equal(fails(join('999999'), 'pin').left, 4);
  good(join('111111'));
  good(nash.call('sync'));                                                     // nobody else was affected
  clean(m);
});
test('tokens: bad, revoked and switched-off ones are refused everywhere', () => {
  const { m, nash, bea } = app('Bea');
  const all = ['sync', 'saveGroup', 'archiveGroup', 'saveExpense', 'deleteExpense', 'history', 'logout', 'addPerson', 'reissue', 'setActive'];
  for (const a of all) for (const token of [undefined, '', 'x'.repeat(32), 5, {}, bea.code]) fails(m.post({ action: a, token }), 'auth');
  const second = good(m.post({ action: 'join', code: bea.code, pin: '123456' })).token;
  assert.deepEqual(bea.call('logout'), { ok: true });
  fails(bea.call('sync'), 'auth'); fails(bea.call('logout'), 'auth');
  good(m.post({ action: 'sync', token: second }));
  good(nash.call('setActive', { id: bea.id, active: false }));
  for (const a of all) fails(m.post({ action: a, token: second }), 'auth');
});

/* ---------- Owner ---------- */

test('owner actions are for the owner', () => {
  const { nash, bea } = app('Bea');
  for (const a of ['addPerson', 'reissue', 'setActive']) fails(bea.call(a, { id: nash.id, active: false, name: 'x', opId: id('op') }), 'forbidden');
  fails(nash.call('setActive', { id: nash.id, active: false }), 'invalid');
  fails(nash.call('setActive', { id: bea.id, active: 'false' }), 'invalid');
  for (const a of ['reissue', 'setActive']) { fails(nash.call(a, { id: id('nobody'), active: true }), 'notfound'); fails(nash.call(a, { id: '__proto__' }), 'invalid'); }
});
test('addPerson sent twice gives a fresh code until they have a PIN', () => {
  const { m, nash } = app();
  const req = { id: id('person'), name: '  Bea\u0000\n Tan ', opId: id('op') };
  const a = good(nash.call('addPerson', req)), b = good(nash.call('addPerson', req));
  assert.notEqual(a.code, b.code);
  assert.equal(b.state.people.length, 2); assert.equal(b.state.people[1].name, 'Bea  Tan');
  fails(m.post({ action: 'hello', code: a.code }), 'auth');
  assert.equal(fails(nash.call('addPerson', { ...req, opId: id('op') }), 'conflict').current.id, req.id);
  good(m.post({ action: 'join', code: b.code, pin: '222222' }));
  const c = fails(nash.call('addPerson', req), 'conflict');
  assert.deepEqual(Object.keys(c.current).sort(), ['active', 'id', 'joined', 'name', 'role']);
  const r = good(nash.call('reissue', { id: req.id }));
  fails(nash.call('addPerson', req), 'conflict', 'a late repeat must not cancel the reissued code');
  good(m.post({ action: 'hello', code: r.code }));
  for (const name of ['', '   ', '\u200b', 'x'.repeat(41), 5, null, undefined, {}]) fails(nash.call('addPerson', { id: id('person'), name, opId: id('op') }), 'invalid');
});
test('reissue clears the PIN and signs them out everywhere', () => {
  const { m, nash, bea } = app('Bea');
  const second = good(m.post({ action: 'join', code: bea.code, pin: '123456' })).token;
  const r = good(nash.call('reissue', { id: bea.id }));
  assert.equal(r.state.people.find(p => p.id === bea.id).joined, false);
  fails(bea.call('sync'), 'auth'); fails(m.post({ action: 'sync', token: second }), 'auth');
  fails(m.post({ action: 'hello', code: bea.code }), 'auth');
  good(m.post({ action: 'join', code: r.code, pin: '654321' }));
  const own = good(nash.call('reissue', { id: nash.id }));                     // the owner's own link stays in step
  assert.equal(m.ownerCode(), own.code); fails(nash.call('sync'), 'auth'); clean(m);
});

/* ---------- Groups ---------- */

test('groups: create, edit, conflict, archive', () => {
  const { m, nash, bea, cy } = app('Bea', 'Cy');
  const g = app.group, group = { id: id('group'), name: ' Trip ', currency: 'SGD', memberIds: [nash.id, bea.id] };
  const s = good(nash.call('saveGroup', { group: { ...group, archived: true, version: 99, createdBy: cy.id, evil: 1 }, baseVersion: 0, opId: id('op') })).state;
  assert.deepEqual(s.groups, [{ ...group, name: 'Trip', convert: null, archived: false, version: 1, createdBy: nash.id, createdAt: m.clock.now, updatedBy: nash.id, updatedAt: m.clock.now }]);
  const set = (who, o, baseVersion) => who.call('saveGroup', { group: { ...group, ...o }, baseVersion, opId: id('op') });
  fails(set(nash, {}, 0), 'conflict');
  const edited = good(set(bea, { name: 'Bali', currency: 'IDR' }, 1)).state.groups[0];
  assert.equal(edited.version, 2); assert.equal(edited.createdBy, nash.id); assert.equal(edited.updatedBy, bea.id);
  const c = fails(set(nash, { name: 'Mine' }, 1), 'conflict').current;
  assert.deepEqual(c, edited);
  fails(set(nash, { id: id('group') }, 3), 'notfound');
  for (const v of [undefined, null, '1', -1, 1.5, NaN]) fails(set(nash, {}, v), 'invalid');
  const arch = (archived, v) => nash.call('archiveGroup', { id: group.id, archived, baseVersion: v, opId: id('op') });
  fails(arch('yes', 2), 'invalid'); fails(arch(true, 1), 'conflict');
  assert.equal(good(arch(true, 2)).state.groups[0].archived, true);
  fails(save(nash, bill(edited, nash, [bea])), 'invalid');
  assert.equal(good(arch(false, 3)).state.groups[0].archived, false);
  good(save(nash, bill(edited, nash, [bea])));
  fails(nash.call('archiveGroup', { id: id('group'), archived: true, baseVersion: 1, opId: id('op') }), 'notfound');
  assert.equal(g, undefined); clean(m);
});
test('groups: bad input', () => {
  const { nash, bea, cy } = app('Bea', 'Cy');
  good(nash.call('setActive', { id: cy.id, active: false }));
  const ok = { id: id('group'), name: 'Trip', currency: 'SGD', memberIds: [nash.id, bea.id] };
  const bad = [{ id: 'short' }, { id: 'constructor' }, { id: '__proto__' }, { id: 'x'.repeat(41) }, { id: 'has space' }, { id: 12345678 }, { name: '' }, { name: 'x'.repeat(61) }, { name: ['a'] },
    { currency: 'XXX' }, { currency: 'constructor' }, { currency: null }, { memberIds: [] }, { memberIds: [bea.id] }, { memberIds: [nash.id, nash.id] }, { memberIds: [nash.id, id('ghost')] },
    { memberIds: [nash.id, cy.id] }, { memberIds: nash.id }, { memberIds: { 0: nash.id, length: 1 } }, { memberIds: [nash.id, '__proto__'] }, { memberIds: [nash.id, null] }, { memberIds: Array(51).fill(nash.id) }];
  for (const o of bad) fails(nash.call('saveGroup', { group: { ...ok, ...o }, baseVersion: 0, opId: id('op') }), 'invalid', JSON.stringify(o).slice(0, 60));
  for (const group of [undefined, null, [], 'x']) fails(nash.call('saveGroup', { group, baseVersion: 0, opId: id('op') }), 'invalid');
  for (const opId of [undefined, 5, '', '__proto__', { a: 1 }]) fails(nash.call('saveGroup', { group: ok, baseVersion: 0, opId }), 'invalid');
  assert.equal(good(nash.call('sync')).state.groups.length, 0);
});
test('currency is fixed once a group has any expense, even a deleted one', () => {
  const a = app('Bea'), { nash, bea } = a, g = a.group(nash, [nash, bea]), x = bill(g, nash, [nash, bea]);
  good(save(nash, x));
  good(nash.call('deleteExpense', { id: x.id, deleted: true, baseVersion: 1, opId: id('op') }));
  fails(nash.call('saveGroup', { group: { ...g, currency: 'MYR' }, baseVersion: 1, opId: id('op') }), 'invalid');
  good(nash.call('saveGroup', { group: { ...g, name: 'New name' }, baseVersion: 1, opId: id('op') }));
});
test('nobody is removed while they have a balance', () => {
  const a = app('Bea', 'Cy'), { nash, bea, cy, m } = a, g = a.group(nash, [nash, bea, cy]);
  const without = (who, ids, v, opId = id('op')) => who.call('saveGroup', { group: { ...g, memberIds: ids }, baseVersion: v, opId });
  good(save(nash, bill(g, nash, [nash, bea], 1000)));
  fails(without(nash, [nash.id, cy.id], 1), 'invalid');                        // owes
  fails(without(bea, [bea.id, cy.id], 1), 'invalid');                          // is owed
  good(without(nash, [nash.id, bea.id], 1));                                   // Cy is square
  fails(cy.call('history', { id: g.id }), 'forbidden');
  const p = pay(g, bea, nash, 500); good(save(bea, p));
  const op = id('op'), gone = good(without(bea, [nash.id], 2, op));            // leaves by themselves
  assert.deepEqual(gone.state.groups, []); assert.deepEqual(gone.state.expenses, []);
  good(without(bea, [nash.id], 2, op));                                        // and the repeat of that works too
  fails(save(nash, bill(g, nash, [bea])), 'invalid');                          // not on new bills
  const old = good(nash.call('sync')).state.expenses.find(x => x.type === 'expense');
  good(save(nash, { ...old, description: 'Lunch' }, 1));                       // fine on a bill they were on
  fails(save(nash, { ...old, splitInput: { [nash.id]: 1, [cy.id]: 1 } }, 2), 'invalid');
  clean(m);
});
test('switched-off people stay on groups and old debts, but can’t be added', () => {
  const a = app('Bea', 'Cy'), { nash, bea, cy } = a, g = a.group(nash, [nash, bea]);
  good(save(nash, bill(g, nash, [nash, bea])));
  good(nash.call('setActive', { id: bea.id, active: false })); good(nash.call('setActive', { id: cy.id, active: false }));
  good(nash.call('saveGroup', { group: { ...g, name: 'Still here' }, baseVersion: 1, opId: id('op') }));
  fails(nash.call('saveGroup', { group: { ...g, memberIds: [nash.id, bea.id, cy.id] }, baseVersion: 2, opId: id('op') }), 'invalid');
  good(save(nash, pay(g, bea, nash, 500)));
  const s = good(nash.call('setActive', { id: bea.id, active: true })).state;
  assert.equal(s.people.find(p => p.id === bea.id).active, true);
  good(bea.call('sync'));
});

/* ---------- Expenses ---------- */

test('expenses: create, edit, conflict, delete, restore, history', () => {
  const a = app('Bea', 'Cy'), { m, nash, bea, cy } = a, g = a.group(nash, [nash, bea, cy]), x = bill(g, nash, [nash, bea, cy], 1000);
  const made = good(save(nash, x)).state.expenses[0];
  assert.deepEqual(made.shares, Core.split(1000, 'equal', x.splitInput, x.id));
  assert.equal(made.version, 1); assert.ok(!('opId' in made));
  fails(save(bea, x, 0), 'conflict');
  m.clock.advance(MIN);
  const two = good(save(bea, { ...x, amount: 900, payers: { [nash.id]: 400, [cy.id]: 500 }, splitType: 'shares', splitInput: { [bea.id]: 2, [cy.id]: 1, [nash.id]: 0 } }, 1)).state.expenses[0];
  assert.deepEqual(two.shares, { [bea.id]: 600, [cy.id]: 300 }); assert.equal(two.updatedBy, bea.id); assert.equal(two.createdBy, nash.id);
  assert.deepEqual(fails(save(nash, x, 1), 'conflict').current, two);
  const del = (who, deleted, v, o = {}) => who.call('deleteExpense', { id: x.id, deleted, baseVersion: v, opId: id('op'), ...o });
  fails(del(cy, true, 1), 'conflict'); fails(del(cy, 1, 2), 'invalid'); fails(del(cy, true, 1, { id: id('bill') }), 'notfound');
  const gone = good(del(cy, true, 2)).state.expenses[0];
  assert.equal(gone.deleted, true); assert.equal(gone.amount, 900);
  fails(save(nash, x, 3), 'invalid');                                          // restore first
  assert.equal(good(del(cy, false, 3)).state.expenses[0].deleted, false);
  const { items } = good(nash.call('history', { id: x.id }));
  assert.deepEqual(items.map(i => [i.action, i.by, i.record.version]), [['restored', cy.id, 4], ['deleted', cy.id, 3], ['edited', bea.id, 2], ['created', nash.id, 1]]);
  assert.deepEqual(Object.keys(items[0]), ['at', 'by', 'action', 'record']); assert.ok(!('opId' in items[0].record));
  assert.deepEqual(items[3].record, made);
  assert.deepEqual(good(nash.call('history', { id: g.id })).items.map(i => i.action), ['created']);
  fails(nash.call('history', { id: id('none') }), 'notfound'); fails(nash.call('history', { id: nash.id }), 'notfound'); fails(nash.call('history', {}), 'invalid');
  assert.equal(m.records('Expenses').length, 1); clean(m);
});
test('shares, versions and names sent by the phone are ignored', () => {
  const a = app('Bea'), { nash, bea } = a, g = a.group(nash, [nash, bea]), x = bill(g, nash, [nash, bea], 1000);
  const made = good(save(nash, { ...x, shares: { [bea.id]: 1000 }, version: 50, deleted: true, createdBy: bea.id, updatedAt: 1, junk: 'x' })).state.expenses[0];
  assert.deepEqual(made.shares, { [nash.id]: 500, [bea.id]: 500 });
  assert.equal(made.version, 1); assert.equal(made.deleted, false); assert.equal(made.createdBy, nash.id); assert.ok(!('junk' in made));
});
test('expenses: bad input', () => {
  const a = app('Bea', 'Cy'), { nash, bea, cy } = a, g = a.group(nash, [nash, bea]), N = nash.id, B = bea.id;
  const proto = JSON.parse('{"__proto__":1000}');
  const bad = [{ amount: 0 }, { amount: -5 }, { amount: 10.5 }, { amount: '1000' }, { amount: Core.MAX_AMOUNT + 1, payers: { [N]: Core.MAX_AMOUNT + 1 } }, { amount: null }, { amount: 1e300 },
    { payers: { [N]: 999 } }, { payers: { [N]: 1500, [B]: -500 } }, { payers: { [cy.id]: 1000 } }, { payers: {} }, { payers: [1000] }, { payers: null }, { payers: proto }, { payers: { constructor: 1000 } }, { payers: { [N]: '1000' } }, { payers: { [N]: 500.5, [B]: 499.5 } },
    { splitInput: {} }, { splitInput: { [N]: 0 } }, { splitInput: { [cy.id]: 1 } }, { splitInput: [1, 1] }, { splitInput: proto }, { splitInput: 'x' }, { splitInput: { [N]: true } },
    { splitType: 'nope' }, { splitType: 'constructor' }, { splitType: ['equal'] }, { splitType: undefined }, { splitType: 'exact', splitInput: { [N]: 999 } }, { splitType: 'percent', splitInput: { [N]: 5000, [B]: 4999 } }, { splitType: 'shares', splitInput: { [N]: 1001 } },
    { type: 'refund' }, { type: null }, { currency: 'MYR' }, { currency: 'toString' }, { groupId: 'constructor' }, { id: 'hasOwnProperty' },
    { description: '' }, { description: ' \u0007 ' }, { description: 'x'.repeat(121) }, { description: 5 }, { note: 'x'.repeat(501) }, { note: 5 }, { note: null },
    { date: '2026-02-30' }, { date: '1999-12-31' }, { date: '2027-12-28' }, { date: '27/12/2026' }, { date: 20261227 }, { date: ['2026-12-27'] }];
  for (const o of bad) fails(save(nash, bill(g, nash, [nash, bea], 1000, o)), 'invalid', JSON.stringify(o).slice(0, 80));
  for (const e of [undefined, null, [], 'x']) fails(save(nash, e), 'invalid');
  fails(save(nash, bill(g, nash, [bea], 1000, { groupId: id('group') })), 'notfound');
  fails(save(nash, bill(g, nash, [bea]), 2), 'notfound');
  assert.equal(good(nash.call('sync')).state.expenses.length, 0);
  for (const o of [{ date: '2027-12-27' }, { note: undefined }, { amount: Core.MAX_AMOUNT, payers: { [N]: Core.MAX_AMOUNT } }, { splitType: 'percent', splitInput: { [N]: 3333, [B]: 6667 } }]) good(save(nash, bill(g, nash, [nash, bea], 1000, o)));
});
test('an expense can’t change group or type, and payments go one to one', () => {
  const a = app('Bea', 'Cy'), { nash, bea, cy } = a, g = a.group(nash, [nash, bea, cy]), h = a.group(nash, [nash, bea]), x = bill(g, nash, [nash, bea]);
  good(save(nash, x));
  fails(save(nash, { ...x, groupId: h.id }, 1), 'invalid');
  fails(save(nash, { ...pay(g, nash, bea, 1000), id: x.id }, 1), 'invalid');
  for (const o of [{ splitInput: { [nash.id]: 100 } }, { splitInput: { [bea.id]: 50, [cy.id]: 50 } }, { payers: { [nash.id]: 50, [cy.id]: 50 } }, { splitType: 'equal' }]) fails(save(nash, { ...pay(g, nash, bea, 100), ...o }), 'invalid');
  good(save(nash, pay(g, bea, nash, 500)));
  assert.ok(Object.values(Core.balances(good(nash.call('sync')).state.expenses).SGD).every(v => v === 0));
});
test('archived groups refuse delete and restore as well', () => {
  const a = app(), { nash } = a, g = a.group(nash, [nash]), x = bill(g, nash, [nash]);
  good(save(nash, x)); good(nash.call('archiveGroup', { id: g.id, archived: true, baseVersion: 1, opId: id('op') }));
  fails(save(nash, x, 1), 'invalid'); fails(nash.call('deleteExpense', { id: x.id, deleted: true, baseVersion: 1, opId: id('op') }), 'invalid');
  good(nash.call('history', { id: x.id }));
});

/* ---------- Privacy ---------- */

test('people outside a group can’t see or touch it, the owner included', () => {
  const a = app('Bea', 'Cy'), { m, nash, bea, cy } = a, g = a.group(bea, [bea, cy], { name: 'Surprise party' }), mine = a.group(nash, [nash]);
  const x = bill(g, bea, [bea, cy], 1000, { description: 'Cake for Nash' }); good(save(bea, x));
  const s = good(nash.call('sync')).state;
  assert.deepEqual(s.groups.map(q => q.id), [mine.id]); assert.deepEqual(s.expenses, []);
  const tries = [nash.call('history', { id: g.id }), nash.call('history', { id: x.id }), save(nash, x), save(nash, x, 1), save(nash, bill(g, nash, [nash])), save(nash, { ...x, groupId: mine.id }, 1), save(nash, { ...x, groupId: mine.id }, 0),
    nash.call('deleteExpense', { id: x.id, deleted: true, baseVersion: 1, opId: id('op') }), nash.call('archiveGroup', { id: g.id, archived: true, baseVersion: 1, opId: id('op') }),
    nash.call('saveGroup', { group: { ...g, memberIds: [nash.id] }, baseVersion: 1, opId: id('op') }), nash.call('saveGroup', { group: { ...mine, id: g.id }, baseVersion: 0, opId: id('op') })];
  for (const r of tries) { fails(r, 'forbidden'); assert.doesNotMatch(JSON.stringify(r), /Cake|Surprise|current/); }
  assert.equal(good(bea.call('sync')).state.expenses[0].version, 1); clean(m);
});
test('no hash, PIN, code or token in replies, logs or History', () => {
  const a = app('Bea'), { m, nash, bea } = a, g = a.group(nash, [nash, bea]);
  fails(m.post({ action: 'join', code: bea.code, pin: '909090' }), 'pin');
  const replies = [nash.call('sync'), save(nash, bill(g, nash, [bea])), nash.call('history', { id: g.id }), nash.call('setActive', { id: bea.id, active: true }), m.post({ action: 'hello', code: bea.code })];
  m.sheet('Sessions').getRange(2, 4).setValue(m.sheet('Sessions').show(2, 4).slice(0, -5)); nash.call('sync');
  const secrets = [nash.code, bea.code, nash.token, bea.token, '909090', '123456', m.properties.get('PEPPER')];
  for (const p of m.records('People')) secrets.push(p.codeHash, p.pinHash, p.pinSalt);
  for (const s of m.records('Sessions')) if (s) secrets.push(s.tokenHash);
  const history = m.sheet('History').getRange(1, 1, m.sheet('History').getLastRow(), 5).getValues();
  const text = JSON.stringify([replies, m.logs, history]);
  for (const s of secrets) { assert.ok(s); assert.ok(!text.includes(s)); }
  assert.doesNotMatch(text, /codeHash|pinHash|pinSalt|tokenHash|lockedUntil/);
  const people = JSON.stringify(m.records('People')) + JSON.stringify(m.records('Sessions'));
  for (const s of [nash.code, bea.code, nash.token, bea.token, '123456']) assert.ok(!people.includes(s), 'only fingerprints are stored');
});

/* ---------- Sent twice, crashes, revisions ---------- */

test('every write is safe to send twice', () => {
  const a = app('Bea'), { m, nash, bea } = a, group = { id: id('group'), name: 'Trip', currency: 'SGD', memberIds: [nash.id, bea.id] };
  const x = bill({ ...group }, nash, [nash, bea]);
  const steps = [['saveGroup', { group, baseVersion: 0 }], ['saveExpense', { expense: x, baseVersion: 0 }], ['saveExpense', { expense: { ...x, description: 'B' }, baseVersion: 1 }],
    ['deleteExpense', { id: x.id, deleted: true, baseVersion: 2 }], ['deleteExpense', { id: x.id, deleted: false, baseVersion: 3 }], ['archiveGroup', { id: group.id, archived: true, baseVersion: 1 }], ['archiveGroup', { id: group.id, archived: false, baseVersion: 2 }]];
  for (const [action, body] of steps) {
    const req = { ...body, opId: id('op') }, one = good(nash.call(action, req)).state, size = m.records('History').length;
    const two = good(nash.call(action, req)).state;
    assert.equal(two.rev, one.rev + 1, 'rev moves on a replay too');
    assert.deepEqual({ ...two, rev: 0 }, { ...one, rev: 0 }); assert.equal(m.records('History').length, size, action);
  }
  clean(m);
});
test('the same opId on another record is a separate write', () => {
  const a = app(), { nash } = a, g = a.group(nash, [nash]), op = id('op');
  good(save(nash, bill(g, nash, [nash]), 0, op));
  assert.equal(good(save(nash, bill(g, nash, [nash]), 0, op)).state.expenses.length, 2);
});
test('a crash at any point heals when the phone tries again', () => {
  for (const [op, where] of [['write', 'Expenses'], ['write', 'History'], ['flush'], ['property', 'REV']]) {
    const a = app('Bea'), { m, nash, bea } = a, g = a.group(nash, [nash, bea]), x = bill(g, nash, [nash, bea]), opId = id('op');
    const seen = good(bea.call('sync')).state.rev, lines = m.records('History').length;
    let armed = true;
    m.beforeOp = (o, d) => { if (armed && o === op && (!where || d === where)) { armed = false; throw new Error('crash'); } };
    fails(save(nash, x, 0, opId), 'server', op);
    m.beforeOp = null;
    assert.equal(good(save(nash, x, 0, opId)).state.expenses.length, 1);
    assert.equal(m.records('Expenses').length, 1); assert.equal(m.records('History').length, lines + 1, op + ' ' + where);
    assert.equal(good(bea.call('sync', { rev: seen })).state.expenses.length, 1, 'other phones notice');
  }
});
test('sync says unchanged only when nothing changed, and reads each tab once', () => {
  const a = app('Bea'), { m, nash, bea } = a;
  const { rev } = good(bea.call('sync')).state;
  assert.deepEqual(bea.call('sync', { rev }), { ok: true, unchanged: true, rev });
  assert.deepEqual(m.stats.reads, { Sessions: 1, People: 1 });
  for (const r of [rev - 1, rev + 1, String(rev), null, {}]) assert.ok(good(bea.call('sync', { rev: r })).state);
  assert.deepEqual(m.stats.reads, { Sessions: 1, People: 1, Groups: 1, Expenses: 1 });
  const g = a.group(nash, [nash, bea]);
  assert.ok(good(bea.call('sync', { rev })).state.rev > rev);
  good(save(nash, bill(g, nash, [bea])));
  assert.ok(Object.values(m.stats.reads).every(c => c === 1)); assert.ok(!m.stats.reads.History);
});

/* ---------- The Sheet itself ---------- */

test('text can’t turn into formulas, dates or numbers', () => {
  assert.ok(parseCell('=1+1').formula); assert.equal(parseCell('007').value, 7); assert.ok(parseCell('2026-12-27').value instanceof Date); // the mock does bite
  const a = app(), { m, nash } = a;
  const nasty = ['=IMPORTXML("http://x.test","//a")', '+1+1', '-1+1', '@SUM(A1)', '007', '1/2', 'TRUE', "'quoted", '12.50', '{=A1}', '=HYPERLINK("http://x.test")'];
  for (const t of nasty) {
    const p = good(nash.call('addPerson', { id: id('person'), name: t.slice(0, 40), opId: id('op') }));
    assert.equal(p.state.people.at(-1).name, t.slice(0, 40));
    const g = a.group(nash, [nash], { name: t }), x = bill(g, nash, [nash], 1250, { description: t, note: t });
    assert.equal(good(save(nash, x)).state.expenses.at(-1).description, t);
    const row = m.sheet('Expenses').getLastRow(), cells = m.sheet('Expenses').getRange(row, 1, 1, 13).getValues()[0];
    assert.deepEqual(cells.slice(0, 7), ['2026-12-27', t, t, 'expense', 'SGD', '12.50', 'Nash 12.50']); assert.equal(cells[8], t);
  }
  for (const t of ['People', 'Groups', 'Expenses', 'Sessions', 'History']) {
    const s = m.sheet(t), all = s.getRange(1, 1, s.getLastRow(), 13);
    assert.ok(all.getFormulas().flat().every(f => f === ''), t); assert.ok(all.getValues().flat().every(v => typeof v === 'string'), t);
  }
});
test('one damaged cell is skipped and logged, the rest carries on', () => {
  const a = app('Bea'), { m, nash, bea } = a, g = a.group(nash, [nash, bea]);
  const xs = [1, 2, 3, 4].map(() => bill(g, nash, [nash, bea])); xs.forEach(x => good(save(nash, x)));
  const cell = i => m.sheet('Expenses').getRange(i + 2, 13);
  cell(0).setValue('{oops'); cell(1).setValue('null');
  cell(2).setValue(JSON.stringify({ ...JSON.parse(cell(2).getValue()), amount: 5 }));                    // no longer adds up
  const s = good(nash.call('sync')).state;
  assert.deepEqual(s.expenses.map(x => x.id), [xs[3].id]);
  assert.equal(m.logs.filter(l => /Skipped Expenses row/.test(l.text)).length, 3);
  good(save(nash, { ...xs[3], amount: 2000, payers: { [nash.id]: 2000 } }, 1));                            // right row still written
  assert.equal(JSON.parse(cell(3).getValue()).amount, 2000); assert.equal(cell(0).getValue(), '{oops');
  m.sheet('Expenses').getRange(1, 13).setValue('moved'); fails(nash.call('sync'), 'server');
});
test('blank rows, and rows past the first thousand, are fine', () => {
  const a = app(), { m, nash } = a, g = a.group(nash, [nash]), x = bill(g, nash, [nash]);
  good(save(nash, x)); good(save(nash, bill(g, nash, [nash])));
  m.sheet('Expenses').deleteRow(2); m.sheet('Expenses').rows.splice(1, 0, undefined);
  const row = m.sheet('Expenses').rows[2];
  while (m.sheet('Expenses').rows.length < 1000) m.sheet('Expenses').rows.push(undefined);
  m.sheet('Expenses').rows.push(row); m.sheet('Expenses').maxRows = 1001; m.sheet('Expenses').rows[2] = undefined;
  assert.equal(good(save(nash, bill(g, nash, [nash]))).state.expenses.length, 2);
  assert.equal(m.sheet('Expenses').getLastRow(), 1002);
});
test('the biggest allowed bill fits in one cell', () => {
  const a = app(), { m, nash } = a, people = [nash];
  for (let i = 0; i < 49; i++) { const p = 'p'.repeat(34) + String(i).padStart(6, '0'); good(nash.call('addPerson', { id: p, name: '漢'.repeat(40), opId: id('op') })); people.push({ id: p }); }
  const g = a.group(nash, people, { name: '漢'.repeat(60) }), x = bill(g, nash, people, Core.MAX_AMOUNT, { description: '"'.repeat(120), note: '\\'.repeat(500) });
  x.payers = Object.fromEntries(people.map(p => [p.id, Core.MAX_AMOUNT / 50]));
  good(save(nash, x)); clean(m);
});

/* ---------- Backups ---------- */

test('backups: newest 14 kept, only our own copies are binned', () => {
  const { m } = app();
  for (let i = 0; i < 14; i++) { m.run('backup'); m.clock.advance(24 * 60 * MIN); }
  const folder = [...m.folders.values()][0], ours = () => [...m.files.values()].filter(f => f.parents.includes(folder.id));
  assert.equal(m.folders.size, 1); assert.equal(folder.name, 'OweHowMuch backups'); assert.ok(ours().every(f => !f.trashed));
  const first = ours();
  m.files.set('stranger', { id: 'stranger', name: 'OweHowMuch 2020-01-01 04.00', parents: [folder.id], trashed: false });
  first[1].parents = [];                   // moved out of the folder to keep
  m.files.delete(first[2].id);             // deleted by hand
  for (let i = 0; i < 4; i++) { m.run('backup'); m.clock.advance(24 * 60 * MIN); }
  assert.deepEqual([first[0], first[1], first[3], first[4]].map(f => f.trashed), [true, false, true, false]);
  assert.equal(m.files.get('stranger').trashed, false); assert.equal([...m.files.values()][0].trashed, false, 'the live Sheet');
  assert.equal(JSON.parse(m.properties.get('BACKUP_IDS')).length, 14);
  folder.trashed = true; m.run('backup'); assert.equal(m.folders.size, 2);
  m.lockBusy = true; assert.throws(() => m.run('backup'));
});

/* ---------- Long random run ---------- */

test('hundreds of random actions: every balance sums to zero, every phone agrees', () => {
  let seed = 20261227; const rnd = k => (seed = (seed * 48271) % 2147483647) % k, one = l => l[rnd(l.length)];
  const a = app('Bea', 'Cy', 'Dee', 'Eli'), { m } = a, all = [a.nash, a.bea, a.cy, a.dee, a.eli], codes = {};
  const groups = ['SGD', 'MYR', 'JPY'].map((currency, i) => a.group(all[i], all.slice(0, 5 - i), { currency }));
  const inside = i => all.slice(0, 5 - i);
  for (let step = 0; step < 700; step++) {
    const gi = rnd(3), g = groups[gi], who = one(all), people = inside(gi), known = m.records('Expenses').filter(x => x.groupId === g.id), old = known.length && one(known);
    const v = old && (rnd(10) ? old.version : Math.max(0, old.version - 1)); let r, req;
    const cur = m.records('Groups').find(q => q.id === g.id), kind = cur.archived && rnd(3) ? 9 : rnd(10); // don't leave groups archived for long
    if (kind < 6 || (!old && kind < 9)) {
      const amount = 1 + rnd(200000), p1 = one(people), p2 = one(people), cut = rnd(amount + 1), payers = { [p1.id]: amount };
      if (p1 !== p2) { payers[p1.id] = cut; payers[p2.id] = amount - cut; }
      const x = rnd(5) ? bill(g, p1, people, amount, { payers, splitType: one(['equal', 'shares']) }) : pay(g, people[0], people[1], amount);
      if (x.splitType === 'shares') for (const p of people) x.splitInput[p.id] = 1 + rnd(9);
      const edit = old && rnd(2) && old.type === x.type; if (edit) x.id = old.id;
      req = ['saveExpense', { expense: x, baseVersion: edit ? v : 0, opId: id('op') }];
    } else if (kind < 9) req = ['deleteExpense', { id: old.id, deleted: !old.deleted, baseVersion: v, opId: id('op') }];
    else req = ['archiveGroup', { id: g.id, archived: !cur.archived, baseVersion: cur.version, opId: id('op') }];
    if (!rnd(12)) { let armed = true; m.beforeOp = o => { if (armed && o === one(['write', 'flush', 'property'])) { armed = false; throw new Error('crash'); } }; r = who.call(...req); m.beforeOp = null; }
    if (!r || r.error === 'server' || !rnd(8)) r = who.call(...req);
    codes[r.error || 'ok'] = (codes[r.error || 'ok'] || 0) + 1;
    assert.ok(['conflict', 'forbidden', 'invalid', undefined].includes(r.error), JSON.stringify(r));
    if (!people.includes(who)) assert.equal(r.error, 'forbidden');
    if (step % 10 === 0) m.records('Expenses').forEach(x => {
      assert.deepEqual(x.shares, Core.split(x.amount, x.splitType, x.splitInput, x.id));
      assert.equal(Object.values(x.payers).reduce((p, q) => p + q, 0), x.amount);
    });
    const net = Core.balances(m.records('Expenses'));
    for (const cur in net) assert.equal(Object.values(net[cur]).reduce((p, q) => p + q, 0), 0, cur);
  }
  assert.ok(codes.ok > 300 && codes.conflict > 5 && codes.forbidden > 20, JSON.stringify(codes));
  const states = all.map(p => good(p.call('sync')).state);
  groups.forEach((g, i) => { const views = inside(i).map(p => states[all.indexOf(p)].expenses.filter(x => x.groupId === g.id)); views.forEach(w => assert.deepEqual(w, views[0])); });
  for (const x of m.records('Expenses')) { // History tells the whole story, once per version
    const seen = m.records('History').filter(h => h.id === x.id).map(h => h.record.version);
    assert.deepEqual(seen, Array.from({ length: x.version }, (_, k) => k + 1));
  }
  clean(m);
});

/* ---------- Dev server ---------- */

test('dev server: API, forced failures and dropped replies', async () => {
  const s = await require('./dev-server.js').start({ port: 0 });
  try {
    const post = body => fetch(s.api, { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) });
    const [, code] = /#i=DEV\.([\w-]{32})$/.exec(s.invite);
    const { token, state } = await (await post({ action: 'join', code, pin: '123456' })).json();
    const group = { id: id('group'), name: 'Trip', currency: 'SGD', memberIds: [state.me] }, req = { action: 'saveGroup', token, group, baseVersion: 0, opId: id('op') };
    await fetch(new URL('/__test/fail?n=2', s.site), { method: 'POST' });
    assert.equal((await post(req)).status, 500); assert.equal((await post(req)).status, 500); assert.equal(s.mock.records('Groups').length, 0);
    await fetch(new URL('/__test/drop?n=1', s.site), { method: 'POST' });
    await assert.rejects(post(req)); assert.equal(s.mock.records('Groups').length, 1);
    assert.equal((await (await post(req)).json()).state.groups.length, 1);
    assert.equal((await fetch(s.site + 'core.js')).status, 200);
    assert.equal((await fetch(s.site + '..%2f..%2fpackage.json')).status, 404);
    assert.equal((await fetch(s.api, { method: 'OPTIONS' })).status, 405);
  } finally { await s.close(); }
});

/* ---------- From the independent review ---------- */

test('someone square overall can leave, and people who left can still settle', () => {
  const a = app('Bea', 'Cal'), { nash, bea, cal } = a, g = a.group(nash, [nash, bea, cal]);
  good(save(bea, bill(g, bea, [nash], 1000)));
  good(save(nash, bill(g, nash, [cal], 1000)));          // Nash nets to zero: Cal pays Bea
  const x = good(nash.call('sync')).state; assert.equal(x.debts, 'simplified');
  assert.deepEqual(Core.debts(x.expenses), [{ from: cal.id, to: bea.id, amount: 1000, currency: 'SGD' }]);
  const only = (v, ...p) => bea.call('saveGroup', { group: { ...g, memberIds: p.map(q => q.id) }, baseVersion: v, opId: id('op') });
  fails(only(1, nash, bea), 'invalid');
  good(only(1, bea, cal));
  const paid = pay(g, cal, bea, 1000);
  good(cal.call('saveExpense', { expense: paid, baseVersion: 0, opId: id('op'), owedSeen: 1000 }));
  good(only(2, bea));
  good(bea.call('deleteExpense', { id: paid.id, deleted: true, baseVersion: 1, opId: id('op') })); // brings Cal's debt back
  good(save(bea, pay(g, cal, bea, 1000)));
  fails(save(bea, bill(g, bea, [cal], 500)), 'invalid'); // but no new bills for them
  clean(a.m);
});
test('the same payment recorded by two people goes in once', () => {
  const a = app('Bea'), { nash, bea } = a, g = a.group(nash, [nash, bea]);
  good(save(nash, bill(g, nash, [bea], 5000)));
  const send = (who, amount, owedSeen, opId = id('op')) => who.call('saveExpense', { expense: pay(g, bea, nash, amount), baseVersion: 0, opId, owedSeen });
  good(send(nash, 5000, 5000));
  fails(send(bea, 5000, 5000), 'changed');
  assert.deepEqual(Core.debts(good(bea.call('sync')).state.expenses), []);
  clean(a.m);
});

test('a sign-in lasts 90 days, then the PIN is needed again', () => {
  const { m, nash } = app();
  const DAY = 24 * 60 * MIN;
  m.clock.advance(89 * DAY); good(nash.call('sync'));
  m.clock.advance(2 * DAY); fails(nash.call('sync'), 'auth');
  fails(nash.call('saveGroup', { group: {}, baseVersion: 0, opId: id('op') }), 'auth');
  const again = good(m.post({ action: 'join', code: nash.code, pin: '123456' }));
  good(m.post({ action: 'sync', token: again.token }));
});

test('a group can show its debts in another currency, without changing them', () => {
  const a = app('Bea'), { m, nash, bea } = a, g = a.group(nash, [nash, bea], { currency: 'MYR' });
  good(save(nash, bill(g, nash, [nash, bea], 6400)));
  const set = (who, convert, v, opId = id('op')) => who.call('saveGroup', { group: { id: g.id, name: 'Trip', currency: 'MYR', memberIds: g.memberIds, convert }, baseVersion: v, opId });
  const s = good(set(bea, { to: 'SGD', rate: '3.20', junk: 1 }, 1)).state; // anyone in the group can
  assert.deepEqual(s.groups[0].convert, { to: 'SGD', rate: '3.2' });
  assert.deepEqual(Core.debts(s.expenses).map(d => [d.amount, d.currency]), [[3200, 'MYR']]);
  for (const bad of [{ to: 'XXX', rate: '3' }, { to: 'SGD', rate: '0' }, { to: 'SGD', rate: 3.2 }, { to: 'SGD' }, 'SGD', { to: 'SGD', rate: '9'.repeat(40) }, { to: 'constructor', rate: '1' }]) fails(set(nash, bad, 2), 'invalid', JSON.stringify(bad));
  // an app from before this saves the group without it
  const old = good(nash.call('saveGroup', { group: { id: g.id, name: 'JB', currency: 'MYR', memberIds: g.memberIds }, baseVersion: 2, opId: id('op') })).state.groups[0];
  assert.deepEqual([old.name, old.convert], ['JB', { to: 'SGD', rate: '3.2' }]);
  assert.equal(good(nash.call('archiveGroup', { id: g.id, archived: true, baseVersion: 3, opId: id('op') })).state.groups[0].convert.rate, '3.2');
  good(nash.call('archiveGroup', { id: g.id, archived: false, baseVersion: 4, opId: id('op') }));
  assert.equal(good(set(nash, null, 5)).state.groups[0].convert, null);
  clean(m);
});
test('a bill can be paid in another currency, and keeps its own rate', () => {
  const a = app('Bea'), { m, nash, bea } = a, g = a.group(nash, [nash, bea], { currency: 'MYR', convert: { to: 'SGD', rate: '3.2' } });
  const x = bill(g, bea, [nash, bea], 1888, { orig: { currency: 'SGD', amount: 590, rate: '3.2' }, category: 'transport' });
  const e = good(save(bea, x)).state.expenses[0];
  assert.deepEqual([e.amount, e.currency, e.orig, e.category], [1888, 'MYR', { currency: 'SGD', amount: 590, rate: '3.2' }, 'transport']);
  for (const orig of [{ currency: 'SGD', amount: 591, rate: '3.2' }, { currency: 'MYR', amount: 1888, rate: '1' }, { currency: 'SGD', amount: 590 }, { currency: 'SGD', amount: -590, rate: '3.2' }, 5]) fails(save(bea, { ...x, id: id('bill'), orig }), 'invalid', JSON.stringify(orig));
  fails(save(bea, { ...x, id: id('bill'), category: 'toString' }), 'invalid');
  // an app from before this: a new name keeps both, a new amount drops the other currency
  const { orig, category, ...plain } = x;
  const v2 = good(save(nash, { ...plain, description: 'Grab' }, 1)).state.expenses[0]; assert.deepEqual([v2.orig.amount, v2.category], [590, 'transport']);
  const v3 = good(save(nash, { ...plain, amount: 2000, payers: { [bea.id]: 2000 } }, 2)).state.expenses[0]; assert.deepEqual([v3.orig, v3.category], [null, 'transport']);
  const gone = good(nash.call('deleteExpense', { id: x.id, deleted: true, baseVersion: 3, opId: id('op') })).state.expenses[0]; assert.equal(gone.category, 'transport');
  // a payment made in the other currency
  const pd = good(save(nash, { ...pay(g, nash, bea, 23463), orig: { currency: 'SGD', amount: 7332, rate: '3.2' } })).state.expenses.find(y => y.type === 'settlement'); assert.equal(pd.orig.amount, 7332);
  clean(m);
});
test('Google’s rates: needs a sign-in, and skips what Google can’t price', () => {
  const { m, nash } = app();
  assert.deepEqual(good(nash.call('rates')).rates, { SGD: 1, MYR: 3.1987, USD: 0.7712, JPY: 118.4, IDR: 12650 });
  fails(m.post({ action: 'rates' }), 'auth');
  m.run('setup'); assert.equal(good(nash.call('rates')).rates.MYR, 3.1987);
  clean(m);
});

test('changing a group’s currency drops a rate that was for the old one', () => {
  const a = app(), { nash } = a, g = a.group(nash, [nash], { currency: 'MYR', convert: { to: 'SGD', rate: '3.2' } });
  const s = good(nash.call('saveGroup', { group: { id: g.id, name: 'Trip', currency: 'USD', memberIds: g.memberIds }, baseVersion: 1, opId: id('op') })).state;
  assert.equal(s.groups[0].convert, null);
});
