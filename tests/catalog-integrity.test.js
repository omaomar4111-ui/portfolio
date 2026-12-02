const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const root = path.join(__dirname, '..');
const context = { window: {} };
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(root, 'videos.js'), 'utf8'), context, { filename: 'videos.js' });
vm.runInContext(fs.readFileSync(path.join(root, 'featured-ids.js'), 'utf8'), context, { filename: 'featured-ids.js' });

const videos = context.window.ALL_PORTFOLIO_VIDEOS;
const featured = context.window.PORTFOLIO_FEATURED_IDS;
assert.ok(Array.isArray(videos), 'videos.js must expose ALL_PORTFOLIO_VIDEOS');
assert.ok(Array.isArray(featured), 'featured-ids.js must expose PORTFOLIO_FEATURED_IDS');
assert.equal(videos.length, 217, 'Expected the supplied 217-item catalog');
const ids = videos.map((video) => String(video.fileId || video.id || '').trim());
assert.ok(ids.every(Boolean), 'Every catalog entry must have a Drive File ID');
assert.equal(new Set(ids).size, ids.length, 'Drive File IDs must be unique');
assert.ok(videos.every((video) => video.id === video.fileId), 'Each item id must match fileId');
assert.ok(videos.every((video) => String(video.title || '').trim()), 'Every item must have a title');
assert.ok(videos.every((video) => String(video.kind || video.genre || '').trim()), 'Every item must have a category');
assert.ok(videos.every((video) => /^https:\/\//i.test(video.videoUrl || video.src || '')), 'Every item must have an HTTPS video URL');
assert.ok(videos.every((video) => /^https:\/\//i.test(video.thumbnail || video.poster || '')), 'Every item must have an HTTPS thumbnail');
assert.equal(featured.length, 25, 'Expected the original 25-item Best Work seed');
assert.equal(new Set(featured).size, featured.length, 'Featured seed IDs must be unique');
assert.ok(featured.every((id) => ids.includes(id)), 'Every featured ID must exist in the video catalog');

const indexHtml = fs.readFileSync(path.join(root, 'index.html'));
const workHtml = fs.readFileSync(path.join(root, 'work.html'));
assert.deepEqual(indexHtml, workHtml, 'index.html and work.html must remain identical mirrors');

console.log(`PASS: catalog integrity — ${videos.length} unique videos, ${featured.length} valid featured IDs, identical public mirrors.`);
