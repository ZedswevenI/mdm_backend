#!/usr/bin/env bash
# Puts this version into service on the server that runs the previous one, with the same database and address.
# The previous version stays untouched in its folder, so going back takes seconds:  bash server-upgrade.sh back
set -euo pipefail

OLD_NAME=${OLD_NAME:-mdmbackend}
NEW_NAME=${NEW_NAME:-mdmbackend-new}
OLD_DIR=${OLD_DIR:-/opt/z7imdm/z7i_mdm_backend}
NEW_DIR=${NEW_DIR:-/opt/z7imdm/new_version}
DATA=${DATA:-/var/lib/z7imdm}
BACKUP=${BACKUP:-/root/mdm-backup-$(date +%Y%m%d-%H%M)}
KEY_FILE=${KEY_FILE:-/root/newmdm-signing.key}
APK=${APK:-/root/z7i-mdm.apk}
REPO=${REPO:-https://github.com/ZedswevenI/mdm_backend.git}
WAIT=${WAIT:-180}

say() { printf '\n== %s\n' "$*"; }
stop() { printf '\nSTOPPED: %s\nThe old MDM is still running and was not changed.\n' "$*" >&2; exit 1; }
value() { grep -E "^$1=" "$2" | tail -1 | cut -d= -f2- | tr -d "\r\"'" || true; }
PORT=$(value PORT "$OLD_DIR/.env"); PORT=${PORT:-3000}
healthy() { curl -fsS -m 5 "http://127.0.0.1:$PORT/health" 2>/dev/null | grep -q '"status":"ok"'; }
wait_healthy() { for _ in $(seq 1 30); do healthy && return 0; sleep 1; done; return 1; }
# Tablets and dashboards that are connected right now
connected() { ss -Htn state established "( sport = :$PORT )" | wc -l; }
back() {
  pm2 delete "$NEW_NAME" >/dev/null 2>&1 || true
  pm2 start "$OLD_NAME" >/dev/null
  wait_healthy && pm2 save >/dev/null && echo "The OLD MDM is running again." || { echo "The old MDM does not answer. Run: pm2 logs $OLD_NAME --lines 30 --nostream"; exit 1; }
}

[ "$(id -u)" = 0 ] || [ -n "${TESTING:-}" ] || stop "Run this as root."
if [ "${1:-}" = back ]; then back; exit; fi

say "1 of 5  Checks"
for tool in node npm git pm2 curl ss openssl; do command -v "$tool" >/dev/null || stop "$tool is not installed."; done
healthy || stop "The old MDM does not answer on port $PORT. Repair that first."
curl -fsS "http://127.0.0.1:$PORT/health" | grep -q environment && stop "The new version is running already."
[ -f "$KEY_FILE" ] || stop "$KEY_FILE is missing. Copy it to the server first."
[ ! -e "$NEW_DIR" ] || { rm -rf "$NEW_DIR.previous-try"; mv "$NEW_DIR" "$NEW_DIR.previous-try"; }

say "2 of 5  Backup of the settings, pictures and database (this can take some minutes)"
umask 077
mkdir -p "$BACKUP/database"
cp "$OLD_DIR/.env" "$BACKUP/env"
cp -r "$OLD_DIR/uploads" "$BACKUP/uploads" 2>/dev/null || true
(cd "$OLD_DIR" && BACKUP="$BACKUP/database" node -e '
require("dotenv").config();
const fs = require("fs"), zlib = require("zlib"), mongoose = require("mongoose");
const { pipeline } = require("stream/promises"), { Readable } = require("stream");
const e = process.env, { EJSON } = mongoose.mongo.BSON;
const uri = e.MONGO_URI || `mongodb+srv://${e.DBUSER}:${e.PASSWORD}@${e.DBHOST}/${e.DATABASE}`;
(async () => {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  let all = 0;
  for (const { name, type } of await mongoose.connection.db.listCollections().toArray()) {
    if (type === "view" || name.startsWith("system.")) continue;
    let n = 0;
    const lines = async function* () { for await (const d of mongoose.connection.db.collection(name).find()) { n++; yield EJSON.stringify(d, { relaxed: false }) + "\n"; } };
    await pipeline(Readable.from(lines()), zlib.createGzip(), fs.createWriteStream(`${e.BACKUP}/${name}.jsonl.gz`));
    all += n;
  }
  if (!all) throw new Error("the database is empty");
  console.log(`${all} records saved`);
  process.exit(0);
})().catch((err) => { console.error(String(err.message).replace(/mongodb\S+/g, "<address>")); process.exit(1); });
') || stop "The database backup failed."
umask 022

say "3 of 5  Preparing the new version (the old one keeps running)"
git clone -q --branch main "$REPO" "$NEW_DIR"
cd "$NEW_DIR"
npm ci --omit=dev --no-audit --no-fund --silent
mkdir -p "$DATA/uploads/wallpapers"
cp -r "$BACKUP/uploads/." "$DATA/uploads/" 2>/dev/null || true
[ ! -f "$APK" ] || cp "$APK" "$DATA/z7i-mdm.apk"
SIGNING=$(tr -d '\r\n ' < "$KEY_FILE")
DEVICE_SIGNING_KEY=$SIGNING node -e "import('./src/device/crypto.js').then((m) => m.signingPublicKey()).catch(() => process.exit(1))" || stop "$KEY_FILE is not a valid key. Copy it again."
(
  umask 077
  grep -vE '^(DEVICE_SIGNING_KEY|ALLOW_LEGACY_TABLETS|TRUST_PROXY|MFA_REQUIRED|UPLOADS_PATH|APK_PATH|APP_ENV|NODE_ENV|JWT_SECRET|JWT_REFRESH_SECRET|ADMIN_API_KEY|SEED_ADMIN_[A-Z]+)=' "$OLD_DIR/.env" | tr -d '\r' > .env
  cat >> .env <<SETTINGS

# Added for the new version
NODE_ENV=production
DEVICE_SIGNING_KEY=$SIGNING
ALLOW_LEGACY_TABLETS=true
TRUST_PROXY=1
# Set to true as soon as the new dashboard is online
MFA_REQUIRED=false
UPLOADS_PATH=$DATA/uploads
APK_PATH=$DATA/z7i-mdm.apk
SETTINGS
  # The old keys may be easy to guess. New ones end every session, so staff sign in once more
  for name in JWT_SECRET JWT_REFRESH_SECRET; do echo "$name=$(openssl rand -hex 48)" >> .env; done
  # Only the web server on this machine may reach it, if that is how it is set up. Otherwise anybody could go around https
  if grep -RhsE "proxy_pass +http://(127\.0\.0\.1|localhost):$PORT\b" "${NGINX:-/etc/nginx}" >/dev/null; then echo "HOST=127.0.0.1" >> .env; fi
)
node -e "import('dotenv/config').then(() => import('./src/config/check.js')).then((m) => m.default())" || stop "The new version does not accept the settings. The reason is above."

say "4 of 5  Switching over"
before=$(connected)
echo "Connected now: $before"
pm2 stop "$OLD_NAME" >/dev/null
pm2 start server.js --name "$NEW_NAME" --time >/dev/null
if ! wait_healthy; then
  pm2 logs "$NEW_NAME" --err --lines 10 --nostream || true
  echo "The new version did not start. Going back."
  back
  exit 1
fi

say "5 of 5  Waiting for the tablets to come back (up to $((WAIT / 60)) minutes)"
for _ in $(seq 1 $((WAIT / 5))); do
  now=$(connected)
  printf '\rConnected: %s of %s ' "$now" "$before"
  [ "$now" -ge $((before * 8 / 10)) ] && break
  sleep 5
done
echo
if [ "$before" -gt 5 ] && [ "$now" -lt $((before / 2)) ]; then
  echo "Too few tablets came back. Going back to the old version."
  back
  exit 1
fi
pm2 save >/dev/null
printf '\nDONE. The NEW MDM backend is running with your old data.\nBackup: %s\nTo go back at any time:  bash %s back\n' "$BACKUP" "$(readlink -f "$NEW_DIR/scripts/server-upgrade.sh")"
