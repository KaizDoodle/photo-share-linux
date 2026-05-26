const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');
const { recordPhoto, resolveMime, roomDir } = require('./photos');

const PENDING_ROOT = path.join(__dirname, 'cache', 'uploads-in-progress');
fs.mkdirSync(PENDING_ROOT, { recursive: true });

const DEFAULT_CHUNK_SIZE = 50 * 1024 * 1024; // 50 MB — well under any tunnel cap
const MIN_CHUNK_SIZE = 1024;
const MAX_CHUNK_SIZE = 80 * 1024 * 1024;     // 80 MB safety vs Cloudflare's 100 MB
const MAX_FILE_SIZE = 5 * 1024 * 1024 * 1024; // 5 GB hard cap per file

function err(status, code, message, extras = {}) {
  return Object.assign(new Error(message), { status, code, ...extras });
}

function newUploadId() {
  return crypto.randomBytes(12).toString('hex');
}

function uploadDir(uploadId) {
  return path.join(PENDING_ROOT, uploadId);
}

function listReceivedChunks(uploadId) {
  const dir = uploadDir(uploadId);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.chunk'))
    .map((f) => parseInt(f.replace('.chunk', ''), 10))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);
}

function initUpload({ roomCode, filename, size, mimeType, chunkSize, uploaderId, albumId }) {
  if (typeof filename !== 'string' || filename.length === 0 || filename.length > 255) {
    throw err(400, 'BAD_FILENAME', 'invalid filename');
  }
  if (!Number.isFinite(size) || size <= 0) {
    throw err(400, 'BAD_SIZE', 'size must be a positive number');
  }
  if (size > MAX_FILE_SIZE) {
    throw err(413, 'FILE_TOO_LARGE', `file exceeds max size of ${MAX_FILE_SIZE} bytes`);
  }
  const cs = Number.isFinite(chunkSize) ? chunkSize : DEFAULT_CHUNK_SIZE;
  if (cs < MIN_CHUNK_SIZE || cs > MAX_CHUNK_SIZE) {
    throw err(400, 'BAD_CHUNK_SIZE', `chunk_size must be ${MIN_CHUNK_SIZE}..${MAX_CHUNK_SIZE} bytes`);
  }
  // Quota is enforced by the caller (server endpoint) via quota.checkQuota,
  // since it depends on room ownership + the owner's plan.
  const id = newUploadId();
  const totalChunks = Math.ceil(size / cs);
  db.prepare(`
    INSERT INTO pending_uploads
      (id, room_code, original_name, size_bytes, mime_type, chunk_size, total_chunks, created_at, uploader_id, album_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, roomCode, filename, size, mimeType ?? null, cs, totalChunks, Date.now(), uploaderId ?? null, albumId ?? null);
  fs.mkdirSync(uploadDir(id), { recursive: true });
  return { upload_id: id, chunk_size: cs, total_chunks: totalChunks, chunks_received: [] };
}

function getUpload(uploadId) {
  return db.prepare('SELECT * FROM pending_uploads WHERE id = ?').get(uploadId);
}

function expectedChunkSize(upload, chunkIndex) {
  if (chunkIndex < upload.total_chunks - 1) return upload.chunk_size;
  return upload.size_bytes - chunkIndex * upload.chunk_size;
}

function writeChunk(uploadId, chunkIndex, buffer) {
  const upload = getUpload(uploadId);
  if (!upload) throw err(404, 'NOT_FOUND', 'upload not found');
  if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= upload.total_chunks) {
    throw err(400, 'BAD_CHUNK', 'chunk index out of range');
  }
  const expected = expectedChunkSize(upload, chunkIndex);
  if (buffer.length !== expected) {
    throw err(400, 'BAD_CHUNK_SIZE', `chunk ${chunkIndex} has wrong size (expected ${expected}, got ${buffer.length})`);
  }
  const dir = uploadDir(uploadId);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `${chunkIndex}.chunk.tmp`);
  const final = path.join(dir, `${chunkIndex}.chunk`);
  fs.writeFileSync(tmp, buffer);
  fs.renameSync(tmp, final); // atomic on the same fs
  return {
    upload_id: uploadId,
    chunks_received: listReceivedChunks(uploadId),
    total_chunks: upload.total_chunks,
  };
}

function finishUpload(uploadId) {
  const upload = getUpload(uploadId);
  if (!upload) throw err(404, 'NOT_FOUND', 'upload not found');
  const received = listReceivedChunks(uploadId);
  if (received.length !== upload.total_chunks) {
    throw err(400, 'INCOMPLETE', `incomplete: ${received.length}/${upload.total_chunks} chunks received`, {
      chunks_received: received, total_chunks: upload.total_chunks,
    });
  }

  // assemble into the room's uploads directory
  const ext = path.extname(upload.original_name);
  const dstName = `${upload.id}${ext}`;
  const targetDir = roomDir(upload.room_code);
  const targetPath = path.join(targetDir, dstName);
  const ws = fs.createWriteStream(targetPath);
  for (const n of received) {
    const data = fs.readFileSync(path.join(uploadDir(uploadId), `${n}.chunk`));
    ws.write(data);
  }
  ws.end();
  // synchronous wait via fs ops below; ws.end is async but write order is preserved
  return new Promise((resolve, reject) => {
    ws.on('finish', () => {
      try {
        const stat = fs.statSync(targetPath);
        if (stat.size !== upload.size_bytes) {
          fs.unlinkSync(targetPath);
          return reject(err(400, 'SIZE_MISMATCH',
            `assembled size ${stat.size} != declared ${upload.size_bytes}`));
        }
        const photo = recordPhoto({
          id: upload.id, // photo id == upload id == filename basename
          roomCode: upload.room_code,
          originalName: upload.original_name,
          storedPath: path.relative(__dirname, targetPath),
          sizeBytes: upload.size_bytes,
          mimeType: resolveMime(upload.original_name, upload.mime_type),
          uploaderId: upload.uploader_id,
          albumId: upload.album_id,
        });
        fs.rmSync(uploadDir(uploadId), { recursive: true, force: true });
        db.prepare('DELETE FROM pending_uploads WHERE id = ?').run(uploadId);
        resolve(photo);
      } catch (e) {
        reject(e);
      }
    });
    ws.on('error', reject);
  });
}

function cancelUpload(uploadId) {
  fs.rmSync(uploadDir(uploadId), { recursive: true, force: true });
  db.prepare('DELETE FROM pending_uploads WHERE id = ?').run(uploadId);
}

function cleanupStaleUploads(maxAgeMs = 24 * 60 * 60 * 1000) {
  const cutoff = Date.now() - maxAgeMs;
  const stale = db.prepare('SELECT id FROM pending_uploads WHERE created_at < ?').all(cutoff);
  for (const u of stale) cancelUpload(u.id);
  return stale.length;
}

module.exports = {
  initUpload, getUpload, writeChunk, finishUpload, cancelUpload,
  listReceivedChunks, cleanupStaleUploads,
  DEFAULT_CHUNK_SIZE, MIN_CHUNK_SIZE, MAX_CHUNK_SIZE, MAX_FILE_SIZE,
};
