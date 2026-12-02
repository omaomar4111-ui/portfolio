const assert = require('node:assert/strict');
const Core = require('../media-manager-core.js');

const id = n => `1${String(n).padStart(32, '0')}`;

// Google Drive URL parsing: supported public file/folder forms and host validation.
assert.deepEqual(Core.parseDriveId('https://drive.google.com/file/d/1AbcdefghijklmnopQRSTuvWXYZ_12345/view?usp=sharing'), {
  id: '1AbcdefghijklmnopQRSTuvWXYZ_12345', isFolder: false
});
assert.deepEqual(Core.parseDriveId('https://drive.google.com/drive/folders/1FolderabcdefghijklmnopQRSTuvWXYZ'), {
  id: '1FolderabcdefghijklmnopQRSTuvWXYZ', isFolder: true
});
assert.deepEqual(Core.parseDriveId('1AbcdefghijklmnopQRSTuvWXYZ_12345'), {
  id: '1AbcdefghijklmnopQRSTuvWXYZ_12345', isFolder: false
});
assert.throws(() => Core.parseDriveId('https://evil.example/?id=1AbcdefghijklmnopQRSTuvWXYZ_12345'), /يجب أن يكون/);
assert.throws(() => Core.parseDriveId('not-a-drive-url'), /رابط Google Drive صحيحاً/);

async function testDrivePagination() {
  const requests = [];
  const pages = new Map([
    ['', { files: [
      { id: id(901), name: 'one.mp4', mimeType: 'video/mp4' },
      { id: id(902), name: 'notes.pdf', mimeType: 'application/pdf' },
      { id: id(903), name: 'trashed.mp4', mimeType: 'video/mp4', trashed: true }
    ], nextPageToken: 'page-2' }],
    ['page-2', { files: [
      { id: id(904), name: 'two.mov', mimeType: 'video/quicktime' },
      { id: id(905), name: 'image.png', mimeType: 'image/png' }
    ] }]
  ]);
  const paged = await Core.paginateDriveFolder('folder-id', async request => {
    requests.push(request);
    return pages.get(request.pageToken);
  });
  assert.equal(paged.pages, 2, 'folder import consumes every nextPageToken page');
  assert.deepEqual(paged.files.map(file => file.id), [id(901), id(904)], 'folder import keeps videos and skips trashed/non-video files');
  assert.equal(requests[1].pageToken, 'page-2');
  await assert.rejects(() => Core.paginateDriveFolder('folder-id', async () => ({ files: [], nextPageToken: 'same' }), { maxFiles: 10 }), /مؤشر صفحة مكرراً/);
}

assert.equal(Core.explicitLegacyVisibility({ status: 'hidden' }), 'hidden');
assert.equal(Core.explicitLegacyVisibility({ isPublished: false }), 'draft');
assert.equal(Core.explicitLegacyVisibility({ archived: true }), 'archived');
assert.equal(Core.visibilityFromRows([{ data: {} }, { data: { status: 'hidden' } }]), 'hidden');

// Model the actual preflight shape: 217 catalog items, 46 legacy short records,
// and 22 matching legacy long records, with no canonical document IDs yet.
const catalog = Array.from({ length: 217 }, (_, index) => ({
  id: id(index + 1), fileId: id(index + 1), title: `Work ${index + 1}`,
  type: 'short', kind: 'Commercials', dur: '0:30', role: 'Edit • Sound Design • Color',
  videoUrl: `https://drive.google.com/file/d/${id(index + 1)}/preview`,
  thumbnail: `https://lh3.googleusercontent.com/d/${id(index + 1)}=w600`,
  collection: 'shortVideos', index
}));
const rows = [];
for (let i = 0; i < 46; i++) {
  rows.push({ collection: 'shortVideos', id: `drv_${id(i + 1)}`, fileId: id(i + 1), data: { fileId: id(i + 1), title: `Work ${i + 1}`, genre: 'Commercials' } });
}
for (let i = 0; i < 22; i++) {
  rows.push({ collection: 'longVideos', id: `drv_${id(i + 1)}`, fileId: id(i + 1), data: { fileId: id(i + 1), title: `Work ${i + 1}`, genre: 'Commercials' } });
}
const featuredIds = catalog.slice(0, 25).map(x => x.fileId);
const plan = Core.buildReconciliationPlan(catalog, rows, featuredIds, { shortVideos: 46, longVideos: 22 });
assert.equal(plan.conflicts.length, 0);
assert.equal(plan.totals.catalog, 217);
assert.equal(plan.totals.catalogShorts, 217);
assert.equal(plan.totals.catalogLongs, 0);
assert.equal(plan.totals.created, 171);
assert.equal(plan.totals.legacyToRemove, 68);
assert.equal(plan.totals.duplicateGroups, 22);
assert.equal(plan.totals.unmatchedPreserved, 0);
assert.equal(plan.plans.length, 217);
assert.equal(plan.plans.every(x => x.targetCollection === 'shortVideos'), true);

// Existing canonical admin values are authoritative and must not be overwritten by legacy copies.
const canonicalId = id(1);
const canonicalRows = [
  { collection: 'shortVideos', id: canonicalId, fileId: canonicalId, data: {
    fileId: canonicalId, title: 'Manually edited title', genre: 'Medical', category: 'Medical',
    visibility: 'hidden', isFeatured: true, featuredOrder: 3, sortOrder: 77
  } },
  { collection: 'longVideos', id: `drv_${canonicalId}`, fileId: canonicalId, data: {
    fileId: canonicalId, title: 'Old Drive title', genre: 'Gym', category: 'Gym', visibility: 'published',
    isFeatured: false, featuredOrder: 0, sortOrder: 1
  } }
];
const canonicalPlan = Core.buildReconciliationPlan([catalog[0]], canonicalRows, featuredIds, { shortVideos: 1, longVideos: 1 });
assert.equal(canonicalPlan.conflicts.length, 0, 'canonical record wins over legacy disagreement');
assert.equal(canonicalPlan.plans[0].patch.title, undefined, 'manual title remains untouched');
assert.equal(canonicalPlan.plans[0].targetData.title, 'Manually edited title');
assert.equal(canonicalPlan.plans[0].targetData.visibility, 'hidden');
assert.equal(canonicalPlan.plans[0].targetData.isFeatured, true);
assert.equal(canonicalPlan.plans[0].targetData.featuredOrder, 3);
assert.equal(canonicalPlan.plans[0].targetData.sortOrder, 77);
assert.equal(canonicalPlan.plans[0].legacyRows.length, 1);

// An ambiguous legacy-only pair is not auto-deleted or silently merged.
const conflictRows = [
  { collection: 'shortVideos', id: `drv_${canonicalId}`, fileId: canonicalId, data: { title: 'One title', visibility: 'published' } },
  { collection: 'longVideos', id: `drv_${canonicalId}`, fileId: canonicalId, data: { title: 'Different title', visibility: 'hidden' } }
];
const conflictPlan = Core.buildReconciliationPlan([catalog[0]], conflictRows, featuredIds, { shortVideos: 1, longVideos: 1 });
assert.ok(conflictPlan.conflicts.length >= 1);
assert.equal(conflictPlan.plans[0].legacyRows.length, 2, 'legacy rows remain pending manual resolution');
const metadataConflict = Core.buildReconciliationPlan([catalog[0]], [
  { collection: 'shortVideos', id: `drv_${canonicalId}`, fileId: canonicalId, data: { title: 'Same', role: 'Edit', description: 'First cut' } },
  { collection: 'longVideos', id: `drv_${canonicalId}`, fileId: canonicalId, data: { title: 'Same', role: 'Color', description: 'Second cut' } }
], featuredIds, { shortVideos: 1, longVideos: 1 });
assert.ok(metadataConflict.conflicts.some(message => message.includes('role') || message.includes('description')));
assert.equal(metadataConflict.plans[0].legacyRows.length, 2, 'metadata disagreement blocks legacy deletion');

// Unmatched records are preserved, never turned into delete operations.
const unmatched = { collection: 'longVideos', id: 'unmatched-document-001', fileId: 'unmatched-drive-file-001', data: { title: 'Unmatched Long Film', visibility: 'published' } };
const unmatchedPlan = Core.buildReconciliationPlan([catalog[0]], [unmatched], featuredIds, { shortVideos: 0, longVideos: 1 });
assert.equal(unmatchedPlan.unmatched.length, 1);
assert.equal(unmatchedPlan.unmatched[0].id, unmatched.id);
assert.equal(unmatchedPlan.plans[0].legacyRows.length, 0);

testDrivePagination().then(() => {
  console.log('PASS: Media Manager core — Drive parsing/pagination, 217-item reconciliation, 68 legacy merges, canonical admin preservation, conflict blocking, unmatched-record retention.');
}).catch(error => { console.error(error); process.exitCode = 1; });
