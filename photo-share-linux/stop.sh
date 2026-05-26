#!/usr/bin/env bash
# Stop the media-dump app server + Cloudflare tunnel.
echo "Stopping media-dump..."
pkill -f "node .*server\.js" 2>/dev/null && echo "  - server stopped" || echo "  - server was not running"
pkill -f "cloudflared tunnel run photoshare" 2>/dev/null && echo "  - tunnel stopped" || echo "  - tunnel was not running"
