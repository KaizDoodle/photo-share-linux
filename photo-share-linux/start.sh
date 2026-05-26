#!/usr/bin/env bash
# media-dump — run in the terminal. Starts the app server + Cloudflare tunnel
# in the foreground and streams their logs here. Press Ctrl+C to stop both.
cd "$(dirname "$0")" || exit 1

SERVER_PID=""
TUNNEL_PID=""

cleanup() {
  echo
  echo "stopping media-dump..."
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null
  [ -n "$TUNNEL_PID" ] && kill "$TUNNEL_PID" 2>/dev/null
  wait 2>/dev/null
  exit 0
}
trap cleanup INT TERM

# clear out anything already running so we don't double-up
pkill -f "node .*server\.js" 2>/dev/null
pkill -f "cloudflared tunnel run photoshare" 2>/dev/null
sleep 1

echo "starting media-dump..."
node server.js &
SERVER_PID=$!
sleep 2

cloudflared tunnel run photoshare &
TUNNEL_PID=$!

echo
echo "  ▶ live at https://share.media-dump.com"
echo "  ▶ press Ctrl+C to stop"
echo

# keep running until Ctrl+C; logs from both processes print above
wait
