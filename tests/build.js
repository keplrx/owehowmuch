// Copies the shared maths into the backend and stamps the offline cache with a fingerprint of the app's files.
// --check fails if either is out of date.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const at = p => path.join(__dirname, '..', p), check = process.argv.includes('--check');
function put(file, want) {
  const have = fs.existsSync(at(file)) ? fs.readFileSync(at(file), 'utf8') : '';
  if (have === want) return;
  if (check) { console.error(file + ' is stale: run npm run build'); process.exit(1); }
  fs.writeFileSync(at(file), want);
}
put('backend/Core.gs', '// GENERATED from docs/core.js by `npm run build`. Do not edit here.\n' + fs.readFileSync(at('docs/core.js'), 'utf8'));
const sw = fs.readFileSync(at('docs/sw.js'), 'utf8'), hash = crypto.createHash('sha256').update(sw.replace(/'ohm-\w+'/, ''));
for (const f of ['index.html', 'app.css', 'app.js', 'api.js', 'core.js', 'splits.js', 'cats.js', 'share.js', 'manifest.webmanifest', 'fonts/bricolage.woff2', 'icons/icon-192.png', 'icons/icon-180.png']) hash.update(fs.readFileSync(at('docs/' + f)));
put('docs/sw.js', sw.replace(/'ohm-\w+'/, "'ohm-" + hash.digest('hex').slice(0, 10) + "'"));
