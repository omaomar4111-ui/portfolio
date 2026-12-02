/* Portfolio Media Manager — Firebase Compat 10.x
 * Public Drive folders/files only. This stores metadata and source URLs; it does not download media.
 */
(() => {
  'use strict';

  const ADMIN_EMAILS = ['omaomar4111@gmail.com'];
  const Core = window.PortfolioMediaCore;
  if (!Core) throw new Error('ملف media-manager-core.js غير محمّل.');
  const COLLECTIONS = ['shortVideos', 'longVideos'];
  const VALID_VISIBILITY = new Set(['published', 'hidden', 'draft', 'archived']);
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const safeUrl = (value) => {
    try { const u = new URL(String(value || '')); return u.protocol === 'https:' ? u.href : ''; }
    catch { return ''; }
  };
  const state = {
    auth: null, db: null, user: null, unsubs: [], docs: [], visibleDocs: [], status: 'all',
    importMode: 'single', driveItems: [], selectedImport: new Set(), selectedDocs: new Set(), editCurrent: null, reconcilePlan: null
  };

  function toast(message, error = false) {
    const el = $('toast'); el.textContent = message; el.classList.toggle('error', error); el.classList.remove('hidden');
    clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.add('hidden'), 4500);
  }
  function showAlert(message, type = 'error') {
    const el = $('globalAlert'); el.textContent = message; el.className = `alert ${type}`; el.classList.remove('hidden');
  }
  function hideAlert() { $('globalAlert').classList.add('hidden'); }
  function setBusy(button, busy, label) {
    if (!button) return;
    if (busy) { button.dataset.oldLabel = button.textContent; button.textContent = label || 'جاري التنفيذ...'; }
    else if (button.dataset.oldLabel) { button.textContent = button.dataset.oldLabel; delete button.dataset.oldLabel; }
    button.disabled = busy;
  }
  function timestampValue(value) {
    if (!value) return 0;
    if (typeof value.toMillis === 'function') return value.toMillis();
    if (value.seconds) return value.seconds * 1000;
    const n = new Date(value).getTime(); return Number.isFinite(n) ? n : 0;
  }
  function explicitLegacyVisibility(data) { return Core.explicitLegacyVisibility(data); }
  function deriveVisibility(data) { return explicitLegacyVisibility(data) || 'published'; }
  function normalizeDoc(collection, id, data) {
    const fileId = String(data.fileId || id.replace(/^drv_/, ''));
    return {
      ...data, id, docId: id, fileId, collection,
      title: data.title || '(بدون عنوان)', genre: data.genre || data.category || 'Uncategorized',
      duration: data.duration || data.dur || '', videoUrl: data.videoUrl || data.src || (fileId ? `https://drive.google.com/file/d/${fileId}/preview` : ''),
      thumbnail: data.thumbnail || data.poster || (fileId ? `https://drive.google.com/thumbnail?id=${fileId}&sz=w600` : ''),
      visibility: deriveVisibility(data), isFeatured: data.isFeatured === true,
      featuredOrder: Number.isFinite(Number(data.featuredOrder)) ? Number(data.featuredOrder) : 0,
      sortOrder: Number.isFinite(Number(data.sortOrder)) ? Number(data.sortOrder) : 0
    };
  }
  function docKey(doc) { return `${doc.collection}::${doc.docId}`; }

  function initFirebase() {
    const config = window.firebaseConfig || (typeof firebaseConfig !== 'undefined' ? firebaseConfig : null);
    if (!config || !config.apiKey || !config.projectId) throw new Error('إعدادات Firebase غير مكتملة داخل firebase-config.js.');
    if (!firebase.apps.length) firebase.initializeApp(config);
    state.auth = firebase.auth(); state.db = firebase.firestore();
  }

  function renderStats() {
    const docs = state.docs;
    const groups = new Map();
    docs.forEach(doc => {
      const key = doc.fileId || `${doc.collection}/${doc.docId}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(doc);
    });
    $('statTotal').textContent = docs.length;
    $('statUnique').textContent = groups.size;
    $('statDuplicates').textContent = [...groups.values()].reduce((sum, rows) => sum + Math.max(0, rows.length - 1), 0);
    $('statPublished').textContent = docs.filter(x => x.visibility === 'published').length;
    $('statHidden').textContent = docs.filter(x => x.visibility === 'hidden').length;
    $('statDraft').textContent = docs.filter(x => x.visibility === 'draft').length;
    $('statArchived').textContent = docs.filter(x => x.visibility === 'archived').length;
    $('statFeatured').textContent = groups.size ? [...groups.values()].filter(rows => rows.some(x => x.isFeatured)).length : 0;
    $('statLong').textContent = docs.filter(x => x.collection === 'longVideos').length;
    const categories = [...new Set(docs.map(x => x.genre).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const select = $('categoryFilter'); const current = select.value;
    select.innerHTML = '<option value="all">كل التصنيفات</option>' + categories.map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join('');
    if (categories.includes(current)) select.value = current;
  }

  function filteredDocs() {
    const search = $('searchInput').value.trim().toLowerCase();
    const collection = $('collectionFilter').value;
    const category = $('categoryFilter').value;
    const sort = $('sortFilter').value;
    let docs = state.docs.filter(doc => {
      if (state.status === 'featured' && !doc.isFeatured) return false;
      if (state.status === 'duplicates' && state.docs.filter(x => x.fileId === doc.fileId).length < 2) return false;
      if (state.status !== 'all' && state.status !== 'featured' && state.status !== 'duplicates' && doc.visibility !== state.status) return false;
      if (collection !== 'all' && doc.collection !== collection) return false;
      if (category !== 'all' && doc.genre !== category) return false;
      if (search && !`${doc.title} ${doc.fileId} ${doc.docId} ${doc.genre}`.toLowerCase().includes(search)) return false;
      return true;
    });
    if (sort === 'newest') docs.sort((a, b) => timestampValue(b.updatedAt || b.createdAt) - timestampValue(a.updatedAt || a.createdAt));
    else if (sort === 'title') docs.sort((a, b) => a.title.localeCompare(b.title));
    else if (sort === 'featured') docs.sort((a, b) => Number(b.isFeatured) - Number(a.isFeatured) || a.featuredOrder - b.featuredOrder);
    else docs.sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));
    return docs;
  }

  function renderDocs() {
    const docs = filteredDocs(); state.visibleDocs = docs;
    const grid = $('videoGrid');
    if (!docs.length) { grid.innerHTML = '<div class="empty" style="grid-column:1/-1">لا توجد أعمال مطابقة للفلاتر الحالية.</div>'; updateSelectedCount(); return; }
    grid.innerHTML = docs.map(doc => {
      const key = docKey(doc), thumb = safeUrl(doc.thumbnail), video = safeUrl(doc.videoUrl);
      const statusClass = doc.visibility === 'published' ? 'green' : doc.visibility === 'hidden' ? 'gold' : doc.visibility === 'archived' ? 'red' : '';
      const statusLabel = ({ published: 'منشور', hidden: 'مخفي', draft: 'مسودة', archived: 'أرشيف' })[doc.visibility];
      const duplicateCount = state.docs.filter(x => x.fileId && x.fileId === doc.fileId).length;
      return `<article class="video-card" data-key="${esc(key)}">
        <div><img class="thumb" loading="lazy" src="${esc(thumb || 'profile.jpg')}" alt="" onerror="this.onerror=null;this.src='profile.jpg'"></div>
        <div class="card-body">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div class="card-title">${esc(doc.title)}</div><input class="doc-check" type="checkbox" aria-label="تحديد ${esc(doc.title)}" data-key="${esc(key)}" ${state.selectedDocs.has(key) ? 'checked' : ''}></div>
          <div class="meta">${esc(doc.genre)} · ${doc.collection === 'shortVideos' ? 'Shorts' : 'Long-form'} · ${esc(doc.duration || '—')}</div>
          ${doc.description ? `<div class="description">${esc(doc.description)}</div>` : ''}
          <div class="badges"><span class="badge ${statusClass}">${statusLabel}</span>${doc.isFeatured ? '<span class="badge gold">★ Best Work #' + doc.featuredOrder + '</span>' : ''}${doc.docId.startsWith('drv_') ? '<span class="badge red">Legacy ID</span>' : ''}${duplicateCount > 1 ? `<span class="badge red">Duplicate ×${duplicateCount}</span>` : ''}</div>
          <div class="card-actions">
            <button class="btn secondary mini" data-action="edit" data-key="${esc(key)}">تعديل</button>
            <button class="btn secondary mini" data-action="visibility" data-key="${esc(key)}" data-value="${doc.visibility === 'published' ? 'hidden' : 'published'}">${doc.visibility === 'published' ? 'إخفاء' : 'نشر'}</button>
            <button class="btn secondary mini" data-action="feature" data-key="${esc(key)}">${doc.isFeatured ? 'إلغاء التمييز' : '★ تمييز'}</button>
            ${doc.visibility === 'archived' ? `<button class="btn secondary mini" data-action="restore" data-key="${esc(key)}">استعادة</button>` : `<button class="btn ghost mini" data-action="archive" data-key="${esc(key)}">أرشفة</button>`}
            ${video ? `<a class="btn ghost mini" href="${esc(video)}" target="_blank" rel="noopener">معاينة ↗</a>` : ''}
            <button class="btn danger mini" data-action="delete" data-key="${esc(key)}">حذف</button>
          </div>
        </div>
      </article>`;
    }).join('');
    updateSelectedCount();
  }

  function updateSelectedCount() {
    $('selectedCount').textContent = `${state.selectedDocs.size} محدد`;
    $('selectVisible').checked = state.visibleDocs.length > 0 && state.visibleDocs.every(d => state.selectedDocs.has(docKey(d)));
    $('selectVisible').indeterminate = state.visibleDocs.some(d => state.selectedDocs.has(docKey(d))) && !$('selectVisible').checked;
  }

  function subscribeData() {
    state.unsubs.forEach(fn => fn()); state.unsubs = [];
    const results = { shortVideos: [], longVideos: [] };
    COLLECTIONS.forEach(collection => {
      const unsub = state.db.collection(collection).onSnapshot(snapshot => {
        results[collection] = snapshot.docs.map(d => normalizeDoc(collection, d.id, d.data()));
        // Do not deduplicate silently: show conflicting copies to the admin so they can resolve them.
        state.docs = [...results.shortVideos, ...results.longVideos];
        renderStats(); renderDocs();
      }, error => showAlert(`تعذر قراءة ${collection}: ${error.message}`));
      state.unsubs.push(unsub);
    });
  }

  async function updateDoc(doc, patch) {
    const matches = state.docs.filter(item => item.fileId === doc.fileId);
    const targets = matches.length ? matches : [doc];
    for (let i = 0; i < targets.length; i += 400) {
      const batch = state.db.batch();
      targets.slice(i, i + 400).forEach(item => batch.update(
        state.db.collection(item.collection).doc(item.docId),
        { ...patch, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }
      ));
      await batch.commit();
    }
  }


  async function setFileVisibility(doc, nextVisibility) {
    const targets = state.docs.filter(item => item.fileId === doc.fileId);
    const rows = targets.length ? targets : [doc];
    for (let i = 0; i < rows.length; i += 400) {
      const batch = state.db.batch();
      rows.slice(i, i + 400).forEach(item => {
        const patch = { visibility: nextVisibility, updatedAt: firebase.firestore.FieldValue.serverTimestamp() };
        if (nextVisibility === 'archived' && item.visibility !== 'archived') patch.archivedFromVisibility = item.visibility;
        batch.update(state.db.collection(item.collection).doc(item.docId), patch);
      });
      await batch.commit();
    }
  }

  async function restoreFileVisibility(doc) {
    const targets = state.docs.filter(item => item.fileId === doc.fileId);
    const rows = targets.length ? targets : [doc];
    for (let i = 0; i < rows.length; i += 400) {
      const batch = state.db.batch();
      rows.slice(i, i + 400).forEach(item => {
        const previous = VALID_VISIBILITY.has(item.archivedFromVisibility) && item.archivedFromVisibility !== 'archived'
          ? item.archivedFromVisibility : 'published';
        batch.update(state.db.collection(item.collection).doc(item.docId), {
          visibility: previous,
          archivedFromVisibility: firebase.firestore.FieldValue.delete(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      });
      await batch.commit();
    }
  }

  async function handleDocAction(action, doc) {
    if (!doc) return;
    if (action === 'edit') { openEdit(doc); return; }
    try {
      if (action === 'visibility') {
        const next = doc.visibility === 'published' ? 'hidden' : 'published';
        await updateDoc(doc, { visibility: next }); toast(next === 'published' ? 'تم نشر العمل.' : 'تم إخفاء العمل وكل نسخه المكررة.');
      } else if (action === 'feature') {
        const next = !doc.isFeatured;
        const maxOrder = state.docs.filter(x => x.isFeatured).reduce((max, x) => Math.max(max, Number(x.featuredOrder) || 0), 0);
        await updateDoc(doc, { isFeatured: next, featuredOrder: next ? maxOrder + 1 : 0 }); toast(next ? 'تمت إضافة العمل إلى Best Work.' : 'تم إلغاء تمييز العمل.');
      } else if (action === 'archive') {
        if (!confirm(`أرشفة "${doc.title}"؟ سيظل محفوظاً ويمكن استعادته إلى حالته السابقة.`)) return;
        await setFileVisibility(doc, 'archived'); toast('تمت الأرشفة مع حفظ حالة النشر السابقة.');
      } else if (action === 'restore') {
        await restoreFileVisibility(doc); toast('تمت استعادة الحالة السابقة للعمل.');
      } else if (action === 'delete') {
        const duplicates = state.docs.filter(x => x.fileId === doc.fileId);
        if (!confirm(`حذف ${duplicates.length} سجل/سجلات مرتبطة بالفيديو "${doc.title}" من Firestore نهائياً؟ لن يتم حذف ملف Google Drive الأصلي.`)) return;
        const batch = state.db.batch();
        duplicates.forEach(item => batch.delete(state.db.collection(item.collection).doc(item.docId)));
        await batch.commit(); duplicates.forEach(item => state.selectedDocs.delete(docKey(item)));
        toast(`تم حذف ${duplicates.length} سجل Firestore. ملف Drive الأصلي لم يتغير.`);
      }
    } catch (error) { toast(`فشلت العملية: ${error.message}`, true); }
  }

  function openEdit(doc) {
    state.editCurrent = doc; $('editKey').value = docKey(doc); $('editTitle').value = doc.title === '(بدون عنوان)' ? '' : doc.title;
    $('editCategory').value = doc.genre || ''; $('editDuration').value = doc.duration || ''; $('editSection').value = doc.collection;
    $('editRole').value = doc.role || ''; $('editDescription').value = doc.description || '';
    $('editVisibility').value = doc.visibility; $('editVideoUrl').value = doc.videoUrl || ''; $('editThumbnail').value = doc.thumbnail || '';
    $('editFeatured').checked = doc.isFeatured; $('editFeaturedOrder').value = doc.featuredOrder; $('editSortOrder').value = doc.sortOrder;
    $('editBackdrop').classList.add('open');
  }
  function closeEdit() { $('editBackdrop').classList.remove('open'); state.editCurrent = null; }

  async function saveEdit(event) {
    event.preventDefault(); const doc = state.editCurrent; if (!doc) return;
    const isFeatured = $('editFeatured').checked;
    const maxFeaturedOrder = state.docs.filter(x => x.isFeatured).reduce((max, x) => Math.max(max, Number(x.featuredOrder) || 0), 0);
    const requestedFeaturedOrder = Math.max(0, Number($('editFeaturedOrder').value) || 0);
    const patch = {
      title: $('editTitle').value.trim(), genre: $('editCategory').value.trim(), category: $('editCategory').value.trim(),
      duration: $('editDuration').value.trim(), visibility: $('editVisibility').value,
      role: $('editRole').value.trim(), description: $('editDescription').value.trim(),
      videoUrl: safeUrl($('editVideoUrl').value), thumbnail: safeUrl($('editThumbnail').value) || (doc.fileId ? `https://lh3.googleusercontent.com/d/${encodeURIComponent(doc.fileId)}=w600` : ''),
      isFeatured, featuredOrder: isFeatured ? (requestedFeaturedOrder || maxFeaturedOrder + 1) : 0,
      sortOrder: Math.max(0, Number($('editSortOrder').value) || 0)
    };
    if (!patch.title || !patch.genre) return toast('العنوان والتصنيف مطلوبان.', true);
    if (!patch.videoUrl) return toast('رابط الفيديو غير صالح أو فارغ.', true);
    const targetCollection = $('editSection').value;
    const btn = $('editForm').querySelector('[type=submit]'); setBusy(btn, true, 'جاري الحفظ...');
    try {
      if (targetCollection === doc.collection) await updateDoc(doc, patch);
      else {
        const copies = state.docs.filter(item => item.fileId === doc.fileId);
        if (copies.length > 1) throw new Error('هذا الفيديو له أكثر من سجل في Firestore. نفّذ Reconciliation أولاً حتى لا تترك نسخة مكررة في القسم القديم.');
        const sourceRef = state.db.collection(doc.collection).doc(doc.docId);
        // New collection uses the stable Drive File ID, never the legacy drv_ ID.
        const destinationRef = state.db.collection(targetCollection).doc(doc.fileId);
        await state.db.runTransaction(async tx => {
          const [sourceSnap, destinationSnap] = await Promise.all([tx.get(sourceRef), tx.get(destinationRef)]);
          if (!sourceSnap.exists) throw new Error('السجل الأصلي لم يعد موجوداً.');
          if (destinationSnap.exists) throw new Error('يوجد بالفعل سجل Canonical لنفس الفيديو في القسم المستهدف. راجع Reconciliation قبل النقل.');
          tx.set(destinationRef, { ...sourceSnap.data(), ...patch, fileId: doc.fileId, movedFrom: doc.collection, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
          tx.delete(sourceRef);
        });
      }
      closeEdit(); toast('تم حفظ التعديلات.');
    } catch (error) { toast(`تعذر حفظ التعديلات: ${error.message}`, true); }
    finally { setBusy(btn, false); }
  }

  async function bulkAction(action) {
    const keys = [...state.selectedDocs];
    if (!keys.length) return toast('حدد عملاً واحداً على الأقل.', true);
    const selectedRows = keys.map(key => state.docs.find(doc => docKey(doc) === key)).filter(Boolean);
    const selectedFileIds = [...new Set(selectedRows.map(doc => doc.fileId).filter(Boolean))];
    const selected = state.docs.filter(doc => selectedFileIds.includes(doc.fileId) && (action !== 'restore' || doc.visibility === 'archived'));
    if (!selected.length) return toast(action === 'restore' ? 'حدد عملاً مؤرشفاً لاستعادته.' : 'لم يتم العثور على سجلات محددة.', true);
    if (action === 'delete' && !confirm(`حذف ${selected.length} سجل تابع لـ${selectedFileIds.length} فيديو نهائياً؟ ملفات Drive الأصلية لن تُحذف.`)) return;
    const button = document.querySelector(`[data-bulk="${action}"]`); setBusy(button, true, 'جاري التنفيذ...');
    try {
      let nextFeaturedOrder = state.docs.filter(x => x.isFeatured).reduce((max, x) => Math.max(max, Number(x.featuredOrder) || 0), 0) + 1;
      const featuredOrderByFileId = new Map();
      if (action === 'feature') selectedFileIds.forEach(fileId => featuredOrderByFileId.set(fileId, nextFeaturedOrder++));
      for (let i = 0; i < selected.length; i += 400) {
        const batch = state.db.batch();
        selected.slice(i, i + 400).forEach(doc => {
          const ref = state.db.collection(doc.collection).doc(doc.docId);
          if (action === 'delete') batch.delete(ref);
          else if (action === 'feature') batch.update(ref, { isFeatured: true, featuredOrder: featuredOrderByFileId.get(doc.fileId), updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
          else if (action === 'unfeature') batch.update(ref, { isFeatured: false, featuredOrder: 0, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
          else if (action === 'archived') batch.update(ref, { visibility: 'archived', archivedFromVisibility: doc.visibility === 'archived' ? (doc.archivedFromVisibility || 'published') : doc.visibility, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
          else if (action === 'restore') batch.update(ref, { visibility: VALID_VISIBILITY.has(doc.archivedFromVisibility) && doc.archivedFromVisibility !== 'archived' ? doc.archivedFromVisibility : 'published', archivedFromVisibility: firebase.firestore.FieldValue.delete(), updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
          else batch.update(ref, { visibility: action, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
        });
        await batch.commit();
      }
      state.selectedDocs.clear();
      toast(`تم تنفيذ الإجراء على ${selectedFileIds.length} فيديو (${selected.length} سجل/نسخة).`);
    } catch (error) { toast(`تعذرت العملية الجماعية: ${error.message}`, true); }
    finally { setBusy(button, false); }
  }

  function parseDriveId(input) { return Core.parseDriveId(input); }
  function durationLabel(ms) {
    const seconds = Math.max(0, Math.floor(Number(ms || 0) / 1000)); if (!seconds) return '';
    const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  }
  async function driveApi(path, apiKey) {
    const response = await fetch(`https://www.googleapis.com/drive/v3/${path}${path.includes('?') ? '&' : '?'}key=${encodeURIComponent(apiKey)}`, { headers: { Accept: 'application/json' } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error?.message || `Google Drive API error (${response.status})`);
    return payload;
  }
  function mapDriveFile(file) {
    return {
      id: file.id, name: file.name || 'Untitled video', mimeType: file.mimeType,
      // Drive API thumbnailLink may be short-lived; use the stable share-link thumbnail URL.
      thumbnailLink: safeUrl(file.thumbnailLink) || `https://lh3.googleusercontent.com/d/${file.id}=w600`,
      webViewLink: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
      videoUrl: `https://drive.google.com/file/d/${file.id}/preview`, duration: durationLabel(file.videoMediaMetadata?.durationMillis)
    };
  }
  async function getDriveFile(fileId, apiKey) {
    const fields = 'id,name,mimeType,thumbnailLink,webViewLink,videoMediaMetadata,trashed';
    const data = await driveApi(`files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(fields)}&supportsAllDrives=true`, apiKey);
    if (data.trashed) throw new Error('الملف موجود في سلة المهملات.');
    if (!String(data.mimeType || '').startsWith('video/')) throw new Error('الرابط لا يشير إلى ملف فيديو.');
    return mapDriveFile(data);
  }
  async function listDriveFolder(folderId, apiKey) {
    const result = await Core.paginateDriveFolder(folderId, async ({ folderId: parentId, pageToken, pageSize }) => {
      const params = new URLSearchParams({
        q: `'${parentId}' in parents and trashed = false`,
        pageSize: String(pageSize),
        fields: 'nextPageToken,files(id,name,mimeType,thumbnailLink,webViewLink,videoMediaMetadata,trashed)',
        supportsAllDrives: 'true', includeItemsFromAllDrives: 'true'
      });
      if (pageToken) params.set('pageToken', pageToken);
      return driveApi(`files?${params.toString()}`, apiKey);
    }, {
      pageSize: 100,
      maxFiles: 5000,
      onPage: ({ count, pages }) => {
        $('driveProgress').classList.remove('hidden');
        $('driveStatus').textContent = `تم جلب ${count} ملف فيديو · صفحات مكتملة: ${pages}`;
      }
    });
    return result.files.map(mapDriveFile);
  }


  function renderImportPreview() {
    const list = $('previewList'); $('previewWrap').classList.remove('hidden');
    $('previewCount').textContent = `${state.driveItems.length} ملف تم العثور عليه · ${state.selectedImport.size} محدد`;
    if (!state.driveItems.length) { list.innerHTML = '<div class="empty">لم يتم العثور على فيديوهات.</div>'; return; }
    list.innerHTML = state.driveItems.map(item => {
      const thumb = safeUrl(item.thumbnailLink) || 'profile.jpg';
      const selected = state.selectedImport.has(item.id);
      const category = item.category || $('defaultCategory').value.trim();
      const section = item.section || $('defaultSection').value;
      const visibility = item.visibility || 'draft';
      return `<article class="preview-item" data-import-id="${esc(item.id)}">
        <input class="import-check" type="checkbox" data-id="${esc(item.id)}" ${selected ? 'checked' : ''} aria-label="اختيار ${esc(item.name)}">
        <img src="${esc(thumb)}" loading="lazy" alt="" onerror="this.onerror=null;this.src='profile.jpg'">
        <div style="min-width:0"><div class="card-title">${esc(item.name)}</div><div class="meta">${esc(item.duration || 'المدة غير متاحة')} · <a href="${esc(safeUrl(item.webViewLink))}" target="_blank" rel="noopener" style="color:var(--blue)">فتح Drive ↗</a></div>
          <div class="preview-fields">
            <input class="input title-field import-title" maxlength="140" value="${esc(item.title || item.name.replace(/\.[^.]+$/, ''))}" aria-label="العنوان">
            <input class="input import-category" maxlength="80" value="${esc(category)}" aria-label="التصنيف">
            <input class="input import-role" maxlength="180" value="${esc(item.role || 'Edit • Sound Design • Color')}" aria-label="دورك في المشروع">
            <textarea class="input import-description" maxlength="600" aria-label="وصف العمل" placeholder="وصف مختصر">${esc(item.description || '')}</textarea>
            <select class="import-section" aria-label="نوع الفيديو"><option value="shortVideos" ${section === 'shortVideos' ? 'selected' : ''}>Shorts</option><option value="longVideos" ${section === 'longVideos' ? 'selected' : ''}>Long</option></select>
            <select class="import-visibility" aria-label="حالة الفيديو"><option value="draft" ${visibility === 'draft' ? 'selected' : ''}>Draft</option><option value="published" ${visibility === 'published' ? 'selected' : ''}>Published</option><option value="hidden" ${visibility === 'hidden' ? 'selected' : ''}>Hidden</option></select>
            <label class="checkline tiny"><input type="checkbox" class="import-featured" ${item.isFeatured ? 'checked' : ''}> Featured</label>
          </div>
        </div>
      </article>`;
    }).join('');
    list.querySelectorAll('.import-check').forEach(cb => cb.addEventListener('change', () => {
      cb.checked ? state.selectedImport.add(cb.dataset.id) : state.selectedImport.delete(cb.dataset.id); renderImportCountOnly();
    }));
    list.querySelectorAll('.import-title,.import-category,.import-role,.import-description,.import-section,.import-visibility,.import-featured').forEach(input => input.addEventListener('change', (event) => {
      const card = event.target.closest('[data-import-id]'); const item = state.driveItems.find(x => x.id === card.dataset.importId); if (!item) return;
      item.title = card.querySelector('.import-title').value.trim(); item.category = card.querySelector('.import-category').value.trim();
      item.role = card.querySelector('.import-role').value.trim(); item.description = card.querySelector('.import-description').value.trim();
      item.section = card.querySelector('.import-section').value; item.visibility = card.querySelector('.import-visibility').value; item.isFeatured = card.querySelector('.import-featured').checked;
    }));
  }
  function renderImportCountOnly() { $('previewCount').textContent = `${state.driveItems.length} ملف تم العثور عليه · ${state.selectedImport.size} محدد`; }

  async function fetchDrive() {
    const button = $('fetchDriveBtn'); const key = $('driveApiKey').value.trim();
    if (!key) return toast('أدخل Google Drive API Key مقيداً بدومين الموقع.', true);
    let parsed; try { parsed = parseDriveId($('driveUrl').value); } catch (error) { return toast(error.message, true); }
    setBusy(button, true, 'جاري جلب الملفات...'); $('driveStatus').textContent = ''; $('driveProgress').classList.remove('hidden'); $('driveProgress').classList.add('busy'); $('driveProgress').querySelector('i').style.width = '35%';
    $('previewWrap').classList.add('hidden'); state.driveItems = []; state.selectedImport.clear();
    try {
      const files = parsed.isFolder ? await listDriveFolder(parsed.id, key) : [await getDriveFile(parsed.id, key)];
      const unique = new Map(); files.forEach(file => { if (!unique.has(file.id)) unique.set(file.id, file); });
      const nextSortOrder = state.docs.reduce((max, doc) => Math.max(max, Number(doc.sortOrder) || 0), -1) + 1;
      state.driveItems = [...unique.values()].map((file, index) => ({
        ...file,
        title: file.name.replace(/\.[^.]+$/, ''),
        category: $('defaultCategory').value.trim(),
        section: $('defaultSection').value,
        visibility: 'draft',
        isFeatured: false,
        sortOrder: nextSortOrder + index
      }));
      // Default to selected only when there is exactly one explicitly supplied file.
      if (!parsed.isFolder && state.driveItems[0]) state.selectedImport.add(state.driveItems[0].id);
      $('driveStatus').textContent = `اكتمل الجلب: ${state.driveItems.length} فيديو فريد. راجع البيانات وحدد ما تريد استيراده.`;
      $('driveProgress').querySelector('i').style.width = '100%'; renderImportPreview();
    } catch (error) { $('driveStatus').textContent = error.message; $('driveProgress').querySelector('i').style.width = '0%'; toast(error.message, true); }
    finally { $('driveProgress').classList.remove('busy'); setBusy(button, false); }
  }

  async function lookupExisting(fileId) {
    const refs = [
      { collection: 'shortVideos', id: fileId }, { collection: 'longVideos', id: fileId },
      { collection: 'shortVideos', id: `drv_${fileId}` }, { collection: 'longVideos', id: `drv_${fileId}` }
    ];
    const snaps = await Promise.all(refs.map(x => state.db.collection(x.collection).doc(x.id).get()));
    return snaps.map((snap, index) => snap.exists ? { ...refs[index], ref: snap.ref, data: snap.data(), canonical: refs[index].id === fileId } : null).filter(Boolean);
  }
  const ADMIN_PRESERVED_FIELDS = ['visibility', 'isFeatured', 'featuredOrder', 'sortOrder'];
  const IMPORT_METADATA_FIELDS = ['title', 'genre', 'category', 'description', 'role', 'duration'];
  function mergeImportedData(item, existing, refreshMetadata = false, featuredOrder = 0) {
    const fresh = {
      fileId: item.id, title: item.title.trim(), genre: item.category.trim(), category: item.category.trim(),
      description: item.description || '', role: item.role || 'Edit • Sound Design • Color',
      duration: item.duration || '', videoUrl: item.videoUrl, thumbnail: item.thumbnailLink,
      poster: item.thumbnailLink, source: 'google_drive', sourceUrl: item.webViewLink,
      visibility: item.visibility || 'draft', isFeatured: item.isFeatured === true,
      featuredOrder: item.isFeatured ? Number(item.featuredOrder || featuredOrder || 0) : 0,
      sortOrder: Number(item.sortOrder || 0),
      importedAt: firebase.firestore.FieldValue.serverTimestamp(), updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    if (!existing) return { ...fresh, createdAt: firebase.firestore.FieldValue.serverTimestamp() };
    const result = { ...fresh, ...existing.data };
    // Metadata refresh is opt-in; visibility, featured state and both order values stay admin-owned.
    if (refreshMetadata) IMPORT_METADATA_FIELDS.forEach(field => { if (fresh[field] !== undefined) result[field] = fresh[field]; });
    ADMIN_PRESERVED_FIELDS.forEach(field => { if (existing.data[field] !== undefined) result[field] = existing.data[field]; });
    result.fileId = item.id;
    result.visibility = VALID_VISIBILITY.has(existing.data.visibility) ? existing.data.visibility : deriveVisibility(existing.data);
    if (typeof existing.data.isFeatured !== 'boolean') {
      const seedIndex = (window.PORTFOLIO_FEATURED_IDS || []).indexOf(item.id);
      result.isFeatured = seedIndex >= 0;
      result.featuredOrder = seedIndex >= 0 ? seedIndex + 1 : 0;
    }
    if (result.isFeatured && !Number(result.featuredOrder)) result.featuredOrder = Number(featuredOrder) || 1;
    if (existing.data.sortOrder === undefined) result.sortOrder = Number(item.sortOrder || 0);
    return result;
  }

  async function saveSelectedImport() {
    const selected = state.driveItems.filter(item => state.selectedImport.has(item.id));
    if (!selected.length) return toast('حدد فيديو واحداً على الأقل.', true);
    const button = $('saveSelectedImport'); setBusy(button, true, 'جاري الحفظ الآمن...');
    let created = 0, migrated = 0, updated = 0, skipped = 0; const conflicts = [];
    try {
      // Prepare reads in small concurrent groups to avoid serial latency and excessive bursts.
      const operations = [];
      let featuredCursor = state.docs.filter(x => x.isFeatured).reduce((max, x) => Math.max(max, Number(x.featuredOrder) || 0), 0) + 1;
      const featuredOrderById = new Map();
      selected.forEach(item => { if (item.isFeatured) featuredOrderById.set(item.id, featuredCursor++); });
      for (let offset = 0; offset < selected.length; offset += 20) {
        const group = selected.slice(offset, offset + 20);
        const results = await Promise.all(group.map(async (item, groupIndex) => {
          if (!item.title || !item.category) return { skipped: true, conflict: `${item.name}: العنوان أو التصنيف فارغ` };
          const matches = await lookupExisting(item.id);
          if (matches.length > 1) return { skipped: true, conflict: `${item.name}: توجد ${matches.length} سجلات بنفس Drive ID؛ يلزم حل التكرار قبل الاستيراد` };
          const existing = matches[0] || null;
          if (existing?.canonical && !$('updateExisting').checked) return { skipped: true };
          const targetCollection = item.section;
          if (!['shortVideos', 'longVideos'].includes(targetCollection)) return { skipped: true, conflict: `${item.name}: نوع الفيديو غير صالح` };
          if (existing?.canonical && existing.collection !== targetCollection) {
            return { skipped: true, conflict: `${item.name}: السجل موجود في ${existing.collection}؛ غيّر القسم من نافذة التعديل حتى يتم النقل ذرياً` };
          }
          const suggestedFeaturedOrder = item.isFeatured ? (featuredOrderById.get(item.id) || 0) : 0;
          const data = mergeImportedData(item, existing, Boolean(existing?.canonical && $('updateExisting').checked), suggestedFeaturedOrder);
          return {
            operation: {
              item,
              targetRef: state.db.collection(targetCollection).doc(item.id),
              data,
              existing,
              targetCollection
            }
          };
        }));
        results.forEach(result => {
          if (result.skipped) { skipped++; if (result.conflict) conflicts.push(result.conflict); }
          else operations.push(result.operation);
        });
      }
      if (!operations.length) {
        const message = `لم يتم حفظ أي فيديو. تم تخطي ${skipped}، وتوجد ${conflicts.length} ملاحظة تحتاج مراجعة.`;
        $('driveStatus').textContent = message;
        if (conflicts.length) showAlert(conflicts.slice(0, 12).join(' | '), 'error');
        toast(message, true);
        return;
      }
      for (let i = 0; i < operations.length; i += 200) {
        const batch = state.db.batch();
        operations.slice(i, i + 200).forEach(op => {
          batch.set(op.targetRef, op.data, { merge: true });
          if (op.existing && !op.existing.canonical) batch.delete(op.existing.ref);
        });
        await batch.commit();
        operations.slice(i, i + 200).forEach(op => {
          if (!op.existing) created++; else if (!op.existing.canonical) migrated++; else updated++;
        });
      }
      const report = `تم حفظ Firestore بنجاح. جديد: ${created} · توحيد ID قديم: ${migrated} · تحديث: ${updated} · متخطى: ${skipped}`;
      $('driveStatus').textContent = report + (conflicts.length ? ` · تعارضات: ${conflicts.length}` : '');
      if (conflicts.length) showAlert(conflicts.slice(0, 12).join(' | '), 'error'); else hideAlert();
      toast(report, conflicts.length > 0);
      if (created + migrated + updated > 0) {
        const savedIds = new Set(operations.map(x => x.item.id));
        state.driveItems = state.driveItems.filter(x => !savedIds.has(x.id));
        savedIds.forEach(id => state.selectedImport.delete(id)); renderImportPreview();
      }
    } catch (error) { toast(`فشل الحفظ إلى Firestore: ${error.message}. لم يتم حفظ نسخة محلية بديلة.`, true); }
    finally { setBusy(button, false); }
  }


  function staticCatalogItems() {
    const list = Array.isArray(window.ALL_PORTFOLIO_VIDEOS) ? window.ALL_PORTFOLIO_VIDEOS : [];
    return list.map((item, index) => {
      const fileId = String(item.fileId || item.id || '').trim();
      return {
        ...item, fileId, index,
        collection: item.type === 'long' || item.section === 'longVideos' ? 'longVideos' : 'shortVideos'
      };
    }).filter(item => item.fileId);
  }

  function normalizeFirestoreRows(collection, snapshot) {
    return snapshot.docs.map(doc => ({ collection, id: doc.id, data: doc.data(), fileId: String(doc.data().fileId || doc.id.replace(/^drv_/, '')) }));
  }

  async function buildReconciliationPlan() {
    const catalog = staticCatalogItems();
    const [shortSnapshot, longSnapshot] = await Promise.all([
      state.db.collection('shortVideos').get(), state.db.collection('longVideos').get()
    ]);
    const existingRows = [
      ...normalizeFirestoreRows('shortVideos', shortSnapshot),
      ...normalizeFirestoreRows('longVideos', longSnapshot)
    ];
    return Core.buildReconciliationPlan(
      catalog,
      existingRows,
      window.PORTFOLIO_FEATURED_IDS || [],
      { shortVideos: shortSnapshot.size, longVideos: longSnapshot.size }
    );
  }

  function printReconciliationReport(plan, post = false) {
    const t = plan.totals;
    const lines = [
      post ? 'POST-MIGRATION VERIFICATION' : 'READ-ONLY DRY RUN',
      `Catalog records: ${t.catalog}`,
      `Target shortVideos: ${t.catalogShorts}`,
      `Target longVideos: ${t.catalogLongs}`,
      `Current Firestore shortVideos: ${t.firestoreShorts}`,
      `Current Firestore longVideos: ${t.firestoreLongs}`,
      `New canonical documents: ${t.created}`,
      `Canonical documents already present: ${t.canonicalKept}`,
      `Legacy documents to remove after merge: ${t.legacyToRemove}`,
      `Duplicate groups in catalog: ${t.duplicateGroups}`,
      `Unmatched documents preserved: ${t.unmatchedPreserved}`,
      `Conflicts requiring manual review: ${t.conflicts}`
    ];
    if (plan.conflicts.length) lines.push('', 'CONFLICTS:', ...plan.conflicts.slice(0, 30));
    if (plan.unmatched.length) lines.push('', 'UNMATCHED (WILL NOT BE DELETED):', ...plan.unmatched.slice(0, 30).map(row => `${row.collection}/${row.id} → ${row.fileId}`));
    if (post && plan.verification) lines.push('', 'VERIFICATION:', ...plan.verification);
    $('reconcileReport').textContent = lines.join('\n');
  }

  async function runReconciliation() {
    const button = $('reconcileExecute'); setBusy(button, true, 'جاري الترحيل والتحقق...');
    try {
      const plan = await buildReconciliationPlan();
      state.reconcilePlan = plan;
      printReconciliationReport(plan);
      if (plan.conflicts.length) {
        button.disabled = true;
        throw new Error(`تم إيقاف الترحيل لوجود ${plan.conflicts.length} تعارضاً. راجع تقرير الفحص.`);
      }
      if (!confirm(`سيتم توحيد ${plan.totals.catalog} سجل كتالوج. إنشاء ${plan.totals.created}، حذف ${plan.totals.legacyToRemove} IDs قديمة بعد الدمج، والإبقاء على ${plan.totals.unmatchedPreserved} سجلاً غير مطابق دون حذف. هل تريد المتابعة؟`)) return;

      let batch = state.db.batch(); let writes = 0; let created = 0, merged = 0, deleted = 0, filled = 0;
      for (const entry of plan.plans) {
        const needsSet = Object.keys(entry.patch).length > 0;
        const opWrites = (needsSet ? 1 : 0) + entry.legacyRows.length;
        if (!opWrites) continue;
        if (writes + opWrites > 450) { await batch.commit(); batch = state.db.batch(); writes = 0; }
        const destination = state.db.collection(entry.targetCollection).doc(entry.item.fileId);
        if (needsSet) {
          const data = { ...entry.patch, updatedAt: firebase.firestore.FieldValue.serverTimestamp() };
          if (!entry.canonicalDestination && !entry.rows.length) data.createdAt = firebase.firestore.FieldValue.serverTimestamp();
          batch.set(destination, data, { merge: true });
          if (!entry.rows.length) created++;
          else { merged++; if (entry.canonicalDestination) filled++; }
          writes++;
        }
        entry.legacyRows.forEach(row => {
          batch.delete(state.db.collection(row.collection).doc(row.id)); writes++; deleted++;
        });
      }
      if (writes) await batch.commit();

      const verify = await buildReconciliationPlan();
      const catalogIds = new Set(verify.catalog.map(x => x.fileId));
      const postRows = verify.existingRows.filter(row => catalogIds.has(row.fileId));
      const duplicateIds = [...new Set(postRows.map(row => row.fileId))].filter(id => postRows.filter(row => row.fileId === id).length > 1);
      // A record in the wrong collection is not sufficient: Shorts and Long-form have
      // separate public queries and must each contain the canonical document.
      const missing = verify.catalog.filter(item => !postRows.some(row => row.fileId === item.fileId && row.collection === item.collection));
      const wrongCollection = verify.catalog.filter(item => postRows.some(row => row.fileId === item.fileId) && !postRows.some(row => row.fileId === item.fileId && row.collection === item.collection));
      verify.verification = [
        `Catalog entries in their required collection: ${verify.catalog.length - missing.length}/${verify.catalog.length}`,
        `Duplicate File IDs across collections: ${duplicateIds.length}`,
        `Missing or misplaced catalog records: ${missing.length}`,
        `Records present only in the wrong collection: ${wrongCollection.length}`,
        `Unmatched legacy records retained: ${verify.unmatched.length}`,
        `Writes applied: ${created + merged} · legacy deletes: ${deleted} · canonical fills: ${filled}`
      ];
      const migrationComplete = !missing.length && !duplicateIds.length && !verify.conflicts.length;
      if (migrationComplete) {
        // This flag is the deployment gate: the public site keeps its static catalog until
        // the entire catalog is present and unique in Firestore.
        await state.db.collection('settings').doc('main').set({
          firestoreCatalogAuthoritative: true,
          catalogMigratedAt: firebase.firestore.FieldValue.serverTimestamp(),
          catalogMigratedCount: verify.catalog.length
        }, { merge: true });
        verify.verification.push('Public catalog mode: switched to Firestore after successful verification.');
      } else {
        verify.verification.push('Public catalog mode: unchanged; Firestore has NOT been activated as source of truth.');
      }
      printReconciliationReport(verify, true);
      state.reconcilePlan = verify;
      if (migrationComplete) toast('اكتمل الترحيل والتحقق. تم تفعيل Firestore كمصدر الحقيقة للموقع.');
      else toast('اكتمل جزء من الترحيل، لكن لم يتم تفعيل Firestore للموقع. راجع التقرير.', true);
      subscribeData();
    } catch (error) {
      toast(`توقف الترحيل: ${error.message}`, true);
      $('reconcileReport').textContent += `\n\nEXECUTION ERROR: ${error.message}`;
    } finally {
      setBusy(button, false);
      button.disabled = Boolean(state.reconcilePlan && state.reconcilePlan.conflicts.length);
    }
  }

  async function previewReconciliation() {
    const button = $('reconcileDryRun'); setBusy(button, true, 'جاري الفحص دون كتابة...');
    try {
      const plan = await buildReconciliationPlan(); state.reconcilePlan = plan; printReconciliationReport(plan);
      $('reconcileExecute').disabled = plan.conflicts.length > 0 || plan.catalog.length === 0;
      toast(plan.conflicts.length ? `تم العثور على ${plan.conflicts.length} تعارضاً؛ الترحيل متوقف.` : 'اكتمل الفحص الجاف. لم يتم إجراء أي كتابة.');
    } catch (error) { $('reconcileReport').textContent = error.message; toast(error.message, true); }
    finally { setBusy(button, false); }
  }

  function wireEvents() {
    $('loginBtn').addEventListener('click', async () => {
      $('loginError').classList.add('hidden');
      try { await state.auth.signInWithEmailAndPassword($('email').value.trim(), $('password').value); }
      catch (error) { $('loginError').textContent = `تعذر تسجيل الدخول: ${error.message}`; $('loginError').classList.remove('hidden'); }
    });
    $('password').addEventListener('keydown', e => { if (e.key === 'Enter') $('loginBtn').click(); });
    $('logoutBtn').addEventListener('click', () => state.auth.signOut());
    ['searchInput', 'collectionFilter', 'categoryFilter', 'sortFilter'].forEach(id => $(id).addEventListener('input', renderDocs));
    $('statusFilters').addEventListener('click', e => {
      const button = e.target.closest('[data-status]'); if (!button) return;
      state.status = button.dataset.status; $('statusFilters').querySelectorAll('.filter').forEach(x => x.classList.toggle('active', x === button)); renderDocs();
    });
    $('videoGrid').addEventListener('click', e => {
      const button = e.target.closest('[data-action]'); if (!button) return;
      const doc = state.docs.find(x => docKey(x) === button.dataset.key); handleDocAction(button.dataset.action, doc);
    });
    $('videoGrid').addEventListener('change', e => {
      if (!e.target.matches('.doc-check')) return;
      e.target.checked ? state.selectedDocs.add(e.target.dataset.key) : state.selectedDocs.delete(e.target.dataset.key); updateSelectedCount();
    });
    $('selectVisible').addEventListener('change', () => {
      state.visibleDocs.forEach(doc => $('selectVisible').checked ? state.selectedDocs.add(docKey(doc)) : state.selectedDocs.delete(docKey(doc))); renderDocs();
    });
    document.querySelectorAll('[data-bulk]').forEach(button => button.addEventListener('click', () => bulkAction(button.dataset.bulk)));
    $('editForm').addEventListener('submit', saveEdit); $('closeEdit').addEventListener('click', closeEdit); $('cancelEdit').addEventListener('click', closeEdit);
    $('editBackdrop').addEventListener('click', e => { if (e.target === $('editBackdrop')) closeEdit(); });
    document.querySelectorAll('[data-import-mode]').forEach(button => button.addEventListener('click', () => {
      state.importMode = button.dataset.importMode; document.querySelectorAll('[data-import-mode]').forEach(x => x.classList.toggle('active', x === button));
      $('driveUrl').placeholder = state.importMode === 'folder' ? 'https://drive.google.com/drive/folders/...' : 'https://drive.google.com/file/d/...';
    }));
    $('fetchDriveBtn').addEventListener('click', fetchDrive); $('saveSelectedImport').addEventListener('click', saveSelectedImport);
    $('reconcileDryRun').addEventListener('click', previewReconciliation); $('reconcileExecute').addEventListener('click', runReconciliation);
    $('selectAllImport').addEventListener('click', () => { state.driveItems.forEach(x => state.selectedImport.add(x.id)); renderImportPreview(); });
    $('selectNewImport').addEventListener('click', async () => {
      const button = $('selectNewImport'); setBusy(button, true, 'جاري فحص الموجود...');
      try {
        for (let offset = 0; offset < state.driveItems.length; offset += 20) {
          const group = state.driveItems.slice(offset, offset + 20);
          const checks = await Promise.all(group.map(async item => ({ id: item.id, exists: (await lookupExisting(item.id)).length > 0 })));
          checks.forEach(result => result.exists ? state.selectedImport.delete(result.id) : state.selectedImport.add(result.id));
        }
        renderImportPreview();
      } catch (error) { toast(error.message, true); }
      finally { setBusy(button, false); }
    });
    $('clearImport').addEventListener('click', () => { state.selectedImport.clear(); renderImportPreview(); });
  }

  async function handleAuth(user) {
    if (!user) {
      state.user = null; state.unsubs.forEach(fn => fn()); state.unsubs = [];
      $('appView').classList.add('hidden'); $('loginView').classList.remove('hidden'); return;
    }
    await user.reload(); const fresh = state.auth.currentUser;
    if (!fresh || !ADMIN_EMAILS.includes(String(fresh.email || '').toLowerCase()) || !fresh.emailVerified) {
      await state.auth.signOut(); $('loginView').classList.remove('hidden'); $('loginError').textContent = 'الحساب غير مصرح به أو البريد الإلكتروني غير موثق.'; $('loginError').classList.remove('hidden'); return;
    }
    state.user = fresh; await fresh.getIdToken(true);
    $('loginView').classList.add('hidden'); $('appView').classList.remove('hidden'); hideAlert(); subscribeData();
  }

  try {
    initFirebase(); wireEvents(); state.auth.onAuthStateChanged(user => handleAuth(user).catch(error => showAlert(error.message)));
  } catch (error) {
    $('loginView').classList.remove('hidden'); $('loginError').textContent = error.message; $('loginError').classList.remove('hidden');
  }
})();
