#!/usr/bin/env bash
# Installs the new MDM backend next to another one on the same Ubuntu server: own folder, port, database and address.
# It never touches the other program. Run as root:  bash server-setup.sh
set -euo pipefail

API=${API:-newmdm-api.z7i.in}
DIR=${DIR:-/opt/z7imdm-new/mdm_backend}
DATA=${DATA:-/var/lib/newmdm}
NAME=${NAME:-newmdm}
PORT=${PORT:-3001}
OLD_HEALTH=${OLD_HEALTH:-http://127.0.0.1:3000/health}
REPO=${REPO:-https://github.com/ZedswevenI/mdm_backend.git}
SITES=${SITES:-/etc/nginx}
# The secret key the tablet app was built for. Without this file a new one is created, and the app has to be built for it
KEY_FILE=${KEY_FILE:-/root/newmdm-signing.key}

say() { printf '\n== %s\n' "$*"; }
stop() { printf '\nSTOPPED: %s\nThe old MDM was not changed.\n' "$*" >&2; exit 1; }
healthy() { curl -fsS -m 5 "$1" 2>/dev/null | grep -q '"status":"ok"'; }

say "1 of 7  Checks"
[ "$(id -u)" = 0 ] || [ -n "${TESTING:-}" ] || stop "Run this as root."
for tool in node npm git pm2 nginx openssl curl certbot; do command -v "$tool" >/dev/null || stop "$tool is not installed."; done
healthy "$OLD_HEALTH" || stop "The old MDM does not answer at $OLD_HEALTH. Repair that first."
[ ! -e "$DIR" ] || stop "$DIR exists already, so the new MDM seems to be installed."
[ ! -e "$SITES/sites-available/$NAME" ] || stop "There is already a web server setting called $NAME."
! curl -s -m 2 "http://127.0.0.1:$PORT" >/dev/null || stop "Port $PORT is already in use."
here=$(curl -fsS -m 10 https://api.ipify.org || true)
there=$(getent ahostsv4 "$API" | awk 'NR==1{print $1}' || true)
[ -n "$there" ] || stop "$API has no address yet. Add the DNS record first."
[ -z "$here" ] || [ "$here" = "$there" ] || stop "$API points to $there, but this server is $here."

say "2 of 7  Your answers (what you type for passwords stays invisible)"
read -rsp "Address of the NEW database (mongodb+srv://...): " MONGO_URI; echo
[[ $MONGO_URI == mongodb* ]] || stop "That is not a MongoDB address."
[[ $MONGO_URI == *staging* ]] || stop "The database name must contain 'staging', so that the live database can never be used by mistake."
[[ $MONGO_URI != *"'"* ]] || stop "The address contains a ' character. Choose another database password."
read -rp  "Email for your first admin login: " ADMIN_EMAIL
[[ $ADMIN_EMAIL == *?@?*.?* ]] || stop "That is not an email address."
read -rsp "Password for that login (at least 12 characters): " ADMIN_PASSWORD; echo
read -rsp "The same password again: " AGAIN; echo
[ "$ADMIN_PASSWORD" = "$AGAIN" ] || stop "The two passwords were different."
[ "${#ADMIN_PASSWORD}" -ge 12 ] || stop "The password is too short."
[[ $ADMIN_PASSWORD != *"'"* ]] || stop "Please choose a password without the ' character."

say "3 of 7  Downloading the new MDM"
mkdir -p "$(dirname "$DIR")" "$DATA/uploads/wallpapers"
git clone -q --branch main "$REPO" "$DIR"
cd "$DIR"
npm ci --omit=dev --no-audit --no-fund --silent

say "4 of 7  Creating the keys"
if [ -f "$KEY_FILE" ]; then
  SIGNING=$(tr -d '\r\n ' < "$KEY_FILE")
  DEVICE_SIGNING_KEY=$SIGNING node -e "import('./src/device/crypto.js').then((m) => m.signingPublicKey()).catch(() => process.exit(1))" || { cd /; rm -rf "$DIR"; stop "$KEY_FILE is not a valid key. Copy it again."; }
  echo "Using the key the tablet app was built for."
else
  SIGNING=$(node -e "import('./src/device/crypto.js').then((m) => console.log(m.newSigningKey()))")
  [ -n "$SIGNING" ] || stop "The signing key could not be created."
fi
(
  umask 077
  cat > .env <<SETTINGS
NODE_ENV=production
APP_ENV=staging
HOST=127.0.0.1
PORT=$PORT
TRUST_PROXY=1
LOG_LEVEL=info
MONGO_URI='$MONGO_URI'
JWT_SECRET=$(openssl rand -hex 48)
JWT_REFRESH_SECRET=$(openssl rand -hex 48)
EXTERNAL_API_KEY=$(openssl rand -hex 32)
DEVICE_SIGNING_KEY=$SIGNING
ALLOW_LEGACY_TABLETS=false
SERVER_PUBLIC_URL=https://$API
ALLOWED_ORIGINS=http://localhost:4200
UPLOADS_PATH=$DATA/uploads
APK_PATH=$DATA/z7i-mdm.apk
SEED_ADMIN_EMAIL='$ADMIN_EMAIL'
SEED_ADMIN_PASSWORD='$ADMIN_PASSWORD'
SETTINGS
)

say "5 of 7  Trying the database"
node -e "
require('dotenv').config();
const mongoose = require('mongoose');
mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 })
  .then(async () => { const n = await mongoose.connection.db.collection('devices').countDocuments(); if (n) throw new Error('it already contains ' + n + ' tablets, so it is not a new database'); process.exit(0); })
  .catch((e) => { console.error(String(e.message).replace(/mongodb\S+/g, '<address>')); process.exit(1); });
" || { rm -rf "$DIR"; stop "The database cannot be used. Check the address, the user, and that this server may connect to it. Then run this again."; }

say "6 of 7  Starting"
pm2 start server.js --name "$NAME" --time >/dev/null
for _ in $(seq 1 20); do healthy "http://127.0.0.1:$PORT/health" && break; sleep 1; done
healthy "http://127.0.0.1:$PORT/health" || { pm2 logs "$NAME" --err --lines 10 --nostream || true; pm2 delete "$NAME" >/dev/null; stop "The new MDM did not start. The reason is above. Its files are still in $DIR."; }
pm2 save >/dev/null

say "7 of 7  Address and encryption"
cat > "$SITES/sites-available/$NAME" <<SITE
server {
    listen 80;
    server_name $API;
    client_max_body_size 20m;
    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 300s;
    }
}
SITE
ln -s "$SITES/sites-available/$NAME" "$SITES/sites-enabled/$NAME"
if ! nginx -t 2>/dev/null; then rm "$SITES/sites-enabled/$NAME" "$SITES/sites-available/$NAME"; stop "The web server did not accept the new address. It keeps its old settings."; fi
nginx -s reload
certbot --nginx -d "$API" --redirect --agree-tos || echo "No certificate yet. Run later: certbot --nginx -d $API --redirect"

say "Result"
healthy "$OLD_HEALTH" && echo "Old MDM:  working, unchanged" || echo "Old MDM:  NOT ANSWERING - look at this first"
healthy "https://$API/health" && echo "New MDM:  working at https://$API" || echo "New MDM:  running, but https://$API does not answer yet"
echo
echo "Public key for the tablet app (not a secret):"
node scripts/device-key.js | tail -1
echo
echo "IMPORTANT: keep a safe copy of $DIR/.env. Without its DEVICE_SIGNING_KEY every tablet has to be set up again."
