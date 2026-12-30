#!/usr/bin/env bash
# Brings the running version up to date from GitHub, with the same settings and data. Everything is prepared in a second folder,
# so the running server is only touched for the switch itself. Goes back by itself if the new version does not start.
set -euo pipefail
DIR=${DIR:-/opt/z7imdm/new_version}
NAME=${NAME:-mdmbackend-new}
APK=${APK:-/root/z7i-mdm.apk}
REPO=${REPO:-https://github.com/ZedswevenI/mdm_backend.git}
NEXT=$DIR.next
LAST=$DIR.last
value() { grep -E "^$1=" "$DIR/.env" | tail -1 | cut -d= -f2- | tr -d "\r\"'" || true; }
PORT=$(value PORT); PORT=${PORT:-3000}
healthy() { for _ in $(seq 1 30); do curl -fsS -m 5 "http://127.0.0.1:$PORT/health" 2>/dev/null | grep -q '"status":"ok"' && return 0; sleep 1; done; return 1; }
trap 'echo "STOPPED while preparing. The running version was not changed."' ERR

echo "Preparing..."
rm -rf "$NEXT"
git clone -q --depth 50 --branch main "$REPO" "$NEXT"
(umask 077; cp "$DIR/.env" "$NEXT/.env")
cd "$NEXT"
npm ci --omit=dev --no-audit --no-fund --silent
node -e "import('dotenv/config').then(() => import('./src/config/check.js')).then((m) => m.default())"
trap - ERR

echo "Switching..."
cd /
rm -rf "$LAST"
mv "$DIR" "$LAST"
mv "$NEXT" "$DIR"
pm2 restart "$NAME" >/dev/null || true
sleep 2
if healthy; then
  if [ -f "$APK" ] && [ -n "$(value APK_PATH)" ]; then cp "$APK" "$(value APK_PATH)"; echo "Tablet app updated for the QR code."; fi
  echo "DONE. Running: $(git -C "$DIR" log -1 --format='%h %s')"
  exit 0
fi
echo "The update did not start. Going back."
pm2 logs "$NAME" --err --lines 10 --nostream || true
mv "$DIR" "$NEXT"
mv "$LAST" "$DIR"
pm2 restart "$NAME" >/dev/null || true
sleep 2
healthy && echo "The previous version is running again." || echo "NOT RUNNING. Use: bash /root/server-upgrade.sh back"
exit 1
