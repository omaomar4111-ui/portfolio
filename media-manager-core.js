/* Pure helpers shared by the Media Manager and its automated tests. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PortfolioMediaCore = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const VALID_VISIBILITY = new Set(['published', 'hidden', 'draft', 'archived']);
  const ADMIN_FIELDS = ['visibility', 'isFeatured', 'featuredOrder', 'sortOrder', 'title', 'genre', 'category'];
  const RECONCILE_FIELDS = [
    'title', 'genre', 'category', 'categoryAr', 'duration', 'videoUrl', 'src',
    'thumbnail', 'poster', 'role', 'description', 'visibility',
    'isFeatured', 'featured', 'featuredOrder', 'sortOrder'
  ];
  const REQUIRED_FIELDS = ['fileId', 'title', 'genre', 'category', 'duration', 'videoUrl', 'thumbnail', 'visibility', 'isFeatured', 'featuredOrder', 'sortOrder', 'source', 'description', 'role'];

  function parseDriveId(input) {
    const value = String(input || '').trim();
    if (/^[a-zA-Z0-9_-]{20,}$/.test(value)) return { id: value, isFolder: false };
    let parsedUrl;
    try { parsedUrl = new URL(value); } catch { throw new Error('أدخل رابط Google Drive صحيحاً أو File ID.'); }
    if (!['drive.google.com', 'docs.google.com'].includes(parsedUrl.hostname.toLowerCase())) {
      throw new Error('الرابط يجب أن يكون من drive.google.com أو docs.google.com.');
    }
    const folder = parsedUrl.pathname.match(/\/drive\/folders\/([a-zA-Z0-9_-]+)/);
    if (folder) return { id: folder[1], isFolder: true };
    const paths = [
      /\/file\/d\/([a-zA-Z0-9_-]+)/,
      /\/document\/d\/([a-zA-Z0-9_-]+)/,
      /\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/,
      /\/presentation\/d\/([a-zA-Z0-9_-]+)/
    ];
    for (const pattern of paths) {
      const match = parsedUrl.pathname.match(pattern);
      if (match) return { id: match[1], isFolder: false };
    }
    const queryId = parsedUrl.searchParams.get('id');
    if (queryId && /^[a-zA-Z0-9_-]{20,}$/.test(queryId)) return { id: queryId, isFolder: false };
    throw new Error('لم أستطع استخراج File ID من الرابط. استخدم رابط ملف أو مجلد Drive مباشر.');
  }

  async function paginateDriveFolder(folderId, fetchPage, options = {}) {
    if (typeof fetchPage !== 'function') throw new Error('مطلوب موفر صفحات Google Drive API.');
    const pageSize = Math.max(1, Math.min(1000, Number(options.pageSize) || 100));
    const maxFiles = Math.max(pageSize, Number(options.maxFiles) || 5000);
    const files = [];
    const seenTokens = new Set();
    let pageToken = '';
    let pages = 0;
    do {
      const page = await fetchPage({ folderId, pageToken, pageSize });
      pages += 1;
      const pageFiles = Array.isArray(page?.files) ? page.files : [];
      files.push(...pageFiles.filter(file => !file.trashed && String(file.mimeType || '').startsWith('video/')));
      if (files.length > maxFiles) throw new Error(`المجلد يحتوي على أكثر من ${maxFiles} فيديو. قسّم الاستيراد إلى مجلدات أصغر.`);
      const next = String(page?.nextPageToken || '');
      if (next && (seenTokens.has(next) || next === pageToken)) throw new Error('Google Drive أعاد مؤشر صفحة مكرراً؛ تم إيقاف الجلب لمنع حلقة لا نهائية.');
      if (next) seenTokens.add(next);
      pageToken = next;
      if (typeof options.onPage === 'function') options.onPage({ count: files.length, pages, pageToken });
    } while (pageToken);
    return { files, pages };
  }

  function explicitLegacyVisibility(data) {
    const source = data || {};
    if (VALID_VISIBILITY.has(source.visibility)) return source.visibility;
    const legacy = `${source.status || ''} ${source.visibility || ''}`.toLowerCase();
    if (legacy.includes('archiv') || source.archived === true || source.isArchived === true) return 'archived';
    if (legacy.includes('hidden') || legacy.includes('private') || legacy.includes('unlisted') || source.hidden === true || source.isHidden === true || legacy.includes('inactive')) return 'hidden';
    if (legacy.includes('draft') || legacy.includes('unpublish') || legacy.includes('not publish') || source.isPublished === false || source.published === false || source.isPublic === false || source.public === false || source.isDraft === true) return 'draft';
    if (legacy.includes('publish') || legacy.includes('public') || legacy.includes('live') || legacy.includes('active') || source.isPublished === true || source.published === true || source.isPublic === true || source.public === true) return 'published';
    return null;
  }

  function hasUsableValue(field, value) {
    if (value === undefined || value === null) return false;
    if (field === 'visibility') return VALID_VISIBILITY.has(value);
    if (field === 'isFeatured') return typeof value === 'boolean';
    if (['title', 'genre', 'category', 'videoUrl', 'thumbnail', 'source', 'description', 'role', 'duration'].includes(field)) return String(value).trim().length > 0;
    return true;
  }

  function rowsConflict(rows, field) {
    const values = field === 'visibility'
      ? rows.map(row => explicitLegacyVisibility(row.data)).filter(Boolean)
      : rows.map(row => row.data[field]).filter(value => value !== undefined && value !== null && value !== '');
    if (values.length < 2) return false;
    return values.some(value => JSON.stringify(value) !== JSON.stringify(values[0]));
  }

  function visibilityFromRows(rows) {
    const candidates = rows.map(row => explicitLegacyVisibility(row.data)).filter(Boolean);
    const restrictive = ['archived', 'hidden', 'draft'].find(status => candidates.includes(status));
    return restrictive || 'published';
  }

  function buildTargetData(item, rows, canonicalDestination, featuredIds) {
    const seedIds = new Set(featuredIds || []);
    const ordered = rows.slice().sort((a, b) => {
      const rank = row => (row.id === item.fileId && row.collection === item.collection) ? 0
        : row.id === item.fileId ? 1 : row.collection === 'shortVideos' ? 2 : 3;
      return rank(a) - rank(b);
    });
    const merged = {};
    ordered.slice().reverse().forEach(row => Object.assign(merged, row.data));

    const base = {
      ...item,
      id: item.fileId,
      fileId: item.fileId,
      title: item.title || `Video ${item.index + 1}`,
      genre: item.kind || item.genre || 'Uncategorized',
      category: item.kind || item.genre || 'Uncategorized',
      duration: item.dur || item.duration || '',
      videoUrl: item.videoUrl || item.src || `https://drive.google.com/file/d/${item.fileId}/preview`,
      thumbnail: item.thumbnail || item.poster || `https://drive.google.com/thumbnail?id=${item.fileId}&sz=w600`,
      poster: item.poster || item.thumbnail || `https://drive.google.com/thumbnail?id=${item.fileId}&sz=w600`,
      source: 'google_drive',
      visibility: 'published',
      isFeatured: seedIds.has(item.fileId),
      featuredOrder: seedIds.has(item.fileId) ? Math.max(1, (featuredIds || []).indexOf(item.fileId) + 1) : 0,
      role: item.role || 'Edit • Sound Design • Color',
      description: item.description || '',
      section: item.collection === 'longVideos' ? 'long' : 'short',
      sortOrder: item.index
    };
    delete base.index;
    const result = { ...base, ...merged };
    result.fileId = item.fileId;
    const primaryStableRow = ordered.find(row => row.id === item.fileId);
    result.visibility = explicitLegacyVisibility(primaryStableRow?.data) || visibilityFromRows(ordered);

    const legacyFeaturedState = ordered.find(row => typeof row.data.isFeatured === 'boolean' || typeof row.data.featured === 'boolean');
    if (legacyFeaturedState) {
      result.isFeatured = typeof legacyFeaturedState.data.isFeatured === 'boolean'
        ? legacyFeaturedState.data.isFeatured : legacyFeaturedState.data.featured === true;
      if (legacyFeaturedState.data.featuredOrder !== undefined) result.featuredOrder = legacyFeaturedState.data.featuredOrder;
    } else {
      result.isFeatured = seedIds.has(item.fileId);
    }
    if (result.isFeatured && !Number(result.featuredOrder)) {
      const position = (featuredIds || []).indexOf(item.fileId);
      result.featuredOrder = position >= 0 ? position + 1 : 0;
    }
    if (!result.isFeatured) result.featuredOrder = 0;
    if (!result.title) result.title = base.title;
    if (!result.genre) result.genre = base.genre;
    if (!result.category) result.category = result.genre;
    if (!result.thumbnail) result.thumbnail = base.thumbnail;
    if (!result.videoUrl) result.videoUrl = base.videoUrl;

    if (canonicalDestination) {
      const canonicalData = canonicalDestination.data;
      REQUIRED_FIELDS.forEach(field => {
        if (hasUsableValue(field, canonicalData[field])) result[field] = canonicalData[field];
      });
      ADMIN_FIELDS.forEach(field => {
        if (hasUsableValue(field, canonicalData[field])) result[field] = canonicalData[field];
      });
    }
    if (result.isFeatured && !Number(result.featuredOrder)) {
      const position = (featuredIds || []).indexOf(item.fileId);
      result.featuredOrder = position >= 0 ? position + 1 : item.index + 1;
    }
    if (!result.isFeatured) result.featuredOrder = 0;
    return { data: result, ordered };
  }

  function buildReconciliationPlan(catalog, existingRows, featuredIds, collectionCounts) {
    if (!Array.isArray(catalog) || catalog.length === 0) throw new Error('ملف videos.js غير متاح أو لا يحتوي على fileId صالح.');
    const ids = catalog.map(item => String(item.fileId || '').trim());
    const catalogCounts = new Map();
    ids.forEach(id => catalogCounts.set(id, (catalogCounts.get(id) || 0) + 1));
    const duplicateCatalogIds = [...catalogCounts.entries()].filter(([, count]) => count > 1).map(([id]) => id);
    const catalogIds = new Set(ids);
    const byFileId = new Map();
    existingRows.forEach(row => {
      if (!byFileId.has(row.fileId)) byFileId.set(row.fileId, []);
      byFileId.get(row.fileId).push(row);
    });

    const plans = [];
    const conflicts = duplicateCatalogIds.map(id => `${id}: يتكرر Drive File ID داخل videos.js.`);
    let created = 0, canonicalKept = 0, legacyToRemove = 0, filesToShort = 0, filesToLong = 0;

    catalog.forEach(item => {
      if (item.collection === 'shortVideos') filesToShort++; else filesToLong++;
      const rows = byFileId.get(item.fileId) || [];
      const canonicals = rows.filter(row => row.id === item.fileId);
      if (canonicals.length > 1) {
        conflicts.push(`${item.fileId}: يوجد أكثر من مستند Canonical في المجموعتين.`);
        return;
      }
      const canonicalDestination = canonicals.find(row => row.collection === item.collection) || null;
      // A stable-ID record is the canonical admin-edited source. Its values win over legacy drv_ copies.
      // Only ambiguous legacy-only groups are blocked for manual review.
      if (!canonicals.length) {
        RECONCILE_FIELDS.forEach(field => {
          if (rowsConflict(rows, field)) conflicts.push(`${item.fileId}: تعارض في الحقل ${field}.`);
        });
        const legacyVisibilityStates = [...new Set(rows.map(row => explicitLegacyVisibility(row.data)).filter(Boolean))];
        if (legacyVisibilityStates.length > 1) conflicts.push(`${item.fileId}: تعارض في حالات النشر القديمة (${legacyVisibilityStates.join(', ')}).`);
      }

      const built = buildTargetData(item, rows, canonicalDestination, featuredIds || []);
      const targetData = built.data;
      const legacyRows = rows.filter(row => row.id !== item.fileId || row.collection !== item.collection);
      const patch = {};
      const current = canonicalDestination?.data || null;
      if (!current) Object.assign(patch, targetData);
      else Object.entries(targetData).forEach(([field, value]) => {
        const missingOrInvalid = !hasUsableValue(field, current[field])
          || (field === 'featuredOrder' && targetData.isFeatured === true && !Number(current.featuredOrder));
        if (missingOrInvalid && value !== undefined) patch[field] = value;
      });
      if (!current && !rows.length) created++;
      if (current) canonicalKept++;
      if (legacyRows.length) legacyToRemove += legacyRows.length;
      plans.push({ item, rows, canonicalDestination, legacyRows, patch, targetData, targetCollection: item.collection });
    });

    const unmatched = existingRows.filter(row => !catalogIds.has(row.fileId));
    const duplicateGroups = [...byFileId.entries()].filter(([id, rows]) => catalogIds.has(id) && rows.length > 1);
    return {
      catalog, existingRows, plans, conflicts, unmatched, duplicateGroups,
      totals: {
        catalog: catalog.length, catalogShorts: filesToShort, catalogLongs: filesToLong,
        firestoreShorts: Number(collectionCounts?.shortVideos || 0), firestoreLongs: Number(collectionCounts?.longVideos || 0),
        created, canonicalKept, legacyToRemove, duplicateGroups: duplicateGroups.length,
        unmatchedPreserved: unmatched.length, conflicts: conflicts.length
      }
    };
  }

  return Object.freeze({
    VALID_VISIBILITY,
    parseDriveId,
    paginateDriveFolder,
    explicitLegacyVisibility,
    hasUsableValue,
    rowsConflict,
    visibilityFromRows,
    buildTargetData,
    buildReconciliationPlan
  });
});
