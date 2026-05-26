const createBtn = document.getElementById('create-btn');
const newLabel = document.getElementById('new-label');
const joinBtn = document.getElementById('join-btn');
const joinCode = document.getElementById('join-code');
const recentCard = document.getElementById('recent-card');
const recentList = document.getElementById('recent-list');

function fmtRelative(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

function renderRecent() {
  const rooms = window.MyRooms.list();
  if (rooms.length === 0) {
    recentCard.hidden = true;
    return;
  }
  recentCard.hidden = false;
  recentList.innerHTML = '';
  for (const r of rooms) {
    const li = document.createElement('li');
    const link = document.createElement('a');
    link.href = `/room.html?code=${r.code}`;
    link.className = 'recent';
    link.innerHTML = `
      <span class="recent-label">${r.label ? escapeHtml(r.label) : '<em>untitled room</em>'}</span>
      <span class="recent-meta"><code>${r.code}</code> · ${fmtRelative(r.last_visited)}</span>
    `;
    const remove = document.createElement('button');
    remove.className = 'recent-remove';
    remove.title = 'forget this room';
    remove.type = 'button';
    remove.textContent = '×';
    remove.addEventListener('click', (e) => {
      e.preventDefault();
      window.MyRooms.remove(r.code);
      renderRecent();
    });
    li.append(link, remove);
    recentList.appendChild(li);
  }
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

createBtn.addEventListener('click', async () => {
  const label = newLabel.value.trim();
  const resp = await fetch('/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ label: label || undefined }),
  });
  const room = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    alert(room.error || 'could not create room');
    return;
  }
  window.MyRooms.touch(room.code, room.label);
  window.location.href = `/room.html?code=${room.code}`;
});

joinBtn.addEventListener('click', async () => {
  const code = joinCode.value.trim().toUpperCase();
  if (!code) return;
  const resp = await fetch(`/rooms/${code}`);
  if (!resp.ok) {
    alert('room not found');
    return;
  }
  const room = await resp.json();
  window.MyRooms.touch(room.code, room.label);
  window.location.href = `/room.html?code=${code}`;
});

joinCode.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') joinBtn.click();
});
newLabel.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') createBtn.click();
});

async function renderAccountBar() {
  const bar = document.getElementById('account-bar');
  if (!bar) return;
  const me = await Auth.me();
  if (me) {
    const proChip = `<span class="plan-chip ${me.plan === 'pro' ? 'pro' : ''}">${me.plan}</span>`;
    bar.innerHTML = `${proChip} <span>${escapeHtml(me.email)}</span> · <a href="/account.html">account</a> · <a href="#" id="logout-link">log out</a>`;
    document.getElementById('logout-link').addEventListener('click', async (e) => {
      e.preventDefault();
      await Auth.logout();
      location.reload();
    });
  } else {
    bar.innerHTML = `<a href="/login.html">log in</a> · <a href="/signup.html">sign up</a>`;
  }
}

renderRecent();
renderAccountBar();
