#!/usr/bin/env bash
# Persiapan sekali di VPS (Ubuntu): PostgreSQL, folder app, .env, systemd unit, izin restart untuk GitHub Actions.
# Jalankan sebagai user ubuntu dari folder deploy yang sudah di-upload:
#   bash deploy/setup-vps.sh
set -euo pipefail

if [ "$(id -u)" -eq 0 ]; then
  echo "Jalankan sebagai user ubuntu (bukan root); script memakai sudo saat perlu." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="$HOME/wilwoop/backend"
UNIT=wilwoop-api
SYSTEMCTL="$(command -v systemctl)"

run_pg() {
  (cd / && sudo -u postgres "$@")
}

if ! command -v psql >/dev/null 2>&1; then
  echo "== install postgresql =="
  sudo apt-get update
  sudo apt-get install -y postgresql
fi
sudo "$SYSTEMCTL" enable --now postgresql

mkdir -p "$APP_DIR/data/avatars"

if [ ! -f "$APP_DIR/.env" ]; then
  echo "== buat database + .env =="
  DB_PASS="$(openssl rand -hex 24)"
  JWT_SECRET="$(openssl rand -hex 32)"
  if ! run_pg psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='wilwoop'" | grep -q 1; then
    run_pg psql -v ON_ERROR_STOP=1 -c "CREATE ROLE wilwoop LOGIN PASSWORD '$DB_PASS'"
  else
    run_pg psql -v ON_ERROR_STOP=1 -c "ALTER ROLE wilwoop PASSWORD '$DB_PASS'"
  fi
  if ! run_pg psql -tAc "SELECT 1 FROM pg_database WHERE datname='wilwoop'" | grep -q 1; then
    run_pg createdb -O wilwoop wilwoop
  fi
  sed -e "s/__DB_PASSWORD__/$DB_PASS/" -e "s/__JWT_SECRET__/$JWT_SECRET/" \
    "$SCRIPT_DIR/env.production.example" > "$APP_DIR/.env"
  chmod 600 "$APP_DIR/.env"
  echo "DATABASE_URL dan JWT_SECRET sudah diisi. Lengkapi domain + kredensial Google di $APP_DIR/.env"
else
  echo "== $APP_DIR/.env sudah ada, tidak ditimpa =="
fi

echo "== pasang systemd unit + izin restart untuk deploy =="
sudo install -m 644 "$SCRIPT_DIR/wilwoop-api.service" "/etc/systemd/system/$UNIT.service"
printf 'ubuntu ALL=(root) NOPASSWD: %s restart %s\n' "$SYSTEMCTL" "$UNIT" \
  | sudo tee "/etc/sudoers.d/$UNIT-deploy" >/dev/null
sudo chmod 440 "/etc/sudoers.d/$UNIT-deploy"
sudo visudo -cf "/etc/sudoers.d/$UNIT-deploy" >/dev/null
sudo "$SYSTEMCTL" daemon-reload

echo
echo "Selesai. Langkah berikutnya:"
echo "  1. Edit $APP_DIR/.env (GOOGLE_CLIENT_ID/SECRET, GOOGLE_REDIRECT_URL, FRONTEND_URL)."
echo "  2. sudo $SYSTEMCTL enable --now $UNIT"
echo "  3. Periksa: curl http://127.0.0.1:8081/health"
