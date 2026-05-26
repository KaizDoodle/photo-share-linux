// Local-only memory of rooms the user has created or joined.
// Stored in localStorage so each browser/device remembers independently.
// No accounts, no server-side sync (yet).

(function () {
  const KEY = 'photo-share:my-rooms';

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  function save(rooms) {
    localStorage.setItem(KEY, JSON.stringify(rooms));
  }

  // A stable, random per-browser id used to claim ownership of uploads.
  // Not a login — just enough to let you delete your own photos.
  const UPLOADER_KEY = 'photo-share:uploader-id';
  function getUploaderId() {
    let id = localStorage.getItem(UPLOADER_KEY);
    if (!id) {
      id = (crypto.randomUUID && crypto.randomUUID()) ||
        ('u-' + Math.random().toString(36).slice(2) + Date.now().toString(36));
      localStorage.setItem(UPLOADER_KEY, id);
    }
    return id;
  }
  window.UploaderId = getUploaderId();

  window.MyRooms = {
    list() {
      return load().sort((a, b) => (b.last_visited || 0) - (a.last_visited || 0));
    },
    touch(code, label) {
      if (!code) return;
      const rooms = load();
      const i = rooms.findIndex((r) => r.code === code);
      const entry = { code, label: label || null, last_visited: Date.now() };
      if (i >= 0) rooms[i] = { ...rooms[i], ...entry };
      else rooms.unshift(entry);
      save(rooms);
    },
    remove(code) {
      save(load().filter((r) => r.code !== code));
    },
  };
})();
