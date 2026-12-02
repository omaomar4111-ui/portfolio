const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const managerHtml = fs.readFileSync(path.join(root, 'media-manager.html'), 'utf8');
const managerJs = fs.readFileSync(path.join(root, 'media-manager.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const workHtml = fs.readFileSync(path.join(root, 'work.html'), 'utf8');
const legacyMigrator = fs.readFileSync(path.join(root, 'migrate.py'), 'utf8');

const ids = new Set([...managerHtml.matchAll(/\bid=["']([^"']+)["']/g)].map(match => match[1]));
const refs = new Set([...managerJs.matchAll(/\$\(['"]([^'"]+)['"]\)/g)].map(match => match[1]));
const missing = [...refs].filter(id => !ids.has(id));
assert.deepEqual(missing, [], `Media Manager references missing HTML IDs: ${missing.join(', ')}`);

for (const src of [...managerHtml.matchAll(/<script[^>]+src=["']([^"']+)["']/g)].map(match => match[1])) {
  if (/^https?:\/\//i.test(src)) continue;
  assert.ok(fs.existsSync(path.join(root, src)), `Missing local script dependency: ${src}`);
}
assert.ok(managerHtml.indexOf('media-manager-core.js') < managerHtml.indexOf('media-manager.js'), 'Core helpers must load before the manager runtime.');
assert.ok(managerHtml.includes('name="robots" content="noindex,nofollow"'), 'Admin tool should not be indexed.');
assert.ok(!/class="lead"[^>]*display\s*:\s*none/i.test(indexHtml), 'Hero bio must not be forcibly hidden.');
assert.match(indexHtml, /collection\(['"]shortVideos['"]\)\.where\(['"]visibility['"],\s*['"]==['"],\s*['"]published['"]\)/);
assert.match(indexHtml, /collection\(['"]longVideos['"]\)\.where\(['"]visibility['"],\s*['"]==['"],\s*['"]published['"]\)/);
assert.deepEqual(indexHtml, workHtml, 'Public index/work mirrors must stay byte-identical.');
assert.ok(managerJs.includes('nextPageToken'), 'Drive folder importer must paginate.');
assert.ok(managerJs.includes('state.selectedImport.has(item.id)'), 'Importer must save selected items only.');
assert.ok(managerJs.includes('archivedFromVisibility'), 'Archive must preserve the prior visibility state.');
assert.ok(legacyMigrator.includes("collection('shortVideos').document(file_id)"), 'Legacy Storage migration must use a deterministic Firestore document ID.');
assert.ok(!legacyMigrator.includes("collection('shortVideos').add("), 'Legacy Storage migration must not create random Firestore document IDs.');

console.log('PASS: markup integrity — all Media Manager DOM references/scripts exist, public rules queries are present, hero bio is visible, and public mirrors match.');
