/* Local copy of the whole app: serves docs/ and answers API calls from the mock. Data lives in memory only.
   node tests/dev-server.js [port]     env: PORT, DELAY_MS */
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { createMock } = require('./gas-mock.js');

const DOCS = path.join(__dirname, '..', 'docs');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

function start({ port = 8787, delayMs = 0 } = {}) {
  const mock = createMock({ now: Date.now() });
  const started = Date.now(), base = mock.clock.now;
  mock.run('setup');
  let failNext = 0, dropNext = 0;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (status, type, body) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'access-control-allow-origin': '*' }); res.end(body); };

    if (req.method === 'POST' && url.pathname.startsWith('/__test/')) {
      const n = Math.max(0, Number(url.searchParams.get('n') || 1) || 0);
      if (url.pathname === '/__test/fail') failNext = n;
      else if (url.pathname === '/__test/drop') dropNext = n;
      else return send(404, 'text/plain', 'Not found');
      return send(200, 'application/json', JSON.stringify({ ok: true, fail: failNext, drop: dropNext }));
    }
    if (url.pathname === '/macros/s/DEV/exec') {
      if (req.method === 'GET') return send(200, 'text/plain; charset=utf-8', mock.get());
      if (req.method !== 'POST') return send(405, 'text/html', 'Method not allowed'); // like Google: no CORS preflight
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => setTimeout(() => {
        if (failNext > 0) { failNext--; return send(500, 'text/html; charset=utf-8', '<html><body>Sorry, unable to open the file at this time.</body></html>'); }
        mock.clock.now = Math.max(mock.clock.now, base + Date.now() - started);
        const reply = mock.postRaw(Buffer.concat(chunks).toString('utf8'));
        if (dropNext > 0) { dropNext--; return req.socket.destroy(); } // saved, but the phone never hears
        send(200, 'application/json; charset=utf-8', reply);
      }, delayMs));
      return;
    }
    if (url.pathname === '/' || url.pathname === '/owehowmuch') { res.writeHead(302, { location: '/owehowmuch/' }); return res.end(); }
    if (!url.pathname.startsWith('/owehowmuch/')) return send(404, 'text/plain', 'Not found');
    let rel;
    try { rel = decodeURIComponent(url.pathname.slice('/owehowmuch/'.length)) || 'index.html'; } catch { return send(400, 'text/plain', 'Bad address'); }
    const file = path.resolve(DOCS, rel);
    if (!file.startsWith(DOCS + path.sep)) return send(404, 'text/plain', 'Not found');
    fs.readFile(file, (err, data) => (err ? send(404, 'text/plain', 'Not found') : send(200, TYPES[path.extname(file)] || 'application/octet-stream', data)));
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const origin = 'http://localhost:' + server.address().port;
      mock.sheet('Start').getRange('B3').setValue(origin + '/macros/s/DEV/exec');
      resolve({
        server, mock, api: origin + '/macros/s/DEV/exec', site: origin + '/owehowmuch/', invite: origin + '/owehowmuch/#i=DEV.' + mock.ownerCode(),
        close: () => new Promise(done => { server.close(done); server.closeAllConnections(); })
      });
    });
  });
}

module.exports = { start };

if (require.main === module) {
  start({ port: Number(process.argv[2] || process.env.PORT || 8787), delayMs: Number(process.env.DELAY_MS || 0) })
    .then(s => console.log(JSON.stringify({ site: s.site, invite: s.invite })))
    .catch(err => { console.error(err.message); process.exit(1); });
}
