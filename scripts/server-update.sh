#!/usr/bin/env bash
# Brings the running new version up to date from GitHub, with the same settings and data. Goes back by itself if it does not start.
set -euo pipefail
DIR=${DIR:-/opt/z7imdm/new_version}
NAME=${NAME:-mdmbackend-new}
APK=${APK:-/root/z7i-mdm.apk}
cd "$DIR"
value() { grep -E "^$1=" .env | tail -1 | cut -d= -f2- | tr -d "\r\"'" || true; }
PORT=$(value PORT); PORT=${PORT:-3000}
healthy() { for _ in $(seq 1 30); do curl -fsS -m 5 "http://127.0.0.1:$PORT/health" 2>/dev/null | grep -q '"status":"ok"' && return 0; sleep 1; done; return 1; }
before=$(git rev-parse HEAD)
git fetch -q origin main
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then echo "STOPPED: files were changed by hand in $DIR. Nothing was updated."; git status --short --untracked-files=no; exit 1; fi
git checkout -q --detach origin/main
npm ci --omit=dev --no-audit --no-fund --silent
if [ -f "$APK" ] && [ -n "$(value APK_PATH)" ]; then cp "$APK" "$(value APK_PATH)"; echo "Tablet app updated for the QR code."; fi
pm2 restart "$NAME" >/dev/null
sleep 2
if healthy; then echo "DONE. Running: $(git log -1 --format='%h %s')"; exit 0; fi
echo "The update did not start. Going back."
pm2 logs "$NAME" --err --lines 10 --nostream || true
git checkout -q --detach "$before"
npm ci --omit=dev --no-audit --no-fund --silent
pm2 restart "$NAME" >/dev/null
sleep 2
healthy && echo "The previous version is running again." || echo "NOT RUNNING. Use: bash /root/server-upgrade.sh back"
exit 1
