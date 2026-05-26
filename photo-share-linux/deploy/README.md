# Deploying media-dump on Linux

## 1. Copy the project (without `node_modules`)

Copy everything EXCEPT `node_modules/` and `cloudflared.exe` to the Linux box, e.g.:

```
/home/YOURUSER/media-dump/
```

Bring the data + secrets along: `photo-share.db` (+ `-wal`, `-shm`), `uploads/`, `cache/`,
`.env`, `.session-secret`. Leave `node_modules/` and `cloudflared.exe` behind — they're rebuilt below.

## 2. Install Node + dependencies  (Arch Linux)

```bash
sudo pacman -S --needed nodejs npm
node --version            # v22.x or similar
cd /home/YOURUSER/media-dump
npm install               # rebuilds better-sqlite3 + sharp for Linux
```

## 3. Install cloudflared  (Arch Linux)

```bash
# from the AUR (recommended):
yay -S cloudflared        # or: paru -S cloudflared
# --- or grab the static binary directly: ---
curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -o cloudflared
chmod +x cloudflared && sudo mv cloudflared /usr/local/bin/
```

Copy your tunnel credentials from the Windows machine's `C:\Users\13iak\.cloudflared\`
to `~/.cloudflared/`:
- `cert.pem`
- `<tunnel-id>.json`
- `config.yml` — **edit the `credentials-file:` path** inside it from the Windows path to
  `/home/YOURUSER/.cloudflared/<tunnel-id>.json`.

## 4a. Run it in the terminal

```bash
chmod +x start.sh stop.sh          # one-time (the exec bit is lost when copied from Windows)
./start.sh                         # runs app + tunnel in the foreground, Ctrl+C stops both
```

`start.sh` streams both logs to your terminal and shuts everything down cleanly on Ctrl+C —
ideal for a Hyprland / terminal-centric setup.

**Optional — run it from anywhere as `media-dump`:** symlink it into your PATH
(end-4 dotfiles already put `~/.local/bin` on PATH):

```bash
mkdir -p ~/.local/bin
ln -sf /home/YOURUSER/media-dump/start.sh ~/.local/bin/media-dump
# now just type:  media-dump
```

## 4b. Run it always-on (recommended) — systemd

Edit `media-dump.service` and `media-dump-tunnel.service` in this folder:
replace `YOURUSER` and check the `node` / `cloudflared` paths. Then:

```bash
sudo cp deploy/media-dump.service /etc/systemd/system/
sudo cp deploy/media-dump-tunnel.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now media-dump media-dump-tunnel
```

Now both start on boot and restart automatically if they crash. Check status / logs:

```bash
systemctl status media-dump media-dump-tunnel
journalctl -u media-dump -f          # live app logs
```

## Gotchas
- **Never copy `node_modules` from Windows** — native modules (better-sqlite3, sharp) must be
  rebuilt with `npm install` on Linux.
- **`config.yml` has a Windows path** to the tunnel credentials — change it to the Linux path.
- Linux filesystems are **case-sensitive** (the code is consistent, so you're fine).
- `.env` carries your Stripe keys — keep it private; it's already in `.gitignore`.
