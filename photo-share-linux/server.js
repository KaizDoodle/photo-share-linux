require('dotenv').config();
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const session = require('express-session');
const SqliteStore = require('better-sqlite3-session-store')(session);
const db = require('./db');
const auth = require('./auth');
const billing = require('./billing');
const { createRoom, getRoom, updateRoom, listRoomsByOwner } = require('./rooms');
const archiver = require('archiver');
const {
  roomDir, newPhotoId, recordPhoto, listPhotos, getPhoto,
  resolveMime, isHeic, ensureJpegCopy,
  canMakeThumb, ensureThumb, deletePhoto, setPhotoAlbum,
} = require('./photos');
const albums = require('./albums');
const { startExpirer, expireRoom } = require('./expirer');
const chunked = require('./chunked-uploads');
const quota = require('./quota');

const app = express();
const PORT = 3000;

// Stripe webhook needs the RAW body for signature verification, so it must be
// registered BEFORE express.json() consumes the body.
app.post('/billing/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  if (!billing.isConfigured()) return res.status(503).end();
  let event;
  try {
    event = billing.constructEvent(req.body, req.headers['stripe-signature']);
  } catch (e) {
    return res.status(400).send(`webhook signature verification failed: ${e.message}`);
  }
  try {
    billing.handleEvent(event);
  } catch (e) {
    console.error('webhook handler error:', e.message);
  }
  res.json({ received: true });
});

app.use(express.json());

// --- sessions ---
function loadSessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const file = path.join(__dirname, '.session-secret');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const secret = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

app.set('trust proxy', 1); // Cloudflare tunnel terminates TLS; trust X-Forwarded-Proto
app.use(session({
  store: new SqliteStore({ client: db, expired: { clear: true, intervalMs: 15 * 60 * 1000 } }),
  secret: loadSessionSecret(),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: 'auto', // sets Secure flag when behind https (via trust proxy)
    maxAge: 30 * 24 * 60 * 60 * 1000,
  },
}));

// attach the current user (if any) to every request
app.use((req, res, next) => {
  req.user = req.session.userId ? auth.getUserById(req.session.userId) : null;
  next();
});

// --- auth endpoints ---
app.post('/auth/signup', async (req, res, next) => {
  try {
    const user = await auth.createUser(req.body?.email, req.body?.password);
    req.session.userId = user.id;
    res.status(201).json(auth.publicUser(user));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message, code: e.code });
    next(e);
  }
});

app.post('/auth/login', async (req, res, next) => {
  try {
    const user = await auth.verifyCredentials(req.body?.email, req.body?.password);
    if (!user) return res.status(401).json({ error: 'invalid email or password', code: 'BAD_CREDENTIALS' });
    req.session.userId = user.id;
    res.json(auth.publicUser(user));
  } catch (e) {
    next(e);
  }
});

app.post('/auth/logout', (req, res) => {
  req.session.destroy(() => res.status(204).end());
});

app.get('/auth/me', (req, res) => {
  res.json(auth.publicUser(req.user));
});

// --- billing ---
app.get('/billing/config', (req, res) => {
  res.json({ enabled: billing.isConfigured() });
});

// --- account: total storage usage (for the progress ticker) ---
app.get('/account/usage', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'log in first', code: 'NO_AUTH' });
  res.json(quota.accountUsage(req.user));
});

// --- account: rooms owned by the logged-in user (cross-device) ---
app.get('/account/rooms', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'log in first', code: 'NO_AUTH' });
  const rooms = listRoomsByOwner(req.user.id).map((r) => ({
    code: r.code,
    label: r.label,
    created_at: r.created_at,
    expires_at: r.expires_at,
    pinned: r.pinned,
    usage: quota.usageForUI(r),
  }));
  res.json(rooms);
});

app.post('/billing/checkout', async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'log in first', code: 'NO_AUTH' });
  if (req.user.plan === 'pro') return res.status(400).json({ error: 'already on Pro', code: 'ALREADY_PRO' });
  if (!billing.isConfigured()) {
    return res.status(503).json({ error: 'payments are not set up yet', code: 'BILLING_OFF' });
  }
  try {
    const url = await billing.createCheckoutSession(req.user);
    res.json({ url });
  } catch (e) {
    next(e);
  }
});

// Root/www host serves the marketing landing page; the app lives on share.*
const LANDING_HOSTS = new Set(['media-dump.com', 'www.media-dump.com']);
app.get('/', (req, res, next) => {
  if (LANDING_HOSTS.has((req.hostname || '').toLowerCase())) {
    return res.sendFile(path.join(__dirname, 'public', 'landing.html'));
  }
  next();
});

app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res, filePath) {
    // Always revalidate the front-end files so edits are never served stale.
    if (/\.(html|js|css)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  },
}));

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const room = getRoom(req.params.code.toUpperCase());
    if (!room) return cb(new Error('room not found'));
    req._room = room;
    cb(null, roomDir(room.code));
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${newPhotoId()}${ext}`);
  },
});

const PER_FILE_LIMIT_MB = 100;
const upload = multer({
  storage,
  limits: { fileSize: PER_FILE_LIMIT_MB * 1024 * 1024 },
});

app.get('/', (req, res) => {
  res.send('hi from photo-share');
});

app.post('/rooms', (req, res) => {
  const room = createRoom({ label: req.body?.label, ownerId: req.user?.id ?? null });
  res.status(201).json(room);
});

app.get('/rooms/:code', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found' });
  res.json({ ...room, usage: quota.usageForUI(room) });
});

app.delete('/rooms/:code', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found' });
  if (!room.owner_id) {
    return res.status(403).json({ error: 'anonymous rooms can’t be deleted (they expire on their own)', code: 'NOT_OWNED' });
  }
  if (!req.user || req.user.id !== room.owner_id) {
    return res.status(403).json({ error: 'only the room owner can delete this room', code: 'NOT_OWNER' });
  }
  expireRoom(room); // purges files, thumbs, cache, and the DB rows
  res.status(204).end();
});

app.patch('/rooms/:code', (req, res) => {
  const code = req.params.code.toUpperCase();
  const room = getRoom(code);
  if (!room) return res.status(404).json({ error: 'room not found' });

  const patch = {};
  if (typeof req.body?.label === 'string') {
    const trimmed = req.body.label.trim().slice(0, 60);
    patch.label = trimmed;
  }
  if (typeof req.body?.pinned === 'boolean') {
    patch.pinned = req.body.pinned;
  }
  const updated = updateRoom(code, patch);
  res.json({ ...updated, usage: quota.usageForUI(updated) });
});

app.get('/rooms/:code/photos', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found' });
  const requester = req.headers['x-uploader-id'] || null;
  const photos = listPhotos(room.code).map((p) => {
    const { uploader_id, ...rest } = p; // never leak other users' tokens
    return { ...rest, mine: !!requester && uploader_id === requester };
  });
  res.json(photos);
});

// --- albums (account-owned rooms only) ---
app.get('/rooms/:code/albums', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found' });
  res.json(albums.listAlbums(room.code));
});

app.post('/rooms/:code/albums', (req, res, next) => {
  try {
    const room = getRoom(req.params.code.toUpperCase());
    if (!room) return res.status(404).json({ error: 'room not found' });
    if (!room.owner_id) {
      return res.status(403).json({ error: 'albums are only available in account rooms', code: 'NO_ALBUMS' });
    }
    const album = albums.createAlbum(room.code, req.body?.name);
    res.status(201).json(album);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message, code: e.code });
    next(e);
  }
});

app.delete('/rooms/:code/albums/:id', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found' });
  const album = albums.getAlbum(req.params.id);
  if (!album || album.room_code !== room.code) {
    return res.status(404).json({ error: 'album not found' });
  }
  albums.deleteAlbum(album.id); // photos survive, just become unsorted
  res.status(204).end();
});

app.get('/rooms/:code/photos/:id/thumb', async (req, res, next) => {
  try {
    const room = getRoom(req.params.code.toUpperCase());
    if (!room) return res.status(404).json({ error: 'room not found' });
    const photo = getPhoto(req.params.id);
    if (!photo || photo.room_code !== room.code) {
      return res.status(404).json({ error: 'photo not found' });
    }
    if (!canMakeThumb(photo.mime_type)) {
      return res.status(415).json({ error: 'no thumbnail for this file type' });
    }
    let thumbPath;
    try {
      thumbPath = await ensureThumb(photo);
    } catch {
      return res.status(422).json({ error: 'could not generate thumbnail — file may be corrupt', code: 'PROCESS_FAILED' });
    }
    const stat = fs.statSync(thumbPath);
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    fs.createReadStream(thumbPath).pipe(res);
  } catch (err) {
    next(err);
  }
});

app.get('/rooms/:code/photos/:id', async (req, res, next) => {
  try {
    const room = getRoom(req.params.code.toUpperCase());
    if (!room) return res.status(404).json({ error: 'room not found' });
    const photo = getPhoto(req.params.id);
    if (!photo || photo.room_code !== room.code) {
      return res.status(404).json({ error: 'photo not found' });
    }

    if (req.query.as === 'jpeg') {
      if (!isHeic(photo.mime_type)) {
        return res.status(400).json({ error: 'jpeg conversion only for HEIC/HEIF photos' });
      }
      let jpegPath;
      try {
        jpegPath = await ensureJpegCopy(photo);
      } catch {
        return res.status(422).json({ error: 'could not convert to JPEG — file may be corrupt', code: 'PROCESS_FAILED' });
      }
      const stat = fs.statSync(jpegPath);
      const downloadName = photo.original_name.replace(/\.(heic|heif)$/i, '') + '.jpg';
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Content-Length', stat.size);
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName.replace(/"/g, '')}"`);
      return fs.createReadStream(jpegPath).pipe(res);
    }

    const abs = path.join(__dirname, photo.stored_path);
    if (!fs.existsSync(abs)) return res.status(404).json({ error: 'file missing on disk' });

    res.setHeader('Content-Type', photo.mime_type || 'application/octet-stream');
    res.setHeader('Content-Length', photo.size_bytes);
    if (req.query.download === '1') {
      const safe = photo.original_name.replace(/"/g, '');
      res.setHeader('Content-Disposition', `attachment; filename="${safe}"`);
    }
    fs.createReadStream(abs).pipe(res);
  } catch (err) {
    next(err);
  }
});

app.get('/rooms/:code/zip', (req, res, next) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found' });
  const photos = listPhotos(room.code);
  if (photos.length === 0) return res.status(404).json({ error: 'room is empty' });

  const zipName = `${(room.label || room.code).replace(/[^a-zA-Z0-9-_ ]/g, '_')}.zip`;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${zipName}"`);

  const archive = archiver('zip', { store: true }); // store: no recompression, photos are already compressed
  archive.on('error', (err) => next(err));
  archive.pipe(res);

  const usedNames = new Map();
  for (const p of photos) {
    const abs = path.join(__dirname, p.stored_path);
    if (!fs.existsSync(abs)) continue;
    let name = p.original_name;
    const count = usedNames.get(name) ?? 0;
    if (count > 0) {
      const ext = path.extname(name);
      const base = name.slice(0, name.length - ext.length);
      name = `${base} (${count})${ext}`;
    }
    usedNames.set(p.original_name, count + 1);
    archive.file(abs, { name });
  }
  archive.finalize();
});

function checkRoomQuota(req, res, next) {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found' });
  const incoming = Number(req.headers['content-length'] ?? 0);
  const q = quota.checkQuota(room, incoming);
  if (!q.ok) {
    return res.status(413).json({
      error: q.reason === 'account' ? 'account storage full' : 'this room is full',
      code: 'QUOTA_EXCEEDED',
      scope: q.reason,
      plan: q.plan,
      used_bytes: q.used,
      incoming_bytes: incoming,
      limit_bytes: q.limit,
    });
  }
  next();
}

// --- chunked / resumable uploads (for files larger than the per-request limit) ---

app.post('/rooms/:code/uploads', (req, res, next) => {
  try {
    const room = getRoom(req.params.code.toUpperCase());
    if (!room) return res.status(404).json({ error: 'room not found' });
    const body = req.body || {};
    const incoming = Number(body.size) || 0;
    const q = quota.checkQuota(room, incoming);
    if (!q.ok) {
      return res.status(413).json({
        error: q.reason === 'account' ? 'account storage full' : 'this room is full',
        code: 'QUOTA_EXCEEDED',
        scope: q.reason, plan: q.plan,
        used_bytes: q.used, incoming_bytes: incoming, limit_bytes: q.limit,
      });
    }
    const result = chunked.initUpload({
      roomCode: room.code,
      filename: body.filename,
      size: body.size,
      mimeType: body.mime_type,
      chunkSize: body.chunk_size,
      uploaderId: body.uploader_id || req.headers['x-uploader-id'] || null,
      albumId: body.album_id || null,
    });
    res.status(201).json(result);
  } catch (e) {
    if (e.status) {
      const { status, code, message, ...rest } = e;
      return res.status(status).json({ error: message, code, ...rest });
    }
    next(e);
  }
});

app.get('/rooms/:code/uploads/:upload_id', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found' });
  const upload = chunked.getUpload(req.params.upload_id);
  if (!upload || upload.room_code !== room.code) {
    return res.status(404).json({ error: 'upload not found' });
  }
  res.json({
    upload_id: upload.id,
    original_name: upload.original_name,
    size_bytes: upload.size_bytes,
    chunk_size: upload.chunk_size,
    total_chunks: upload.total_chunks,
    chunks_received: chunked.listReceivedChunks(upload.id),
    created_at: upload.created_at,
  });
});

app.put(
  '/rooms/:code/uploads/:upload_id/chunks/:n',
  express.raw({ type: '*/*', limit: chunked.MAX_CHUNK_SIZE + 1024 }),
  (req, res, next) => {
    try {
      const room = getRoom(req.params.code.toUpperCase());
      if (!room) return res.status(404).json({ error: 'room not found' });
      const upload = chunked.getUpload(req.params.upload_id);
      if (!upload || upload.room_code !== room.code) {
        return res.status(404).json({ error: 'upload not found' });
      }
      const n = parseInt(req.params.n, 10);
      const result = chunked.writeChunk(upload.id, n, req.body);
      res.json(result);
    } catch (e) {
      if (e.status) {
        const { status, code, message, ...rest } = e;
        return res.status(status).json({ error: message, code, ...rest });
      }
      next(e);
    }
  }
);

app.post('/rooms/:code/uploads/:upload_id/finish', async (req, res, next) => {
  try {
    const room = getRoom(req.params.code.toUpperCase());
    if (!room) return res.status(404).json({ error: 'room not found' });
    const upload = chunked.getUpload(req.params.upload_id);
    if (!upload || upload.room_code !== room.code) {
      return res.status(404).json({ error: 'upload not found' });
    }
    const photo = await chunked.finishUpload(upload.id);
    res.status(201).json(photo);
  } catch (e) {
    if (e.status) {
      const { status, code, message, ...rest } = e;
      return res.status(status).json({ error: message, code, ...rest });
    }
    next(e);
  }
});

app.delete('/rooms/:code/uploads/:upload_id', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found' });
  const upload = chunked.getUpload(req.params.upload_id);
  if (!upload || upload.room_code !== room.code) {
    return res.status(404).json({ error: 'upload not found' });
  }
  chunked.cancelUpload(upload.id);
  res.status(204).end();
});

app.post('/rooms/:code/photos', checkRoomQuota, upload.array('photos', 50), (req, res) => {
  const room = req._room;
  const uploaderId = req.body?.uploader_id || req.headers['x-uploader-id'] || null;
  const albumId = req.body?.album_id || null;
  const saved = req.files.map((f) =>
    recordPhoto({
      roomCode: room.code,
      originalName: f.originalname,
      storedPath: path.relative(__dirname, f.path),
      sizeBytes: f.size,
      mimeType: resolveMime(f.originalname, f.mimetype),
      uploaderId,
      albumId,
    })
  );
  res.status(201).json(saved);
});

// move a photo into an album (or out, with album_id null) — uploader or room owner
app.patch('/rooms/:code/photos/:id', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found' });
  const photo = getPhoto(req.params.id);
  if (!photo || photo.room_code !== room.code) {
    return res.status(404).json({ error: 'photo not found' });
  }
  const requester = req.headers['x-uploader-id'] || null;
  const isUploader = photo.uploader_id && requester && photo.uploader_id === requester;
  const isOwner = room.owner_id && req.user && req.user.id === room.owner_id;
  if (!isUploader && !isOwner) {
    return res.status(403).json({ error: 'you can only move photos you uploaded', code: 'NOT_OWNER' });
  }
  let albumId = req.body?.album_id ?? null;
  if (albumId) {
    const album = albums.getAlbum(albumId);
    if (!album || album.room_code !== room.code) {
      return res.status(400).json({ error: 'album not found in this room', code: 'BAD_ALBUM' });
    }
  }
  res.json(setPhotoAlbum(photo.id, albumId));
});

app.delete('/rooms/:code/photos/:id', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found' });
  const photo = getPhoto(req.params.id);
  if (!photo || photo.room_code !== room.code) {
    return res.status(404).json({ error: 'photo not found' });
  }
  const requester = req.headers['x-uploader-id'] || null;
  if (!photo.uploader_id || !requester || photo.uploader_id !== requester) {
    return res.status(403).json({ error: 'you can only delete photos you uploaded', code: 'NOT_OWNER' });
  }
  deletePhoto(photo);
  res.status(204).end();
});

app.use((err, req, res, next) => {
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'malformed JSON in request body', code: 'BAD_JSON' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'request body too large', code: 'BODY_TOO_LARGE' });
  }
  if (err?.message === 'room not found') {
    return res.status(404).json({ error: 'room not found' });
  }
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({
      error: `file too large — max ${PER_FILE_LIMIT_MB} MB per file`,
      code: 'FILE_TOO_LARGE',
    });
  }
  if (err?.code === 'LIMIT_FILE_COUNT') {
    return res.status(413).json({ error: 'too many files in one request', code: 'TOO_MANY_FILES' });
  }
  if (err?.code === 'LIMIT_UNEXPECTED_FILE') {
    return res.status(400).json({ error: 'unexpected upload field', code: 'BAD_FIELD' });
  }
  console.error(err);
  res.status(500).json({ error: err.message ?? 'server error', code: 'INTERNAL' });
});

app.listen(PORT, () => {
  console.log(`photo-share running at http://localhost:${PORT}`);
});

startExpirer();
