/* OweHowMuch backend. Lives inside the Google Sheet (Extensions > Apps Script) next to Core.gs.
   SPEC.md is the contract. Three functions are for you to run by hand: setup, resetOwner, backup.
   Names ending in _ are internal, so Google hides them from the Run menu. */

const OWNER_NAME = 'Nash';                                 // only used the first time setup() runs
const SITE_URL = 'https://keplrx.github.io/owehowmuch/';
const TIME_ZONE = 'Asia/Singapore';

const MAX_BODY = 100 * 1024;                               // bytes
const MAX_TRIES = 5;                                       // wrong PINs before a lock
const LOCK_MS = 15 * 60 * 1000;
const LOCK_WAIT_MS = 15000;
const SESSION_MS = 90 * 24 * 60 * 60 * 1000;                   // then the PIN is needed again
const BACKUP_FOLDER = 'OweHowMuch backups';
const BACKUPS_KEPT = 14;

/* Columns of each tab. Everything before `json` is only there for people to read.
   `json` is the real record, and the only column the script ever reads back. */
const TABS = {
  People: ['Name', 'Role', 'Active', 'PIN set', 'Added', 'json'],
  Groups: ['Name', 'Currency', 'Members', 'Archived', 'Updated by', 'Updated', 'json'],
  Expenses: ['Date', 'Group', 'Description', 'Type', 'Currency', 'Amount', 'Paid by', 'Split', 'Note', 'Deleted', 'Updated by', 'Updated', 'json'],
  Sessions: ['Who', 'Signed in', 'Signed out', 'json'],
  History: ['When', 'Who', 'Action', 'What', 'json']
};

// The only fields a phone is ever sent. Hashes and opIds are left out by not being listed.
const GROUP_FIELDS = ['id', 'name', 'currency', 'memberIds', 'convert', 'archived', 'version', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt'];
const EXPENSE_FIELDS = ['id', 'groupId', 'type', 'description', 'amount', 'currency', 'date', 'payers', 'splitType', 'splitInput', 'shares',
  'note', 'category', 'orig', 'deleted', 'version', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt'];

const ERROR_CODES = ['auth', 'locked', 'pin', 'invalid', 'conflict', 'forbidden', 'notfound', 'changed', 'busy', 'server'];

/* access: 'public' needs no token, 'person' needs one, 'owner' needs the owner's.
   write: true takes the script lock before anything is read. */
const ACTIONS = {
  hello: { access: 'public', write: false, run: hello_ },
  join: { access: 'public', write: true, run: join_ },
  sync: { access: 'person', write: false, run: sync_ },
  history: { access: 'person', write: false, run: history_ },
  rates: { access: 'person', write: false, run: rates_ },
  saveGroup: { access: 'person', write: true, run: saveGroup_ },
  archiveGroup: { access: 'person', write: true, run: archiveGroup_ },
  saveExpense: { access: 'person', write: true, run: saveExpense_ },
  deleteExpense: { access: 'person', write: true, run: deleteExpense_ },
  logout: { access: 'person', write: true, run: logout_ },
  addPerson: { access: 'owner', write: true, run: addPerson_ },
  reissue: { access: 'owner', write: true, run: reissue_ },
  setActive: { access: 'owner', write: true, run: setActive_ }
};

/* ---------- Requests in, replies out ---------- */

function doGet() {
  return ContentService.createTextOutput('OweHowMuch is running. Open the app from your invite link.');
}

function doPost(e) {
  let reply;
  try {
    reply = Object.assign({ ok: true }, handle_(readBody_(e)));
  } catch (err) {
    reply = errorReply_(err);
  }
  return ContentService.createTextOutput(JSON.stringify(reply)).setMimeType(ContentService.MimeType.JSON);
}

function readBody_(e) {
  const post = e && e.postData;
  if (!post || typeof post.contents !== 'string') fail_('invalid', 'That request was empty.');
  if (post.length > MAX_BODY || post.contents.length > MAX_BODY) fail_('invalid', 'That request is too big.');
  let body = null;
  try { body = JSON.parse(post.contents); } catch (ignored) { /* handled on the next line */ }
  if (!isObject_(body)) fail_('invalid', 'That request could not be read.');
  return body;
}

function handle_(body) {
  if (typeof body.action !== 'string' || !has_(ACTIONS, body.action)) fail_('invalid', 'Unknown action.');
  const action = ACTIONS[body.action];
  const work = function () {
    const db = openDb_();
    let who = null;
    if (action.access !== 'public') {
      who = signIn_(db, body.token);
      if (action.access === 'owner' && who.me.role !== 'owner') fail_('forbidden', 'Only the owner can do that.');
    }
    return action.run(db, body, who);
  };
  return action.write ? withLock_(work) : work();
}

function fail_(code, message, extra) {
  const err = new Error(message);
  err.code = code;
  err.extra = extra || {};
  throw err;
}

function errorReply_(err) {
  // Our own errors (and Core's) carry one of the codes in the spec. Anything else is a bug or a Google hiccup.
  if (err && ERROR_CODES.indexOf(err.code) !== -1) {
    return Object.assign({ ok: false, error: err.code, message: err.message }, err.extra);
  }
  console.error('Unexpected error: ' + (err && err.stack || err));
  return { ok: false, error: 'server', message: 'Something went wrong at our end. Try again in a moment.' };
}

/* One writer at a time. Everything is pushed to the Sheet before the next writer is let in. */
function withLock_(work) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(LOCK_WAIT_MS);
  } catch (ignored) {
    fail_('busy', 'Someone else is saving right now. Try again in a moment.');
  }
  try {
    return work();
  } finally {
    try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
  }
}

/* ---------- The Sheet as a small database ---------- */

/* Each tab is read at most once per request. `rev` is read before any tab: a phone that syncs in the
   middle of a save may then get newer data under an older number, which only costs it one extra sync. */
function openDb_() {
  const ss = SpreadsheetApp.getActive();
  if (!ss) throw new Error('This script must live inside a Google Sheet (Extensions > Apps Script).');
  const db = { ss: ss, rev: Number(props_().getProperty('REV')) || 0, tables: Object.create(null) };
  db.table = function (tab) { return db.tables[tab] || (db.tables[tab] = readTable_(ss, tab)); };
  return db;
}

function readTable_(ss, tab) {
  const sheet = ss.getSheetByName(tab);
  if (!sheet) throw new Error('The ' + tab + ' tab is missing. Run setup().');
  const jsonCol = TABS[tab].length;
  const lastRow = Math.max(sheet.getLastRow(), 1);
  const cells = sheet.getRange(1, jsonCol, lastRow, 1).getValues();
  // If columns were moved by hand, stop rather than write over the wrong cells.
  if (cells[0][0] !== 'json') throw new Error('The ' + tab + ' tab has moved or missing columns.');

  const table = { sheet: sheet, records: [], rowOf: Object.create(null), byKey: Object.create(null), nextRow: lastRow + 1, badRows: 0 };
  for (let i = 1; i < cells.length; i++) {
    if (cells[i][0] === '') continue;
    let rec = null;
    try { rec = JSON.parse(cells[i][0]); } catch (ignored) { /* counted below */ }
    const key = isObject_(rec) && isSound_(tab, rec) ? keyOf_(tab, rec) : null;
    if (key === null || (tab !== 'History' && table.byKey[key])) {
      table.badRows++;
      // Say where, never what: the cell may hold a hash.
      console.error('Skipped ' + tab + ' row ' + (i + 1) + ': the json cell is damaged or a duplicate.');
      continue;
    }
    table.records.push(rec);
    table.byKey[key] = rec;
    table.rowOf[key] = i + 1;
  }
  return table;
}

function keyOf_(tab, rec) { return tab === 'Sessions' ? rec.tokenHash : rec.id; }

/* Is this record whole enough to use? Guards against hand edits. An expense that doesn't add up is skipped too. */
function isSound_(tab, r) {
  if (tab === 'Sessions') return typeof r.tokenHash === 'string' && r.tokenHash !== '' && isId_(r.personId);
  if (!isId_(r.id)) return false;
  if (tab === 'People') return typeof r.name === 'string' && typeof r.codeHash === 'string';
  if (tab === 'Groups') return Array.isArray(r.memberIds) && r.memberIds.every(isId_) && has_(Core.CURRENCIES, r.currency) && isCount_(r.version);
  if (tab === 'Expenses') {
    return isId_(r.groupId) && has_(Core.CURRENCIES, r.currency) && isCount_(r.version) && isObject_(r.splitInput) &&
      addsUp_(r.payers, r.amount) && addsUp_(r.shares, r.amount);
  }
  return isCount_(r.at); // History
}

function addsUp_(map, total) {
  return isObject_(map) && Object.keys(map).every(function (k) { return isId_(k) && isCount_(map[k]); }) && sum_(map) === total;
}

/* Write one record: over its own row if it has one, otherwise at the bottom. */
function put_(db, tab, rec) {
  const table = db.table(tab);
  const key = keyOf_(tab, rec);
  const cells = readable_(db, tab, rec).concat(JSON.stringify(rec)).map(asText_);
  if (table.rowOf[key]) {
    table.sheet.getRange(table.rowOf[key], 1, 1, cells.length).setValues([cells]);
    table.records[table.records.indexOf(table.byKey[key])] = rec;
  } else {
    table.sheet.appendRow(cells);
    table.records.push(rec);
    table.rowOf[key] = table.nextRow++;
  }
  table.byKey[key] = rec;
}

/* The leading apostrophe tells Sheets "plain text, leave it alone": no formulas, dates or numbers.
   It isn't part of the value and doesn't come back when the cell is read. */
function asText_(value) { return "'" + String(value); }

/* The columns for humans. Names rather than ids, "12.50" rather than 1250. */
function readable_(db, tab, r) {
  if (tab === 'People') return [r.name, r.role, yesNo_(r.active), yesNo_(r.pinHash), when_(r.createdAt)];
  if (tab === 'Sessions') return [nameOf_(db, r.personId), when_(r.createdAt), yesNo_(r.revoked)];
  if (tab === 'Groups') {
    return [r.name, r.currency, r.memberIds.map(function (id) { return nameOf_(db, id); }).join(', '), yesNo_(r.archived), nameOf_(db, r.updatedBy), when_(r.updatedAt)];
  }
  const group = db.table('Groups').byKey[r.groupId];
  return [r.date, group ? group.name : '?', r.description, r.type, r.currency, Core.plain(r.amount, r.currency),
    amounts_(db, r.payers, r.currency), amounts_(db, r.shares, r.currency), r.note, yesNo_(r.deleted), nameOf_(db, r.updatedBy), when_(r.updatedAt)];
}

function yesNo_(value) { return value ? 'yes' : 'no'; }
function when_(ms) { return Utilities.formatDate(new Date(ms), TIME_ZONE, 'yyyy-MM-dd HH:mm'); }
function nameOf_(db, id) { const p = db.table('People').byKey[id]; return p ? p.name : '?'; }
function amounts_(db, map, currency) { // "Nash 12.50, Bea 3.00"
  return Object.keys(map).map(function (id) { return nameOf_(db, id) + ' ' + Core.plain(map[id], currency); }).join(', ');
}

/* Add a line to History. It is written straight to the bottom, so the tab needn't be read.
   `record` must already be the public version: no hashes. */
function log_(db, by, action, id, what, record, opId) {
  const at = Date.now();
  const entry = { id: id, at: at, by: by, action: action, record: record, opId: opId || '' };
  const sheet = db.ss.getSheetByName('History');
  if (!sheet) throw new Error('The History tab is missing. Run setup().');
  sheet.appendRow([when_(at), nameOf_(db, by), action, what, JSON.stringify(entry)].map(asText_));
}

/* Last step of every write. The Sheet is flushed first, so nobody can see the new number with old data. */
function bump_(db) {
  SpreadsheetApp.flush();
  db.rev = (Number(props_().getProperty('REV')) || 0) + 1;
  props_().setProperty('REV', String(db.rev));
}

/* Save a group or expense, note it in History, and return what the phone needs. */
function commit_(db, tab, me, rec, action) {
  put_(db, tab, rec);
  logRecord_(db, tab, me, rec, action);
  bump_(db);
  return { state: state_(db, me) };
}

function logRecord_(db, tab, me, rec, action) {
  const what = tab === 'Groups' ? rec.name : rec.description + ', ' + Core.plain(rec.amount, rec.currency) + ' ' + rec.currency;
  log_(db, me.id, action, rec.id, what, view_(tab, rec), rec.opId);
}

/* The same request arrived twice (the phone never heard back). Don't write the record again, but finish
   the job if the first run died half way: add the missing History line and bump rev. */
function replay_(db, tab, me, rec, action) {
  const logged = db.table('History').records.some(function (h) { return h.id === rec.id && h.opId === rec.opId; });
  if (!logged) logRecord_(db, tab, me, rec, action);
  bump_(db);
  return { state: state_(db, me) };
}

/* ---------- What phones get to see ---------- */

function pick_(rec, fields) {
  const out = {};
  fields.forEach(function (f) { out[f] = rec[f]; });
  return out;
}
function view_(tab, rec) { return pick_(rec, tab === 'Groups' ? GROUP_FIELDS : EXPENSE_FIELDS); }
function personView_(p) { return { id: p.id, name: p.name, role: p.role, active: p.active === true, joined: !!p.pinHash }; }

function state_(db, me) {
  const groups = db.table('Groups').records.filter(function (g) { return g.memberIds.indexOf(me.id) !== -1; });
  const mine = Object.create(null);
  groups.forEach(function (g) { mine[g.id] = true; });
  return {
    rev: db.rev,
    me: me.id,
    debts: 'simplified', // tells phones how this version works out who owes whom
    api: 2,              // 2: converting, and categories
    people: db.table('People').records.map(personView_),
    groups: groups.map(function (g) { return view_('Groups', g); }),
    expenses: db.table('Expenses').records.filter(function (x) { return mine[x.groupId]; }).map(function (x) { return view_('Expenses', x); })
  };
}

/* ---------- Secrets ---------- */

function props_() { return PropertiesService.getScriptProperties(); }

/* One-way fingerprint of a secret. `kind` keeps codes, PINs and tokens from standing in for each other. */
function hmac_(kind, value) {
  const pepper = props_().getProperty('PEPPER');
  if (!pepper) throw new Error('PEPPER is missing. Run setup().');
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(kind + ':' + value, pepper));
}
function pinHash_(person, pin) { return hmac_('pin', person.pinSalt + ':' + pin); }

/* 32 url-safe characters. Google's UUIDs are the one source of secure randomness here, so mix several. */
function secret_() {
  const seed = [1, 2, 3, 4].map(function () { return Utilities.getUuid(); }).join('');
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, seed)).slice(0, 32);
}

/* Compare without stopping at the first difference, so timing gives nothing away. */
function same_(a, b) {
  a = String(a); b = String(b);
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

function isSecret_(s) { return typeof s === 'string' && /^[A-Za-z0-9_-]{32}$/.test(s); }

function personByCode_(db, code) {
  let found = null;
  if (isSecret_(code)) {
    const hash = hmac_('code', code);
    db.table('People').records.forEach(function (p) { if (same_(p.codeHash, hash)) found = p; });
  }
  if (!found || found.active !== true) fail_('auth', 'This invite link doesn’t work any more. Ask for a new one.');
  return found;
}

function signIn_(db, token) {
  let session = null;
  if (isSecret_(token)) {
    const hash = hmac_('token', token);
    db.table('Sessions').records.forEach(function (s) { if (same_(s.tokenHash, hash)) session = s; });
  }
  const live = session && session.revoked === false && Date.now() - session.createdAt < SESSION_MS; // no date counts as expired
  const me = live ? db.table('People').byKey[session.personId] : null;
  if (!me || me.active !== true) fail_('auth', 'You’re signed out. Open your invite link again.');
  return { me: me, session: session };
}

function revokeSessions_(db, personId) {
  db.table('Sessions').records.slice().forEach(function (s) {
    if (s.personId === personId && s.revoked === false) put_(db, 'Sessions', Object.assign({}, s, { revoked: true }));
  });
}

/* ---------- Public actions ---------- */

function hello_(db, body) {
  const person = personByCode_(db, body.code);
  return { name: person.name, hasPin: !!person.pinHash };
}

/* Runs inside the lock, so a burst of guesses is counted one at a time. */
function join_(db, body) {
  const person = Object.assign({}, personByCode_(db, body.code));
  const now = Date.now();
  if (typeof body.pin !== 'string' || !/^[0-9]{6}$/.test(body.pin)) fail_('invalid', 'Your PIN is 6 digits.');
  if (person.lockedUntil > now) tooManyTries_(person);

  const firstTime = !person.pinHash;
  if (firstTime) {
    person.pinSalt = secret_();
    person.pinHash = pinHash_(person, body.pin);
  } else if (!same_(person.pinHash, pinHash_(person, body.pin))) {
    person.fails = (person.fails || 0) + 1;
    const left = MAX_TRIES - person.fails;
    if (left <= 0) { person.fails = 0; person.lockedUntil = now + LOCK_MS; }
    put_(db, 'People', person);
    if (left <= 0) log_(db, person.id, 'locked out', person.id, person.name, personView_(person));
    bump_(db);
    if (left <= 0) tooManyTries_(person);
    fail_('pin', 'That PIN isn’t right.', { left: left });
  }
  if (firstTime || person.fails || person.lockedUntil) {
    person.fails = 0;
    person.lockedUntil = 0;
    put_(db, 'People', person);
  }

  const token = secret_();
  put_(db, 'Sessions', { tokenHash: hmac_('token', token), personId: person.id, createdAt: now, revoked: false });
  log_(db, person.id, firstTime ? 'joined' : 'signed in', person.id, person.name, personView_(person));
  bump_(db);
  return { token: token, state: state_(db, person) };
}

function tooManyTries_(person) {
  fail_('locked', 'Too many wrong PINs. Try again in a few minutes.', { retryAt: person.lockedUntil });
}

/* ---------- Actions for anyone signed in ---------- */

function sync_(db, body, who) {
  if (body.rev === db.rev) return { unchanged: true, rev: db.rev };
  return { state: state_(db, who.me) };
}

function logout_(db, body, who) {
  put_(db, 'Sessions', Object.assign({}, who.session, { revoked: true }));
  log_(db, who.me.id, 'signed out', who.me.id, who.me.name, personView_(who.me));
  bump_(db);
  return {};
}

/* `id` may be an expense or a group. */
function history_(db, body, who) {
  const id = needId_(body.id);
  const expense = db.table('Expenses').byKey[id];
  const group = db.table('Groups').byKey[expense ? expense.groupId : id];
  if (!group) fail_('notfound', 'That can’t be found.');
  needMember_(group, who.me);
  const items = db.table('History').records.filter(function (h) { return h.id === id; }).reverse();
  return { items: items.map(function (h) { return { at: h.at, by: h.by, action: h.action, record: h.record }; }) };
}

function saveGroup_(db, body, who) {
  const me = who.me;
  const input = needObject_(body.group);
  const id = needId_(input.id);
  const opId = needId_(body.opId);
  const old = db.table('Groups').byKey[id];

  // Checked before membership: you may have just taken yourself out of the group.
  if (old && old.opId === opId && old.updatedBy === me.id) return replay_(db, 'Groups', me, old, old.version === 1 ? 'created' : 'edited');
  if (old) needMember_(old, me);
  needVersion_('Groups', old, body.baseVersion);

  const name = needText_(input.name, 1, 60, 'group name');
  const currency = needCurrency_(input.currency);
  const memberIds = needMembers_(db, input.memberIds, old);

  if (old) {
    const bills = billsIn_(db, id);
    if (currency !== old.currency && bills.length) fail_('invalid', 'The currency can’t change once a group has expenses.');
    needSettled_(db, bills, old.memberIds.filter(function (m) { return memberIds.indexOf(m) === -1; }));
  } else if (memberIds.indexOf(me.id) === -1) {
    fail_('invalid', 'You need to be in the group yourself.');
  }
  const rec = stamp_(old, { id: id, name: name, currency: currency, memberIds: memberIds,
    convert: needConvert_(input.convert === undefined && old && old.currency === currency ? old.convert : input.convert, currency), archived: old ? old.archived === true : false }, me, opId);
  return commit_(db, 'Groups', me, rec, old ? 'edited' : 'created');
}

/* How a group's debts are shown in another currency. The debts themselves never change. An app from before this leaves it out. */
function needConvert_(c, currency) {
  if (c === undefined || c === null) return null;
  needObject_(c);
  if (needCurrency_(c.to) === currency) return null; // the group's own currency has just become this one
  return { to: c.to, rate: needRate_(c.rate) };
}
function needRate_(rate) {
  const clean = typeof rate === 'string' && rate.length < 30 ? Core.cleanRate(rate) : null;
  if (!clean) fail_('invalid', 'Check the exchange rate.');
  return clean;
}

/* What was really paid, when that was in another currency. Kept with its own rate, so a later rate can't rewrite it. */
function needOrig_(o, amount, currency) {
  if (o === undefined || o === null) return null;
  needObject_(o);
  const other = needCurrency_(o.currency), rate = needRate_(o.rate);
  if (other === currency || !isCount_(o.amount) || o.amount < 1 || o.amount > Core.MAX_AMOUNT) fail_('invalid', 'Check the amount in the other currency.');
  if (Core.convert(amount, currency, other, rate) !== o.amount && Core.unconvert(o.amount, currency, other, rate) !== amount) {
    fail_('invalid', 'The two amounts don’t match at that rate.');
  }
  return { currency: other, amount: o.amount, rate: rate };
}

/* Google's latest rates, as how much one Singapore dollar buys. A currency Google can't price right now is left out. */
function rates_(db) {
  const sheet = db.ss.getSheetByName('Rates'), out = {};
  if (sheet) sheet.getRange(2, 1, Object.keys(Core.CURRENCIES).length, 2).getValues().forEach(function (row) {
    if (has_(Core.CURRENCIES, row[0]) && typeof row[1] === 'number' && row[1] > 0) out[row[0]] = row[1];
  });
  return { rates: out };
}

function archiveGroup_(db, body, who) {
  const me = who.me;
  const old = db.table('Groups').byKey[needId_(body.id)];
  const opId = needId_(body.opId);
  if (!old) fail_('notfound', 'That group can’t be found.');
  needMember_(old, me);
  if (old.opId === opId) return replay_(db, 'Groups', me, old, old.archived ? 'archived' : 'unarchived');
  needVersion_('Groups', old, body.baseVersion);
  const archived = needBoolean_(body.archived);
  const rec = stamp_(old, Object.assign(pick_(old, GROUP_FIELDS), { archived: archived }), me, opId);
  return commit_(db, 'Groups', me, rec, archived ? 'archived' : 'unarchived');
}

function saveExpense_(db, body, who) {
  const me = who.me;
  const input = needObject_(body.expense);
  const id = needId_(input.id);
  const groupId = needId_(input.groupId);
  const opId = needId_(body.opId);
  const old = db.table('Expenses').byKey[id];

  // For an existing expense, permission comes from the group it is really in, not the one the phone names.
  const group = db.table('Groups').byKey[old ? old.groupId : groupId];
  if (!group) fail_('notfound', 'That group can’t be found.');
  needMember_(group, me);
  if (old && old.opId === opId) return replay_(db, 'Expenses', me, old, old.version === 1 ? 'created' : 'edited');
  needVersion_('Expenses', old, body.baseVersion);
  if (group.archived) fail_('invalid', 'This group is archived. Unarchive it first.');
  if (old && old.deleted) fail_('invalid', 'This expense was deleted. Restore it first.');
  if (old && old.groupId !== groupId) fail_('invalid', 'An expense can’t move to another group.');
  if (input.type !== 'expense' && input.type !== 'settlement') fail_('invalid', 'Unknown kind of expense.');
  if (old && old.type !== input.type) fail_('invalid', 'An expense can’t become a payment, or the other way round.');

  const currency = needCurrency_(input.currency);
  if (currency !== group.currency) fail_('invalid', 'Use the group’s currency.');
  const amount = input.amount;
  if (!isCount_(amount) || amount < 1 || amount > Core.MAX_AMOUNT) fail_('invalid', 'Enter an amount above zero.');

  let allowed = group.memberIds.concat(old ? Object.keys(old.payers) : [], old ? Object.keys(old.splitInput) : []);
  if (input.type === 'settlement') { // someone who has left can still clear an old debt
    billsIn_(db, group.id).forEach(function (x) { allowed = allowed.concat(Object.keys(x.payers), Object.keys(x.shares)); });
  }
  const payers = needPersonMap_(input.payers, allowed, 'Choose who paid.');
  if (sum_(payers) !== amount) fail_('invalid', 'What people paid doesn’t add up to the total.');
  const splitInput = needPersonMap_(input.splitInput, allowed, 'Choose who is sharing this.');
  if (input.splitType === 'equal') Object.keys(splitInput).forEach(function (p) { splitInput[p] = 1; });
  if (input.type === 'settlement') needSettlement_(input.splitType, payers, splitInput);
  // Two people recording the same payment would turn the debt round, so the phone says what debt it was looking at.
  if (input.type === 'settlement' && !old && body.owedSeen !== undefined) {
    const from = Object.keys(payers)[0], to = Object.keys(splitInput)[0];
    const now = Core.debts(billsIn_(db, group.id)).filter(function (x) { return x.from === from && x.to === to && x.currency === currency; })[0];
    if ((now ? now.amount : 0) !== body.owedSeen) fail_('changed', 'This debt has just changed. Check the new amount.');
  }

  const rec = stamp_(old, {
    id: id, groupId: groupId, type: input.type,
    description: needText_(input.description, 1, 120, 'description'),
    amount: amount, currency: currency, date: needDate_(input.date),
    payers: payers, splitType: input.splitType, splitInput: splitInput,
    shares: Core.split(amount, input.splitType, splitInput, id), // always worked out here, whatever the phone sent
    note: needText_(input.note === undefined ? '' : input.note, 0, 500, 'note'),
    category: needCategory_(input.category === undefined && old ? old.category : input.category),
    // An app from before this leaves it out: keep it only while the amount it explains is the same.
    orig: needOrig_(input.orig === undefined && old && old.amount === amount ? old.orig : input.orig, amount, currency),
    deleted: false
  }, me, opId);
  return commit_(db, 'Expenses', me, rec, old ? 'edited' : 'created');
}

function deleteExpense_(db, body, who) {
  const me = who.me;
  const old = db.table('Expenses').byKey[needId_(body.id)];
  const opId = needId_(body.opId);
  const group = old && db.table('Groups').byKey[old.groupId];
  if (!group) fail_('notfound', 'That expense can’t be found.');
  needMember_(group, me);
  if (old.opId === opId) return replay_(db, 'Expenses', me, old, old.deleted ? 'deleted' : 'restored');
  needVersion_('Expenses', old, body.baseVersion);
  if (group.archived) fail_('invalid', 'This group is archived. Unarchive it first.');
  const deleted = needBoolean_(body.deleted);
  const rec = stamp_(old, Object.assign(pick_(old, EXPENSE_FIELDS), { deleted: deleted }), me, opId);
  return commit_(db, 'Expenses', me, rec, deleted ? 'deleted' : 'restored');
}

/* Version number, who and when. */
function stamp_(old, rec, me, opId) {
  const now = Date.now();
  return Object.assign(rec, {
    version: old ? old.version + 1 : 1,
    createdBy: old ? old.createdBy : me.id, createdAt: old ? old.createdAt : now,
    updatedBy: me.id, updatedAt: now, opId: opId
  });
}

/* ---------- Owner actions ---------- */

function addPerson_(db, body, who) {
  const id = needId_(body.id);
  const opId = needId_(body.opId);
  const name = needText_(body.name, 1, 40, 'name');
  const old = db.table('People').byKey[id];
  if (old && (old.opId !== opId || old.pinHash)) fail_('conflict', 'That person has already been added.', { current: personView_(old) });
  // Sent twice: the first code never reached the phone, and only its fingerprint is kept, so make a new one.
  const code = secret_();
  const person = old ? Object.assign({}, old, { codeHash: hmac_('code', code) }) : newPerson_(id, name, 'friend', code, opId);
  put_(db, 'People', person);
  log_(db, who.me.id, old ? 'new invite' : 'added person', id, person.name, personView_(person));
  bump_(db);
  return { code: code, state: state_(db, who.me) };
}

function newPerson_(id, name, role, code, opId) {
  return { id: id, name: name, role: role, active: true, codeHash: hmac_('code', code), pinHash: null, pinSalt: secret_(),
    fails: 0, lockedUntil: 0, createdAt: Date.now(), opId: opId };
}

function reissue_(db, body, who) {
  const person = needPerson_(db, body.id);
  const code = secret_();
  if (person.role === 'owner') writeOwnerCode_(db.ss, code); // keep the Start tab's link working
  const fresh = newInvite_(db, person, code, who.me.id);
  return { code: code, state: state_(db, fresh.id === who.me.id ? fresh : who.me) };
}

/* New code, no PIN, signed out everywhere. */
function newInvite_(db, person, code, by) {
  // opId is cleared so a late repeat of the original addPerson can't cancel this newer code.
  const fresh = Object.assign({}, person, { codeHash: hmac_('code', code), pinHash: null, pinSalt: secret_(), fails: 0, lockedUntil: 0, opId: '' });
  put_(db, 'People', fresh);
  revokeSessions_(db, person.id);
  log_(db, by, 'new invite', person.id, person.name, personView_(fresh));
  bump_(db);
  return fresh;
}

function setActive_(db, body, who) {
  const person = needPerson_(db, body.id);
  const active = needBoolean_(body.active);
  if (person.role === 'owner' && !active) fail_('invalid', 'The owner can’t be switched off.');
  if (person.active !== active) {
    const changed = Object.assign({}, person, { active: active });
    put_(db, 'People', changed);
    log_(db, who.me.id, active ? 'switched on' : 'switched off', person.id, person.name, personView_(changed));
  }
  bump_(db);
  return { state: state_(db, who.me) };
}

/* ---------- Checks. Each returns the cleaned value or stops the request ---------- */

function has_(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
function isObject_(o) { return typeof o === 'object' && o !== null && !Array.isArray(o); }
function isCount_(n) { return Number.isSafeInteger(n) && n >= 0; }
function sum_(map) { return Object.keys(map).reduce(function (t, k) { return t + map[k]; }, 0); }

/* Ids become object keys, so names JavaScript already uses ("constructor", "__proto__") are refused. */
function isId_(s) { return typeof s === 'string' && /^[A-Za-z0-9_-]{8,40}$/.test(s) && !(s in {}); }

function needId_(s) { if (!isId_(s)) fail_('invalid', 'That request has a bad id.'); return s; }
function needObject_(o) { if (!isObject_(o)) fail_('invalid', 'That request is missing something.'); return o; }
function needBoolean_(b) { if (typeof b !== 'boolean') fail_('invalid', 'That request is missing something.'); return b; }

function needText_(value, min, max, label) {
  if (typeof value !== 'string') fail_('invalid', 'Enter a ' + label + '.');
  // Line breaks and tabs become spaces. Other control characters, broken emoji halves, and invisible
  // characters that can reverse or hide text are dropped.
  const text = value.replace(/[\t\r\n\u2028\u2029]+/g, ' ').replace(/[\p{Cc}\p{Cs}\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/gu, '').trim();
  if (text.length < min) fail_('invalid', 'Enter a ' + label + '.');
  if (text.length > max) fail_('invalid', 'That ' + label + ' is too long. The limit is ' + max + ' characters.');
  return text;
}

function needCurrency_(c) {
  if (typeof c !== 'string' || !has_(Core.CURRENCIES, c)) fail_('invalid', 'That currency isn’t supported.');
  return c;
}

function needDate_(d) {
  if (typeof d !== 'string' || !Core.validDate(d)) fail_('invalid', 'Enter a real date.');
  const today = Utilities.formatDate(new Date(), TIME_ZONE, 'yyyy-MM-dd');
  const limit = (Number(today.slice(0, 4)) + 1) + today.slice(4);
  if (d > limit) fail_('invalid', 'That date is too far ahead.');
  return d;
}

function needPerson_(db, id) {
  const person = db.table('People').byKey[needId_(id)];
  if (!person) fail_('notfound', 'That person can’t be found.');
  return person;
}

function needMember_(group, me) {
  if (group.memberIds.indexOf(me.id) === -1) fail_('forbidden', 'You’re not in that group.');
}

/* Has someone else changed it since this phone last looked? Only call after needMember_: it sends the record back. */
function needVersion_(tab, old, baseVersion) {
  if (!isCount_(baseVersion)) fail_('invalid', 'That request is missing something.');
  if (!old && baseVersion > 0) fail_('notfound', 'That can’t be found.');
  if (old && old.version !== baseVersion) fail_('conflict', 'Someone changed this before you saved.', { current: view_(tab, old) });
}

function needCategory_(c) {
  if (c === undefined || c === null || c === '') return '';
  if (typeof c !== 'string' || !has_(Core.CATEGORIES, c)) fail_('invalid', 'That category isn’t on the list.');
  return c;
}

function needMembers_(db, ids, old) {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 50) fail_('invalid', 'A group needs 1 to 50 people.');
  const people = db.table('People').byKey;
  const seen = Object.create(null);
  return ids.map(function (id) {
    needId_(id);
    if (seen[id]) fail_('invalid', 'Someone is in that list twice.');
    seen[id] = true;
    const already = old && old.memberIds.indexOf(id) !== -1;
    if (!already && !(people[id] && people[id].active === true)) fail_('invalid', 'Someone in that list can’t be added.');
    return id;
  });
}

function billsIn_(db, groupId) { return db.table('Expenses').records.filter(function (x) { return x.groupId === groupId; }); }

/* Nobody leaves a group while they owe or are owed. */
function needSettled_(db, bills, leaving) {
  if (!leaving.length) return;
  Core.debts(bills).forEach(function (d) {
    const id = leaving.indexOf(d.from) !== -1 ? d.from : leaving.indexOf(d.to) !== -1 ? d.to : null;
    if (id) fail_('invalid', nameOf_(db, id) + ' still has a balance in this group. Settle up first.');
  });
}

/* {personId: whole number}. Zeros are dropped. */
function needPersonMap_(map, allowed, message) {
  if (!isObject_(map)) fail_('invalid', message);
  const out = {};
  const ids = Object.keys(map);
  if (ids.length > 100) fail_('invalid', 'That is too many people for one bill.');
  ids.forEach(function (id) {
    if (!isId_(id) || allowed.indexOf(id) === -1) fail_('invalid', 'Someone on this bill isn’t in the group.');
    if (!isCount_(map[id]) || map[id] > Core.MAX_AMOUNT) fail_('invalid', 'Use whole, positive numbers.');
    if (map[id] > 0) out[id] = map[id];
  });
  if (!Object.keys(out).length) fail_('invalid', message);
  return out;
}

function needSettlement_(splitType, payers, splitInput) {
  const from = Object.keys(payers), to = Object.keys(splitInput);
  if (splitType !== 'exact' || from.length !== 1 || to.length !== 1 || from[0] === to[0]) {
    fail_('invalid', 'A payment goes from one person to one other person.');
  }
}

/* ---------- Run by hand from the editor ---------- */

/* Safe to run again at any time: it only adds what is missing. */
function setup() {
  const ss = SpreadsheetApp.getActive();
  if (!ss) throw new Error('Open the Sheet, then Extensions > Apps Script, and run setup() from there.');
  ss.setSpreadsheetTimeZone(TIME_ZONE);
  withLock_(function () {
    if (!props_().getProperty('PEPPER')) props_().setProperty('PEPPER', secret_() + secret_());
    if (!props_().getProperty('REV')) props_().setProperty('REV', '1');
    Object.keys(TABS).forEach(function (tab) { makeTab_(ss, tab); });
    makeStartTab_(ss);
    makeRatesTab_(ss);

    const db = openDb_();
    const owner = findOwner_(db);
    if (!owner) {
      const code = secret_();
      writeOwnerCode_(ss, code); // first, so a crash here just means running setup() again
      const name = needText_(OWNER_NAME, 1, 40, 'name');
      const person = newPerson_('p' + Utilities.getUuid().replace(/-/g, ''), name, 'owner', code, '');
      put_(db, 'People', person);
      log_(db, person.id, 'added person', person.id, name, personView_(person));
      bump_(db);
    } else if (!same_(hmac_('code', startCell_(ss, 'code').getValue()), owner.codeHash)) {
      console.warn('The code on the Start tab isn’t the owner’s current one. Run resetOwner() to get a new link.');
    }
  });
  installBackupTrigger_();
  console.log('Setup finished. The Start tab has your next steps.');
}

/* Locked out, or your link got out? Run this: new link on the Start tab, PIN cleared, signed out everywhere. */
function resetOwner() {
  withLock_(function () {
    const db = openDb_();
    const owner = findOwner_(db);
    if (!owner) throw new Error('There is no owner yet. Run setup() first.');
    makeStartTab_(db.ss);
    const code = secret_();
    writeOwnerCode_(db.ss, code);
    newInvite_(db, Object.assign({}, owner, { active: true }), code, owner.id);
  });
  console.log('Done. Your new invite link is on the Start tab.');
}

function findOwner_(db) {
  const people = db.table('People');
  const owner = people.records.filter(function (p) { return p.role === 'owner'; })[0];
  // A damaged row could be the owner's. Making a second owner would hide the problem, so stop.
  if (!owner && people.badRows) throw new Error('A row in the People tab is damaged. Fix it from a backup, then run this again.');
  return owner || null;
}

function makeTab_(ss, tab) {
  const sheet = ss.getSheetByName(tab) || ss.insertSheet(tab);
  if (sheet.getLastRow() === 0) sheet.getRange(1, 1, 1, TABS[tab].length).setValues([TABS[tab]]).setFontWeight('bold');
  sheet.setFrozenRows(1);
}

/* Start tab. The owner's code sits here in plain sight on purpose: the Sheet is private to the owner, who
   needs some way to get in. Anyone you share the Sheet with could sign in as you, so don't share it. */
const START_CELLS = { url: 'B3', code: 'B4', link: 'B5' };
function startCell_(ss, name) { return ss.getSheetByName('Start').getRange(START_CELLS[name]); }

function makeStartTab_(ss) {
  const sheet = ss.getSheetByName('Start') || ss.insertSheet('Start', 0);
  sheet.setFrozenRows(1);
  sheet.getRange('A1:B1').setValues([['OweHowMuch', 'Private. Don’t share this Sheet: it holds your sign-in link.']]).setFontWeight('bold');
  // Labels only. B3 and B4 are left alone so running setup() again keeps your link.
  sheet.getRange('A3:A5').setValues([['1. Paste your web app link here (it ends in /exec)'], ['Your private code (leave this)'], ['2. Open this link on your phone']]);
  startCell_(ss, 'link').setFormula('=IFERROR("' + SITE_URL + '#i="&REGEXEXTRACT(' + START_CELLS.url + ',"/s/([^/]+)/exec")&"."&' + START_CELLS.code +
    ',"Your invite link shows here once B3 has the /exec link.")');
}

/* Google keeps these up to date by itself, which saves asking for permission to reach other websites. */
function makeRatesTab_(ss) {
  const sheet = ss.getSheetByName('Rates') || ss.insertSheet('Rates');
  sheet.setFrozenRows(1);
  sheet.getRange('A1:B1').setValues([['Currency', 'S$1 buys (from Google)']]).setFontWeight('bold');
  Object.keys(Core.CURRENCIES).forEach(function (c, i) {
    sheet.getRange(i + 2, 1).setValue(c);
    if (c === 'SGD') sheet.getRange(i + 2, 2).setValue(1);
    else sheet.getRange(i + 2, 2).setFormula('=IFERROR(GOOGLEFINANCE("CURRENCY:SGD' + c + '"),"")');
  });
}

function writeOwnerCode_(ss, code) {
  if (!ss.getSheetByName('Start')) makeStartTab_(ss);
  startCell_(ss, 'code').setValue(asText_(code));
}

/* ---------- Nightly backup ---------- */

function installBackupTrigger_() {
  const mine = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'backup'; });
  mine.slice(1).forEach(function (t) { ScriptApp.deleteTrigger(t); });
  if (!mine.length) ScriptApp.newTrigger('backup').timeBased().everyDays(1).atHour(4).create();
}

/* Copies the whole Sheet into a Drive folder, then bins the oldest copies beyond 14.
   It keeps a list of the copies it made, and only ever bins files on that list that are still in that folder. */
function backup() {
  const ss = SpreadsheetApp.getActive();
  const folder = backupFolder_();
  const stamp = Utilities.formatDate(new Date(), TIME_ZONE, 'yyyy-MM-dd HH.mm');
  const list = withLock_(function () { // no saves while the copy is being made
    SpreadsheetApp.flush();
    const copy = DriveApp.getFileById(ss.getId()).makeCopy('OweHowMuch ' + stamp, folder);
    const ids = JSON.parse(props_().getProperty('BACKUP_IDS') || '[]').concat(copy.getId()); // oldest first
    props_().setProperty('BACKUP_IDS', JSON.stringify(ids));
    return ids;
  });
  const extra = list.slice(0, Math.max(0, list.length - BACKUPS_KEPT));
  extra.forEach(function (id) { binCopy_(id, folder.getId()); });
  props_().setProperty('BACKUP_IDS', JSON.stringify(list.slice(extra.length)));
}

function binCopy_(id, folderId) {
  try {
    const file = DriveApp.getFileById(id);
    const parents = file.getParents();
    let ours = false;
    while (parents.hasNext()) if (parents.next().getId() === folderId) ours = true;
    if (ours) file.setTrashed(true); // Drive's bin, recoverable for 30 days
  } catch (err) {
    console.warn('An old backup could not be binned, so it was left alone: ' + err.message);
  }
}

function backupFolder_() {
  const id = props_().getProperty('BACKUP_FOLDER_ID');
  if (id) {
    try {
      const folder = DriveApp.getFolderById(id);
      if (!folder.isTrashed()) return folder;
    } catch (ignored) { /* deleted for good: make another */ }
  }
  const made = DriveApp.createFolder(BACKUP_FOLDER);
  props_().setProperty('BACKUP_FOLDER_ID', made.getId());
  return made;
}
