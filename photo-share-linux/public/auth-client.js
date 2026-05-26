// Small client-side wrapper around the /auth/* endpoints.
window.Auth = {
  async signup(email, password) {
    const r = await fetch('/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const body = await r.json().catch(() => ({}));
    return r.ok ? { ok: true, user: body } : { ok: false, error: body.error };
  },
  async login(email, password) {
    const r = await fetch('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const body = await r.json().catch(() => ({}));
    return r.ok ? { ok: true, user: body } : { ok: false, error: body.error };
  },
  async logout() {
    await fetch('/auth/logout', { method: 'POST' });
  },
  async me() {
    const r = await fetch('/auth/me');
    return r.ok ? r.json() : null;
  },
};
