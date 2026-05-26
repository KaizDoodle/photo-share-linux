const code = new URLSearchParams(location.search).get('code')?.toUpperCase();
if (!code) location.href = '/';

const roomLabel = document.getElementById('room-label');
const roomCode = document.getElementById('room-code');
const copyLink = document.getElementById('copy-link');
const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');
const pickBtn = document.getElementById('pick-files');
const statusEl = document.getElementById('upload-status');
const gallery = document.getElementById('gallery');
const usageFill = document.getElementById('usage-fill');
const usageText = document.getElementById('usage-text');
const downloadAll = document.getElementById('download-all');
const pinToggle = document.getElementById('pin-toggle');
const expiryInfo = document.getElementById('expiry-info');
const albumBar = document.getElementById('album-bar');
const albumFilter = document.getElementById('album-filter');
const newAlbumBtn = document.getElementById('new-album');
const albumLock = document.getElementById('album-lock');
const uploadTarget = document.getElementById('upload-target');
const uploadTargetRow = document.getElementById('upload-target-row');

let currentRoom = null;
let roomLimit = 0;
let albumsList = [];       // [{id, name, photo_count}]
let albumView = 'all';     // 'all' | 'unsorted' | <albumId>  (also the upload target)
let albumsEnabled = false; // true only for account-owned rooms
downloadAll.href = `/rooms/${code}/zip`;

// On share-capable phones, add a "Save all to Photos" button beside the zip download.
if (canSharePhotos() && downloadAll.parentElement) {
  const saveAll = document.createElement('button');
  saveAll.type = 'button';
  saveAll.id = 'save-all';
  saveAll.className = 'btn';
  saveAll.textContent = 'save all to photos';
  saveAll.addEventListener('click', () => saveAllToPhotos(saveAll));
  downloadAll.parentElement.insertBefore(saveAll, downloadAll);
}

function fmtBytes(b) {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${(b / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function renderUsage(usage) {
  const pct = Math.min(100, (usage.bytes / usage.limit_bytes) * 100);
  usageFill.style.width = `${pct}%`;
  usageFill.classList.toggle('warn', pct >= 80 && pct < 100);
  usageFill.classList.toggle('full', pct >= 100);
  const tier = usage.plan ? usage.plan : 'quick share';
  const scopeLabel = ` · ${tier}`;
  usageText.textContent =
    `${fmtBytes(usage.bytes)} / ${fmtBytes(usage.limit_bytes)} · ${usage.files} file${usage.files === 1 ? '' : 's'}${scopeLabel}`;
  roomLimit = usage.limit_bytes;
}

function placeholderIcon(mime) {
  if (mime.startsWith('video/')) return '🎥';
  if (mime === 'image/heic' || mime === 'image/heif') return '📱';
  if (mime.startsWith('image/x-')) return '📷';
  return '🖼️';
}

const THUMBABLE = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  'image/avif', 'image/heic', 'image/heif', 'image/tiff',
]);
function canThumb(mime) {
  return THUMBABLE.has(mime);
}

function renderExpiry(room) {
  if (room.pinned) {
    expiryInfo.textContent = 'pinned · never expires';
    pinToggle.textContent = '📌 unpin';
    pinToggle.classList.add('on');
  } else if (room.expires_at) {
    const daysLeft = Math.max(0, Math.ceil((room.expires_at - Date.now()) / 86400000));
    expiryInfo.textContent = daysLeft === 0 ? 'expires today' : `expires in ${daysLeft}d`;
    pinToggle.textContent = '📌 pin';
    pinToggle.classList.remove('on');
  } else {
    expiryInfo.textContent = '';
    pinToggle.textContent = '📌 pin';
    pinToggle.classList.remove('on');
  }
}

async function loadRoom() {
  const resp = await fetch(`/rooms/${code}`);
  if (!resp.ok) {
    alert('room not found');
    location.href = '/';
    return;
  }
  const room = await resp.json();
  currentRoom = room;
  document.title = `media-dump — ${room.label ?? room.code}`;
  if (document.activeElement !== roomLabel) {
    roomLabel.textContent = room.label || 'untitled room';
  }
  roomCode.textContent = room.code;
  renderExpiry(room);
  albumsEnabled = !!room.owner_id;
  albumBar.hidden = false; // always show the bar — locked teaser for quick-share rooms
  albumBar.classList.toggle('locked', !albumsEnabled);
  albumLock.hidden = albumsEnabled;
  uploadTargetRow.hidden = !albumsEnabled;
  if (albumsEnabled) await loadAlbums();
  else await renderAlbumLock();
  if (room.usage) renderUsage(room.usage);
  if (window.MyRooms) window.MyRooms.touch(room.code, room.label);
}

// ----- albums (account-owned rooms only) -----
async function getMe() {
  try { const r = await fetch('/auth/me'); return r.ok ? await r.json() : null; }
  catch { return null; }
}

// Albums depend on how THIS room was created, not on the viewer's login.
// A quick-share room can never have albums — even for a logged-in viewer.
async function renderAlbumLock() {
  const me = await getMe();
  if (me) {
    albumLock.innerHTML =
      '<span class="album-lock-msg">🔒 This is a quick-share room — albums only exist in rooms created by an account.</span>' +
      '<a href="/" class="btn">create a new room</a>';
      
  } else {
    albumLock.innerHTML =
      '<span class="album-lock-msg">🔒 Albums are a free account feature — log in, then create a room.</span>' +
      '<a href="/login.html" class="btn secondary">log in</a>' +
      '<a href="/signup.html" class="btn">create account</a>';
  }
}

async function loadAlbums() {
  try {
    albumsList = await (await fetch(`/rooms/${code}/albums`)).json();
  } catch { albumsList = []; }
  renderAlbumBar();
}

function renderAlbumBar() {
  // filter: "All media" + each album (no separate "Unsorted" — it's a block in the All view)
  const opts = ['<option value="all">All media</option>'];
  for (const a of albumsList) {
    opts.push(`<option value="${a.id}">${escapeHtmlAttr(a.name)} (${a.photo_count})</option>`);
  }
  albumFilter.innerHTML = opts.join('');
  if (albumView === 'unsorted') albumView = 'all'; // 'unsorted' is no longer a filter option
  if (![...albumFilter.options].some((o) => o.value === albumView)) albumView = 'all';
  albumFilter.value = albumView;
  populateUploadTarget();
}

// the "new uploads go to" selector: Unsorted + each album
function populateUploadTarget() {
  const prev = uploadTarget.value || 'unsorted';
  const opts = ['<option value="unsorted">Unsorted</option>'];
  for (const a of albumsList) opts.push(`<option value="${a.id}">${escapeHtmlAttr(a.name)}</option>`);
  uploadTarget.innerHTML = opts.join('');
  uploadTarget.value = [...uploadTarget.options].some((o) => o.value === prev) ? prev : 'unsorted';
}

function escapeHtmlAttr(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}

// album id that new uploads go into (null = unsorted), read from the upload-target selector
function uploadAlbumId() {
  if (!albumsEnabled) return null;
  const v = uploadTarget.value;
  return (v && v !== 'unsorted') ? v : null;
}

albumFilter.addEventListener('change', () => {
  albumView = albumFilter.value;
  // viewing a specific album → default new uploads into it (still overridable)
  if (albumView !== 'all') uploadTarget.value = albumView;
  renderGallery();
});

newAlbumBtn.addEventListener('click', async () => {
  const name = prompt('Name this album (e.g. a person, a day, an event):');
  if (!name || !name.trim()) return;
  const resp = await fetch(`/rooms/${code}/albums`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: name.trim() }),
  });
  if (!resp.ok) { statusEl.textContent = 'could not create album'; return; }
  const album = await resp.json();
  await loadAlbums();
  albumView = album.id;            // jump to the new album
  albumFilter.value = album.id;
  uploadTarget.value = album.id;   // and point new uploads into it
  renderGallery();
});

let currentPhotos = [];
const pendingUploads = []; // { file, status: 'uploading'|'failed', error? }

// "Save to Photos" only makes sense on a real phone/tablet with a camera roll.
// Desktop Chrome/Edge also support the share API, so we must gate on the device.
function isMobileDevice() {
  const ua = navigator.userAgent || '';
  const iOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(ua);
  return iOS || android;
}

function canSharePhotos() {
  if (!isMobileDevice()) return false;
  if (!navigator.canShare || !navigator.share) return false;
  try {
    const probe = new File([new Blob(['x'])], 'probe.jpg', { type: 'image/jpeg' });
    return navigator.canShare({ files: [probe] });
  } catch { return false; }
}
const SHARE_OK = canSharePhotos();

async function fetchAsFile(p, asJpeg = false) {
  const u = `/rooms/${code}/photos/${p.id}` + (asJpeg ? '?as=jpeg' : '');
  const resp = await fetch(u);
  const blob = await resp.blob();
  const name = asJpeg ? p.original_name.replace(/\.(heic|heif)$/i, '') + '.jpg' : p.original_name;
  const type = asJpeg ? 'image/jpeg' : (p.mime_type || blob.type);
  return new File([blob], name, { type });
}

async function saveToPhotos(p, btn, asJpeg = false) {
  const label = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'preparing…'; }
  try {
    const file = await fetchAsFile(p, asJpeg);
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: file.name });
    } else {
      const a = document.createElement('a');
      a.href = `/rooms/${code}/photos/${p.id}` + (asJpeg ? '?as=jpeg' : '?download=1');
      a.download = file.name;
      document.body.appendChild(a); a.click(); a.remove();
    }
  } catch (e) {
    if (e.name !== 'AbortError') statusEl.textContent = 'could not open the share sheet';
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = label; }
  }
}

async function saveAllToPhotos(btn) {
  const photos = currentPhotos;
  if (photos.length === 0) return;
  const label = btn ? btn.textContent : '';
  if (btn) btn.disabled = true;
  try {
    if (btn) btn.textContent = `preparing ${photos.length}…`;
    const files = [];
    for (const p of photos) files.push(await fetchAsFile(p));
    if (navigator.canShare && navigator.canShare({ files })) {
      await navigator.share({ files });
    } else {
      statusEl.textContent = 'this device can’t bulk-save to Photos — use the zip download instead';
    }
  } catch (e) {
    if (e.name !== 'AbortError') statusEl.textContent = 'could not share all media';
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = label; }
  }
}

function makePhotoCard(p) {
  const card = document.createElement('div');
  card.className = 'photo';
  const url = `/rooms/${code}/photos/${p.id}`;

  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener';

  if (canThumb(p.mime_type)) {
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.src = `${url}/thumb`;
    img.alt = p.original_name;
    img.onerror = () => {
      link.removeChild(img);
      link.className = 'placeholder';
      link.textContent = placeholderIcon(p.mime_type);
    };
    link.appendChild(img);
  } else {
    link.className = 'placeholder';
    link.textContent = placeholderIcon(p.mime_type);
  }
  card.appendChild(link);

  if (p.mine) {
    const del = document.createElement('button');
    del.className = 'photo-delete';
    del.type = 'button';
    del.title = 'delete (only you can — you uploaded this)';
    del.textContent = '×';
    del.addEventListener('click', (e) => {
      e.preventDefault();
      deletePhoto(p);
    });
    card.appendChild(del);
  }

  const meta = document.createElement('div');
  meta.className = 'meta';
  const name = document.createElement('div');
  name.className = 'name';
  name.title = p.original_name;
  name.textContent = p.original_name;
  const sub = document.createElement('div');
  sub.className = 'sub';
  sub.textContent = fmtBytes(p.size_bytes);
  const actions = document.createElement('div');
  actions.className = 'actions';
  const isHeic = p.mime_type === 'image/heic' || p.mime_type === 'image/heif';

  if (SHARE_OK) {
    // phone with a share sheet → one button straight to Photos (no clutter)
    const save = document.createElement('button');
    save.type = 'button';
    save.textContent = 'save to photos';
    save.addEventListener('click', (e) => { e.preventDefault(); saveToPhotos(p, save); });
    actions.appendChild(save);
    if (isHeic) {
      const saveJpeg = document.createElement('button');
      saveJpeg.type = 'button';
      saveJpeg.textContent = 'save as JPEG';
      saveJpeg.title = 'Save a JPEG copy (for non-Apple devices)';
      saveJpeg.addEventListener('click', (e) => { e.preventDefault(); saveToPhotos(p, saveJpeg, true); });
      actions.appendChild(saveJpeg);
    }
  } else {
    // desktop / no share sheet → download links
    const dl = document.createElement('a');
    dl.href = `${url}?download=1`;
    dl.textContent = 'download';
    actions.appendChild(dl);
    if (isHeic) {
      const asJpeg = document.createElement('a');
      asJpeg.href = `${url}?as=jpeg`;
      asJpeg.textContent = 'as JPEG';
      asJpeg.title = 'For friends whose phones can’t open HEIC';
      actions.appendChild(asJpeg);
    }
  }
  meta.append(name, sub, actions);

  // "move to album" selector (account-owned rooms only)
  if (albumsEnabled) {
    const move = document.createElement('select');
    move.className = 'album-move';
    move.title = 'move to album';
    const optUnsorted = new Option('Unsorted', 'unsorted', false, !p.album_id);
    move.appendChild(optUnsorted);
    for (const a of albumsList) {
      move.appendChild(new Option(a.name, a.id, false, p.album_id === a.id));
    }
    move.addEventListener('change', async () => {
      const target = move.value === 'unsorted' ? null : move.value;
      const resp = await fetch(`/rooms/${code}/photos/${p.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-Uploader-Id': window.UploaderId || '' },
        body: JSON.stringify({ album_id: target }),
      });
      if (resp.ok) {
        p.album_id = target;
        await loadAlbums();   // refresh counts
        renderGallery();      // photo may leave the current filtered view
      } else {
        statusEl.textContent = 'could not move (only your own media)';
        move.value = p.album_id || 'unsorted';
      }
    });
    meta.appendChild(move);
  }

  card.appendChild(meta);
  return card;
}

function makeSkeletonCard(item) {
  const card = document.createElement('div');
  card.className = `photo skeleton ${item.status === 'failed' ? 'failed' : ''}`;
  const ph = document.createElement('div');
  ph.className = 'skeleton-thumb';
  card.appendChild(ph);

  const meta = document.createElement('div');
  meta.className = 'meta';
  const name = document.createElement('div');
  name.className = 'name';
  name.title = item.file.name;
  name.textContent = item.file.name;
  const sub = document.createElement('div');
  sub.className = 'sub';
  if (item.status === 'failed') {
    sub.textContent = item.error || 'failed';
    sub.classList.add('err');
  } else {
    sub.textContent = `${fmtBytes(item.file.size)} · uploading…`;
  }
  meta.append(name, sub);
  card.appendChild(meta);
  return card;
}

function makeGrid(cards) {
  const grid = document.createElement('div');
  grid.className = 'album-grid';
  for (const c of cards) grid.appendChild(c);
  return grid;
}

function makeSection(title, count, photos, albumId) {
  const sec = document.createElement('div');
  sec.className = 'album-section';
  const head = document.createElement('h3');
  head.className = 'album-section-head';
  head.textContent = `${title} · ${count}`;
  if (albumId) { // clickable header → filter into that album (folder-style)
    head.classList.add('clickable');
    head.addEventListener('click', () => {
      albumView = albumId;
      albumFilter.value = albumId;
      uploadTarget.value = albumId;
      renderGallery();
    });
  }
  sec.appendChild(head);
  sec.appendChild(makeGrid(photos.map(makePhotoCard)));
  return sec;
}

function emptyMessage(text) {
  const p = document.createElement('p');
  p.className = 'empty';
  p.textContent = text;
  return p;
}

// A clickable album "tile" (cover thumbnail + name + count) for the All-media view.
function makeAlbumTile(album, photos) {
  const tile = document.createElement('button');
  tile.type = 'button';
  tile.className = 'album-tile';

  const cover = document.createElement('div');
  cover.className = 'album-tile-cover';
  const coverPhoto = photos.find((p) => canThumb(p.mime_type)) || photos[0];
  if (coverPhoto && canThumb(coverPhoto.mime_type)) {
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.src = `/rooms/${code}/photos/${coverPhoto.id}/thumb`;
    img.onerror = () => { img.remove(); cover.textContent = '📁'; };
    cover.appendChild(img);
  } else {
    cover.textContent = coverPhoto ? placeholderIcon(coverPhoto.mime_type) : '📁';
  }

  const name = document.createElement('div');
  name.className = 'album-tile-name';
  name.textContent = album.name;
  const count = document.createElement('div');
  count.className = 'album-tile-count';
  count.textContent = `${photos.length} item${photos.length === 1 ? '' : 's'}`;

  tile.append(cover, name, count);
  tile.addEventListener('click', () => {
    albumView = album.id;
    albumFilter.value = album.id;
    uploadTarget.value = album.id;
    renderGallery();
  });
  return tile;
}

// Header shown when you've drilled into a single album.
function makeAlbumViewHeader(name) {
  const head = document.createElement('div');
  head.className = 'album-view-head';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'album-back';
  back.textContent = '← All media';
  back.addEventListener('click', () => {
    albumView = 'all';
    albumFilter.value = 'all';
    renderGallery();
  });
  const title = document.createElement('span');
  title.className = 'album-view-title';
  title.textContent = name;
  head.append(back, title);
  return head;
}

function renderGallery() {
  gallery.innerHTML = '';
  const showPending = !albumsEnabled || albumView === 'all' || albumView === uploadAlbumId();
  const pendingShown = showPending ? pendingUploads : [];
  if (pendingShown.length) {
    gallery.appendChild(makeGrid(pendingShown.map(makeSkeletonCard)));
  }

  // Quick-share room: simple flat gallery, no albums.
  if (!albumsEnabled) {
    if (currentPhotos.length) gallery.appendChild(makeGrid(currentPhotos.map(makePhotoCard)));
    else if (!pendingShown.length) gallery.appendChild(emptyMessage('no media yet — drop some in!'));
    return;
  }

  // Drilled into one album → header + that album's photos.
  if (albumView !== 'all') {
    const album = albumsList.find((a) => a.id === albumView);
    gallery.appendChild(makeAlbumViewHeader(album ? album.name : 'Album'));
    const photos = currentPhotos.filter((p) => p.album_id === albumView);
    if (photos.length) gallery.appendChild(makeGrid(photos.map(makePhotoCard)));
    else if (!pendingShown.length) gallery.appendChild(emptyMessage('nothing in this album yet'));
    return;
  }

  // "All media": album tiles (every album, even empty) + an Unsorted block.
  const byAlbum = new Map();
  const unsorted = [];
  for (const p of currentPhotos) {
    if (p.album_id) {
      if (!byAlbum.has(p.album_id)) byAlbum.set(p.album_id, []);
      byAlbum.get(p.album_id).push(p);
    } else {
      unsorted.push(p);
    }
  }
  if (albumsList.length) {
    const tiles = document.createElement('div');
    tiles.className = 'album-tiles';
    for (const a of albumsList) tiles.appendChild(makeAlbumTile(a, byAlbum.get(a.id) || []));
    gallery.appendChild(tiles);
  }
  if (unsorted.length) {
    gallery.appendChild(makeSection('Unsorted', unsorted.length, unsorted, null));
  }
  if (!albumsList.length && !unsorted.length && !pendingShown.length) {
    gallery.appendChild(emptyMessage('no media yet — drop some in!'));
  }
}

async function loadPhotos() {
  const resp = await fetch(`/rooms/${code}/photos`, {
    headers: { 'X-Uploader-Id': window.UploaderId || '' },
  });
  currentPhotos = await resp.json();
  renderGallery();
}

async function deletePhoto(photo) {
  if (!confirm(`Delete "${photo.original_name}"? This can't be undone.`)) return;
  const resp = await fetch(`/rooms/${code}/photos/${photo.id}`, {
    method: 'DELETE',
    headers: { 'X-Uploader-Id': window.UploaderId || '' },
  });
  if (resp.status === 204) {
    currentPhotos = currentPhotos.filter((p) => p.id !== photo.id);
    renderGallery();
    await loadRoom(); // refresh usage bar
  } else {
    let msg = 'could not delete';
    try { msg = (await resp.json()).error || msg; } catch {}
    statusEl.textContent = msg;
  }
}

async function patchRoom(patch) {
  const resp = await fetch(`/rooms/${code}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!resp.ok) throw new Error('update failed');
  currentRoom = await resp.json();
  return currentRoom;
}

async function saveLabel() {
  const newLabel = (roomLabel.textContent || '').trim();
  const wasLabel = currentRoom?.label || '';
  if (newLabel === wasLabel) return;
  try {
    const updated = await patchRoom({ label: newLabel });
    document.title = `media-dump — ${updated.label ?? updated.code}`;
    if (window.MyRooms) window.MyRooms.touch(updated.code, updated.label);
  } catch {
    roomLabel.textContent = wasLabel || 'untitled room';
  }
}

roomLabel.addEventListener('blur', saveLabel);
roomLabel.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    roomLabel.blur();
  }
  if (e.key === 'Escape') {
    roomLabel.textContent = currentRoom?.label || 'untitled room';
    roomLabel.blur();
  }
});

pinToggle.addEventListener('click', async () => {
  if (!currentRoom) return;
  try {
    const updated = await patchRoom({ pinned: !currentRoom.pinned });
    renderExpiry(updated);
  } catch (err) {
    statusEl.textContent = 'could not update pin state';
  }
});

copyLink.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    copyLink.textContent = 'copied!';
    setTimeout(() => (copyLink.textContent = 'copy link'), 1500);
  } catch {
    statusEl.textContent = location.href;
  }
});

pickBtn.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => upload(fileInput.files));

['dragenter', 'dragover'].forEach((evt) =>
  dropZone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropZone.classList.add('drag');
  })
);
['dragleave', 'drop'].forEach((evt) =>
  dropZone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropZone.classList.remove('drag');
  })
);
dropZone.addEventListener('drop', (e) => upload(e.dataTransfer.files));

const BATCH_MAX_BYTES = 80 * 1024 * 1024; // stay under Cloudflare's 100MB request cap
const CHUNKED_THRESHOLD = BATCH_MAX_BYTES; // single file bigger than this → chunked path
const CHUNK_SIZE = 50 * 1024 * 1024; // 50MB per chunk

function chunkFiles(files) {
  const batches = [];
  let current = [];
  let currentSize = 0;
  for (const f of files) {
    if (current.length > 0 && currentSize + f.size > BATCH_MAX_BYTES) {
      batches.push(current);
      current = [];
      currentSize = 0;
    }
    current.push(f);
    currentSize += f.size;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

function putChunk(uploadId, n, blob, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable) onProgress(e.loaded);
    });
    xhr.addEventListener('load', () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText); } catch {}
      resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, body });
    });
    xhr.addEventListener('error', () => reject(new Error('network error')));
    xhr.open('PUT', `/rooms/${code}/uploads/${uploadId}/chunks/${n}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.send(blob);
  });
}

async function uploadOneChunked(file, onBytesProgress) {
  // 1. init
  const initResp = await fetch(`/rooms/${code}/uploads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: file.name,
      size: file.size,
      mime_type: file.type || undefined,
      chunk_size: CHUNK_SIZE,
      uploader_id: window.UploaderId || undefined,
      album_id: uploadAlbumId() || undefined,
    }),
  });
  if (!initResp.ok) {
    let err = {};
    try { err = await initResp.json(); } catch {}
    return { ok: false, status: initResp.status, err };
  }
  const init = await initResp.json();
  const { upload_id, chunk_size, total_chunks } = init;

  // 2. send each chunk (retry on transient failure)
  for (let n = 0; n < total_chunks; n++) {
    const start = n * chunk_size;
    const end = Math.min(file.size, start + chunk_size);
    const blob = file.slice(start, end);
    let attempt = 0;
    const MAX_ATTEMPTS = 3;
    while (true) {
      try {
        const res = await putChunk(upload_id, n, blob, (loaded) => {
          onBytesProgress(start + loaded);
        });
        if (res.ok) break;
        if (attempt < MAX_ATTEMPTS && res.status >= 500) {
          attempt++;
          await new Promise((r) => setTimeout(r, 400 * attempt));
          continue;
        }
        return { ok: false, status: res.status, err: res.body };
      } catch (e) {
        if (attempt < MAX_ATTEMPTS) {
          attempt++;
          await new Promise((r) => setTimeout(r, 400 * attempt));
          continue;
        }
        return { ok: false, status: 0, err: { error: e.message || 'network error' } };
      }
    }
    onBytesProgress(end); // ensure progress sticks at chunk boundary
  }

  // 3. finish
  const finishResp = await fetch(`/rooms/${code}/uploads/${upload_id}/finish`, { method: 'POST' });
  if (!finishResp.ok) {
    let err = {};
    try { err = await finishResp.json(); } catch {}
    return { ok: false, status: finishResp.status, err };
  }
  return { ok: true };
}

function uploadBatch(files, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const fd = new FormData();
    fd.append('uploader_id', window.UploaderId || '');
    if (uploadAlbumId()) fd.append('album_id', uploadAlbumId());
    for (const f of files) fd.append('photos', f);

    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable) onProgress(e.loaded);
    });
    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve({ ok: true });
      } else {
        let err = { error: 'upload failed' };
        try { err = JSON.parse(xhr.responseText); } catch {}
        resolve({ ok: false, status: xhr.status, err });
      }
    });
    xhr.addEventListener('error', () => reject(new Error('network error')));
    xhr.addEventListener('abort', () => reject(new Error('upload aborted')));
    xhr.open('POST', `/rooms/${code}/photos`);
    xhr.send(fd);
  });
}

function errorMessageFor(result) {
  if (!result.err) return `http ${result.status}`;
  return result.err.error || result.err.code || `http ${result.status}`;
}

async function upload(fileList) {
  const files = Array.from(fileList);
  if (files.length === 0) return;

  // clear out failed skeletons from a previous attempt
  for (let i = pendingUploads.length - 1; i >= 0; i--) {
    if (pendingUploads[i].status === 'failed') pendingUploads.splice(i, 1);
  }

  // add a skeleton per file
  const items = files.map((f) => ({ file: f, status: 'uploading' }));
  pendingUploads.push(...items);
  renderGallery();

  // split into small (multipart-batched) and large (chunked) paths
  const smallFiles = files.filter((f) => f.size <= CHUNKED_THRESHOLD);
  const bigFiles = files.filter((f) => f.size > CHUNKED_THRESHOLD);

  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  const bytesDoneByFile = new Map(); // file -> bytes uploaded so far
  files.forEach((f) => bytesDoneByFile.set(f, 0));

  let filesDone = 0;
  let lastError = null;

  const refreshStatus = () => {
    const total = [...bytesDoneByFile.values()].reduce((a, b) => a + b, 0);
    const pct = Math.min(100, Math.round((total / totalBytes) * 100));
    statusEl.textContent =
      `uploading ${filesDone}/${files.length} · ${fmtBytes(total)} / ${fmtBytes(totalBytes)} (${pct}%)`;
  };

  const markBatchFailed = (batchItems, err) => {
    for (const it of batchItems) {
      it.status = 'failed';
      it.error = err;
    }
    renderGallery();
  };

  // ---- small files: existing batched multipart path ----
  const batches = chunkFiles(smallFiles);
  for (const batch of batches) {
    const batchItems = batch.map((f) => items.find((it) => it.file === f));
    refreshStatus();
    let result;
    try {
      result = await uploadBatch(batch, (loaded) => {
        // distribute loaded bytes evenly across the batch's files (rough but fine for status)
        const perFile = loaded / batch.length;
        for (const f of batch) bytesDoneByFile.set(f, Math.min(f.size, perFile));
        refreshStatus();
      });
    } catch (err) {
      result = { ok: false, status: 0, err: { error: err.message || 'network error' } };
    }

    if (result.ok) {
      filesDone += batch.length;
      for (const f of batch) bytesDoneByFile.set(f, f.size);
      for (const it of batchItems) {
        const idx = pendingUploads.indexOf(it);
        if (idx >= 0) pendingUploads.splice(idx, 1);
      }
    } else {
      lastError = errorMessageFor(result);
      markBatchFailed(batchItems, lastError);
      if (result.status === 413) break;
    }
    await loadRoom();
    await loadPhotos();
    refreshStatus();
  }

  // ---- big files: chunked path, one at a time ----
  if (!lastError) {
    for (const file of bigFiles) {
      const item = items.find((it) => it.file === file);
      refreshStatus();
      const result = await uploadOneChunked(file, (bytes) => {
        bytesDoneByFile.set(file, bytes);
        refreshStatus();
      });
      if (result.ok) {
        filesDone += 1;
        bytesDoneByFile.set(file, file.size);
        const idx = pendingUploads.indexOf(item);
        if (idx >= 0) pendingUploads.splice(idx, 1);
      } else {
        lastError = errorMessageFor(result);
        item.status = 'failed';
        item.error = lastError;
        renderGallery();
        if (result.status === 413) break;
      }
      await loadRoom();
      await loadPhotos();
      refreshStatus();
    }
  }

  if (lastError) {
    const failedCount = pendingUploads.filter((it) => it.status === 'failed').length;
    statusEl.textContent = `couldn't upload ${failedCount} file(s): ${lastError}`;
  } else {
    statusEl.textContent = `uploaded ${filesDone} file(s)`;
    setTimeout(() => {
      if (statusEl.textContent.startsWith('uploaded')) statusEl.textContent = '';
    }, 2500);
  }
  fileInput.value = '';
}

// load the room (and its albums) FIRST, then the photos — so the very first
// gallery render already knows the albums and can group/tile correctly.
(async () => {
  await loadRoom();
  await loadPhotos();
})();
