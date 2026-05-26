const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const sharp = require('sharp');
const db = require('./db');

const UPLOAD_ROOT = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOAD_ROOT, { recursive: true });

const CACHE_ROOT = path.join(__dirname, 'cache', 'jpeg');
fs.mkdirSync(CACHE_ROOT, { recursive: true });

const THUMB_ROOT = path.join(__dirname, 'cache', 'thumb');
fs.mkdirSync(THUMB_ROOT, { recursive: true });

const THUMBABLE_MIMES = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  'image/avif', 'image/heic', 'image/heif', 'image/tiff',
]);

const ROOM_BYTE_LIMIT = 5 * 1024 * 1024 * 1024; // 5 GB per room

const EXT_TO_MIME = {
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.jpg':  'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png':  'image/png',
  '.gif':  'image/gif',
  '.webp': 'image/webp',
  '.tif':  'image/tiff',
  '.tiff': 'image/tiff',
  '.bmp':  'image/bmp',
  '.avif': 'image/avif',
  '.dng':  'image/x-adobe-dng',
  '.raw':  'image/x-dcraw',
  '.cr2':  'image/x-canon-cr2',
  '.nef':  'image/x-nikon-nef',
  '.arw':  'image/x-sony-arw',
  '.mp4':  'video/mp4',
  '.mov':  'video/quicktime',
  '.m4v':  'video/x-m4v',
  '.avi':  'video/x-msvideo',
  '.mkv':  'video/x-matroska',
  '.webm': 'video/webm',
};

function resolveMime(originalName, browserMime) {
  if (browserMime && browserMime !== 'application/octet-stream') return browserMime;
  const ext = path.extname(originalName).toLowerCase();
  return EXT_TO_MIME[ext] ?? browserMime ?? 'application/octet-stream';
}

function roomDir(code) {
  const dir = path.join(UPLOAD_ROOT, code);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function newPhotoId() {
  return crypto.randomBytes(12).toString('hex');
}

function recordPhoto({ id, roomCode, originalName, storedPath, sizeBytes, mimeType, uploaderId, albumId }) {
  const photoId = id ?? newPhotoId();
  db.prepare(`
    INSERT INTO photos (id, room_code, original_name, stored_path, size_bytes, mime_type, uploaded_at, uploader_id, album_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(photoId, roomCode, originalName, storedPath, sizeBytes, mimeType, Date.now(), uploaderId ?? null, albumId ?? null);
  return getPhoto(photoId);
}

// Move a photo into an album (or out of any album when albumId is null).
function setPhotoAlbum(photoId, albumId) {
  db.prepare('UPDATE photos SET album_id = ? WHERE id = ?').run(albumId ?? null, photoId);
  return getPhoto(photoId);
}

function deletePhoto(photo) {
  try { fs.rmSync(path.join(__dirname, photo.stored_path), { force: true }); } catch {}
  try { fs.rmSync(path.join(CACHE_ROOT, `${photo.id}.jpg`), { force: true }); } catch {}
  try { fs.rmSync(path.join(THUMB_ROOT, `${photo.id}.jpg`), { force: true }); } catch {}
  db.prepare('DELETE FROM photos WHERE id = ?').run(photo.id);
}

function getPhoto(id) {
  return db.prepare('SELECT * FROM photos WHERE id = ?').get(id);
}

function listPhotos(roomCode) {
  return db.prepare(
    'SELECT * FROM photos WHERE room_code = ? ORDER BY uploaded_at ASC'
  ).all(roomCode);
}

function roomUsage(roomCode) {
  const row = db.prepare(`
    SELECT COALESCE(SUM(size_bytes), 0) AS bytes, COUNT(*) AS files
    FROM photos WHERE room_code = ?
  `).get(roomCode);
  return { bytes: row.bytes, files: row.files, limit_bytes: ROOM_BYTE_LIMIT };
}

function isHeic(mime) {
  return mime === 'image/heic' || mime === 'image/heif';
}

const inFlightJpeg = new Map();
const inFlightThumb = new Map();

async function ensureJpegCopy(photo) {
  if (!isHeic(photo.mime_type)) {
    throw new Error('jpeg conversion only available for HEIC/HEIF photos');
  }
  const cachePath = path.join(CACHE_ROOT, `${photo.id}.jpg`);
  if (fs.existsSync(cachePath)) return cachePath;

  if (inFlightJpeg.has(photo.id)) return inFlightJpeg.get(photo.id);

  const srcPath = path.join(__dirname, photo.stored_path);
  const work = sharp(srcPath, { failOn: 'none' })
    .rotate()
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(cachePath)
    .then(() => cachePath)
    .finally(() => inFlightJpeg.delete(photo.id));

  inFlightJpeg.set(photo.id, work);
  return work;
}

function canMakeThumb(mime) {
  return THUMBABLE_MIMES.has(mime);
}

async function ensureThumb(photo) {
  if (!canMakeThumb(photo.mime_type)) {
    throw new Error('thumbnail not supported for this file type');
  }
  const thumbPath = path.join(THUMB_ROOT, `${photo.id}.jpg`);
  if (fs.existsSync(thumbPath)) return thumbPath;
  if (inFlightThumb.has(photo.id)) return inFlightThumb.get(photo.id);

  const srcPath = path.join(__dirname, photo.stored_path);
  const work = sharp(srcPath, { failOn: 'none' })
    .rotate()
    .resize(400, 400, { fit: 'cover' })
    .jpeg({ quality: 80, mozjpeg: true })
    .toFile(thumbPath)
    .then(() => thumbPath)
    .finally(() => inFlightThumb.delete(photo.id));

  inFlightThumb.set(photo.id, work);
  return work;
}

module.exports = {
  UPLOAD_ROOT, CACHE_ROOT, THUMB_ROOT, ROOM_BYTE_LIMIT,
  roomDir, newPhotoId, recordPhoto, getPhoto, listPhotos, roomUsage,
  resolveMime, isHeic, ensureJpegCopy, canMakeThumb, ensureThumb, deletePhoto, setPhotoAlbum,
};
