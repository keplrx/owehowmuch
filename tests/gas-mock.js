/* A small stand-in for Google Apps Script. Runs the real backend/Code.gs and backend/Core.gs in memory.
   Strict where Google is strict, and it notes writes made without the lock or left unflushed. */
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), crypto = require('node:crypto');

const BACKEND = path.join(__dirname, '..', 'backend');
const CELL_LIMIT = 50000;

/* What Sheets does with a typed or script-written value. */
function parseCell(v) {
  if (v === null || v === undefined || v === '') return { value: '', formula: '' };
  if (typeof v !== 'string') return { value: v, formula: '' };
  if (v.length > CELL_LIMIT) throw new Error('Your input contains more than the maximum of 50000 characters in a single cell.');
  if (v[0] === "'") return { value: v.slice(1), formula: '' };
  if (/^[=+]./.test(v) || /^-[^\d.]/.test(v)) return { value: '#ERROR!', formula: v[0] === '=' ? v : '=' + v };
  const t = v.trim();
  if (/^[-$]?\d[\d,]*(\.\d*)?(e[+-]?\d+)?%?$/i.test(t)) return { value: t.endsWith('%') ? parseFloat(t) / 100 : Number(t.replace(/[$,]/g, '')), formula: '' };
  if (/^(true|false)$/i.test(t)) return { value: t.toLowerCase() === 'true', formula: '' };
  if (/^\d{1,4}[-/]\d{1,2}([-/]\d{1,4})?( \d{1,2}:\d{2})?$/.test(t) && !isNaN(new Date(t))) return { value: new Date(t), formula: '' };
  return { value: v, formula: '' };
}

function a1(ref) {
  const m = /^([A-Z])(\d+)(?::([A-Z])(\d+))?$/.exec(ref);
  if (!m) throw new Error('Range not found: ' + ref);
  const c = m[1].charCodeAt(0) - 64, r = +m[2];
  return [r, c, m[3] ? +m[4] - r + 1 : 1, m[3] ? m[3].charCodeAt(0) - 64 - c + 1 : 1];
}

function createMock(options = {}) {
  const clock = { now: options.now || Date.UTC(2026, 11, 27, 4, 0, 0), advance(ms) { this.now += ms; } };
  const properties = new Map(), logs = [], triggers = [], files = new Map(), folders = new Map();
  const stats = { reads: {}, violations: [], flushes: 0 };
  const mock = { clock, properties, logs, triggers, files, folders, stats, lockBusy: false, inRequest: false, beforeOp: null, rates: { MYR: 3.1987, USD: 0.7712, JPY: 118.4, IDR: 12650 } };
  let held = false, dirty = false, nextId = 1;
  // Tests set mock.beforeOp to throw at a chosen moment, like a crash or time-out.
  const op = (name, detail) => { if (mock.beforeOp) mock.beforeOp(name, detail); };
  const wrote = what => { dirty = true; if (mock.inRequest && !held) stats.violations.push('write without lock: ' + what); };

  class Range {
    constructor(sheet, r, c, h, w) { Object.assign(this, { sheet, r, c, h, w }); }
    each(fn) {
      const out = [];
      for (let i = 0; i < this.h; i++) { const row = []; for (let j = 0; j < this.w; j++) row.push(fn(this.r + i, this.c + j, i, j)); out.push(row); }
      return out;
    }
    getValues() {
      op('read', this.sheet.name);
      stats.reads[this.sheet.name] = (stats.reads[this.sheet.name] || 0) + 1;
      return this.each((r, c) => this.sheet.show(r, c));
    }
    getValue() { return this.getValues()[0][0]; }
    getFormulas() { return this.each((r, c) => this.sheet.cell(r, c).formula); }
    getFormula() { return this.getFormulas()[0][0]; }
    setValues(vals) {
      if (!Array.isArray(vals) || vals.length !== this.h) throw new Error(`The number of rows in the data does not match the number of rows in the range. The data has ${vals.length} but the range has ${this.h}.`);
      vals.forEach(row => { if (row.length !== this.w) throw new Error(`The number of columns in the data does not match the number of columns in the range. The data has ${row.length} but the range has ${this.w}.`); });
      op('write', this.sheet.name);
      const cells = vals.map(row => row.map(parseCell)); // all or nothing
      this.each((r, c, i, j) => this.sheet.put(r, c, cells[i][j]));
      wrote(this.sheet.name);
      return this;
    }
    setValue(v) { return this.setValues(this.each(() => v)); }
    setFormula(f) { this.each((r, c) => this.sheet.put(r, c, { value: '#ERROR!', formula: f[0] === '=' ? f : '=' + f })); wrote(this.sheet.name); return this; }
    setFontWeight() { return this; }
  }

  class Sheet {
    constructor(name) { this.name = name; this.rows = []; this.maxRows = 1000; this.maxCols = 26; this.frozen = 0; }
    cell(r, c) { return (this.rows[r - 1] && this.rows[r - 1][c - 1]) || { value: '', formula: '' }; }
    put(r, c, cell) { (this.rows[r - 1] || (this.rows[r - 1] = []))[c - 1] = cell; }
    /* Only understands the one formula setup() writes. Any other formula shows as an error. */
    show(r, c) {
      const cell = this.cell(r, c);
      if (!cell.formula) return cell.value;
      const fx = /^=IFERROR\(GOOGLEFINANCE\("CURRENCY:SGD(\w{3})"\),""\)$/.exec(cell.formula);
      if (fx) return mock.rates[fx[1]] || '';
      const m = /^=IFERROR\("([^"]*)"&REGEXEXTRACT\((\w+),"([^"]*)"\)&"([^"]*)"&(\w+),"([^"]*)"\)$/.exec(cell.formula);
      if (!m) return cell.value;
      const at = ref => String(this.show(...a1(ref).slice(0, 2)));
      const hit = new RegExp(m[3]).exec(at(m[2]));
      return hit ? m[1] + hit[1] + m[4] + at(m[5]) : m[6];
    }
    getName() { return this.name; }
    getLastRow() {
      for (let i = this.rows.length; i > 0; i--) if ((this.rows[i - 1] || []).some(x => x && (x.value !== '' || x.formula))) return i;
      return 0;
    }
    getMaxRows() { return this.maxRows; }
    getRange(r, c, h = 1, w = 1) {
      if (typeof r === 'string') [r, c, h, w] = a1(r);
      if (![r, c, h, w].every(Number.isInteger) || r < 1 || c < 1 || h < 1 || w < 1) throw new Error('The starting row, column and size of the range must be at least 1.');
      if (r + h - 1 > this.maxRows || c + w - 1 > this.maxCols) throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
      return new Range(this, r, c, h, w);
    }
    appendRow(vals) {
      op('write', this.name);
      const cells = vals.map(parseCell), r = this.getLastRow() + 1;
      if (r > this.maxRows) this.maxRows = r;
      cells.forEach((cell, i) => this.put(r, i + 1, cell));
      wrote(this.name);
      return this;
    }
    setFrozenRows(n) { this.frozen = n; }
    deleteRow(r) { this.rows.splice(r - 1, 1); this.maxRows--; }
  }

  const sheets = new Map([['Sheet1', new Sheet('Sheet1')]]);
  const ss = {
    timeZone: 'America/Los_Angeles',
    getId: () => 'SPREADSHEET',
    getSheetByName: n => sheets.get(n) || null,
    insertSheet(n) { if (sheets.has(n)) throw new Error('A sheet with the name "' + n + '" already exists.'); const s = new Sheet(n); sheets.set(n, s); return s; },
    setSpreadsheetTimeZone(tz) { this.timeZone = tz; }
  };

  /* Drive */
  const iterate = list => { let i = 0; return { hasNext: () => i < list.length, next: () => list[i++] }; };
  const newFile = (name, parents) => {
    const id = 'file' + nextId++;
    const f = { id, name, parents, trashed: false, getId: () => id, getName: () => name, getParents: () => iterate(f.parents.map(p => folders.get(p))),
      setTrashed(t) { f.trashed = t; return f; }, isTrashed: () => f.trashed, makeCopy: (n, folder) => { op('copy', n); return newFile(n, [folder.getId()]); } };
    files.set(id, f);
    return f;
  };
  const master = newFile('OweHowMuch', []);
  const DriveApp = {
    createFolder(name) { const id = 'folder' + nextId++, f = { id, name, trashed: false, getId: () => id, isTrashed: () => f.trashed }; folders.set(id, f); return f; },
    getFolderById(id) { if (!folders.has(id)) throw new Error('No item with the given ID could be found.'); return folders.get(id); },
    getFileById(id) { const f = id === 'SPREADSHEET' ? master : files.get(id); if (!f) throw new Error('No item with the given ID could be found.'); return f; }
  };

  const signed = buf => Array.from(buf, b => (b > 127 ? b - 256 : b)); // Google hands back Java's signed bytes
  const ascii = s => Buffer.from(String(s).replace(/[^\x00-\x7f]/g, '?'), 'latin1');
  const log = level => (...a) => { logs.push({ level, text: a.map(String).join(' ') }); };

  const sandbox = {
    __now: () => clock.now,
    console: { log: log('log'), info: log('info'), warn: log('warn'), error: log('error') },
    SpreadsheetApp: { getActive: () => ss, getActiveSpreadsheet: () => ss, flush() { op('flush'); stats.flushes++; dirty = false; } },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => (properties.has(k) ? properties.get(k) : null),
      setProperty(k, v) {
        op('property', k);
        if (typeof v !== 'string') throw new Error('Property values must be strings.');
        if (Buffer.byteLength(v) > 9216) throw new Error('Argument too large: value');
        if (mock.inRequest && !held) stats.violations.push('property without lock: ' + k);
        if (k === 'REV' && dirty) stats.violations.push('rev moved before the Sheet was flushed');
        properties.set(k, v);
      },
      deleteProperty: k => { properties.delete(k); }
    }) },
    LockService: { getScriptLock: () => ({
      waitLock(ms) { if (!(ms > 0)) throw new Error('bad wait'); if (mock.lockBusy || held) throw new Error('Lock timeout: another process was holding the lock for too long.'); held = true; },
      releaseLock() { if (dirty) stats.violations.push('lock released before flush'); held = false; },
      hasLock: () => held
    }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      getUuid: () => crypto.randomUUID(),
      computeDigest: (alg, s) => signed(crypto.createHash(alg).update(ascii(s)).digest()),
      computeHmacSha256Signature: (value, key) => signed(crypto.createHmac('sha256', ascii(key)).update(ascii(value)).digest()),
      base64EncodeWebSafe: bytes => Buffer.from(bytes.map(b => b & 255)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      formatDate(date, tz, format) {
        const p = {};
        new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
          .formatToParts(new Date(+date)).forEach(x => { p[x.type] = x.value; });
        return format.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute);
      }
    },
    ContentService: { MimeType: { JSON: 'JSON', TEXT: 'TEXT' }, createTextOutput: text => ({ text, mime: 'TEXT', setMimeType(m) { this.mime = m; return this; }, getContent() { return this.text; } }) },
    DriveApp,
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger(t) { const i = triggers.indexOf(t); if (i >= 0) triggers.splice(i, 1); },
      newTrigger(fn) {
        const t = { fn, getHandlerFunction: () => fn }, b = { timeBased: () => b, everyDays: n => { t.days = n; return b; }, atHour: h => { t.hour = h; return b; }, create: () => { triggers.push(t); return t; } };
        return b;
      }
    },
    Session: { getScriptTimeZone: () => 'Asia/Singapore' }
  };
  vm.createContext(sandbox);
  vm.runInContext('Date = class extends Date { constructor(...a) { if (a.length) super(...a); else super(__now()); } static now() { return __now(); } };', sandbox);
  for (const f of ['Code.gs', 'Core.gs']) vm.runInContext(fs.readFileSync(path.join(BACKEND, f), 'utf8'), sandbox, { filename: f });

  /* Raw text in, raw text out, like the web app address. A failed request leaves nothing locked. */
  mock.postRaw = contents => {
    mock.inRequest = true;
    stats.reads = {};
    try {
      const out = sandbox.doPost(contents === undefined ? {} : { postData: { contents, length: Buffer.byteLength(contents), type: 'text/plain' } });
      if (out.mime !== 'JSON') throw new Error('Reply was not JSON');
      return out.text;
    } finally { mock.inRequest = false; held = false; dirty = false; }
  };
  mock.post = body => JSON.parse(mock.postRaw(typeof body === 'string' ? body : JSON.stringify(body)));
  mock.get = () => sandbox.doGet({}).text;
  mock.run = (name, ...args) => sandbox[name](...args);
  mock.sheet = name => sheets.get(name);
  mock.sheets = sheets;
  mock.spreadsheet = ss;
  /* The parsed json column of a tab, header left out. */
  mock.records = name => {
    const s = sheets.get(name), col = s.rows[0].findIndex(c => c && c.value === 'json');
    return s.rows.slice(1).filter(Boolean).map(r => r[col] && r[col].value).filter(Boolean).map(t => { try { return JSON.parse(t); } catch { return null; } });
  };
  mock.ownerCode = () => sheets.get('Start').show(4, 2);
  return mock;
}

module.exports = { createMock, parseCell };
