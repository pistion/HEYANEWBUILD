#!/usr/bin/env bash
# HEYA production deploy script (runs on the VPS as root via a restricted sudo rule).
#
# Install (once, by hand, as root):
#   install -o root -g root -m 0755 deploy/heya-deploy.sh /usr/local/sbin/heya-deploy
#   install -o root -g root -m 0644 deploy/deploy.conf.example /etc/heya/deploy.conf   # then edit
#
# Usage:  heya-deploy <40-char git sha>   < release.tar.gz
#
# What it does, in order. Production is not touched until step 6:
#   1. take an exclusive lock (one deploy at a time)
#   2. unpack the release tarball (from stdin) into a NEW directory under $RELEASES_DIR
#   3. npm ci --omit=dev in that directory, verify native modules, syntax-check JS
#   4. back up: WAL-safe SQLite snapshot, dashboard settings, current app code
#   5. smoke-boot the new release on $SMOKE_PORT against COPIES of the data
#   6. copy the release code into $APP_DIR (never .env, data, uploads, PM2 config)
#   7. pm2 reload (existing PM2 process definition and env are kept)
#   8. health check; on failure restore the previous code and reload again
# Nothing is ever deleted from $RELEASES_DIR or $BACKUP_DIR.

set -Eeuo pipefail
umask 022

CONF_FILE="/etc/heya/deploy.conf"

log()  { printf '[deploy %s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }
die()  { log "ERROR: $*"; exit 1; }

[[ ${EUID} -eq 0 ]] || die "must run as root (via sudo)"
[[ -f "$CONF_FILE" ]] || die "missing $CONF_FILE (copy deploy/deploy.conf.example)"
[[ "$(stat -c '%u' "$CONF_FILE")" == "0" ]] || die "$CONF_FILE must be owned by root"
[[ "$(stat -c '%a' "$CONF_FILE")" =~ ^[0-7][0-5][0-5]$ ]] || die "$CONF_FILE must not be group/world writable"
# shellcheck source=/dev/null
source "$CONF_FILE"

: "${APP_DIR:?}" "${RELEASES_DIR:?}" "${BACKUP_DIR:?}" "${DATA_DB:?}" "${SETTINGS_FILE:?}"
: "${APP_USER:?}" "${APP_GROUP:?}" "${PM2_USER:?}" "${PM2_APP_NAME:?}" "${NODE_BIN_DIR:?}"
: "${HEALTH_URL:?}" "${SMOKE_PORT:?}" "${REQUIRED_NODE_MAJOR:?}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-120}"
SMOKE_TIMEOUT="${SMOKE_TIMEOUT:-120}"
MIN_FREE_MB="${MIN_FREE_MB:-1024}"
LOCK_FILE="${LOCK_FILE:-/run/lock/heya-deploy.lock}"

SHA="${1:-}"
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || die "usage: heya-deploy <40-char lowercase git sha> < release.tar.gz"

# Files and folders in $APP_DIR that belong to the server, not to the code.
# They are never copied in from a release and never overwritten.
RUNTIME_EXCLUDES=(
  --exclude=/.env --exclude='/.env.*' --exclude=/data/ --exclude=/uploads/
  --exclude='*.sqlite' --exclude='*.sqlite-*' --exclude='*.db'
  --exclude=/logs/ --exclude='*.log' --exclude='/ecosystem.config.*'
  --exclude=/.git/
)

# ---- 1. lock ---------------------------------------------------------------
exec 9>"$LOCK_FILE"
flock -n 9 || die "another deploy is running (lock $LOCK_FILE)"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)-${SHA:0:12}"
RELEASE="$RELEASES_DIR/$STAMP"
BACKUP="$BACKUP_DIR/$STAMP"
SMOKE_DIR=""
SMOKE_PID_FILE=""
SWITCHED=0
APP_DIR_MODE=""
APP_DIR_OWNER=""

APP_HOME="$(getent passwd "$APP_USER" | cut -d: -f6)" || die "user $APP_USER not found"
PM2_HOME_DIR="$(getent passwd "$PM2_USER" | cut -d: -f6)" || die "user $PM2_USER not found"
SAFE_PATH="$NODE_BIN_DIR:/usr/local/bin:/usr/bin:/bin"

# Run a command as the app user with a clean, explicit environment and PATH,
# so npm / node-gyp always see the same node, python3, make and g++.
as_app() {
  runuser -u "$APP_USER" -- env -i HOME="$APP_HOME" USER="$APP_USER" PATH="$SAFE_PATH" LANG=C.UTF-8 "$@"
}
as_pm2() {
  runuser -u "$PM2_USER" -- env -i HOME="$PM2_HOME_DIR" USER="$PM2_USER" PATH="$SAFE_PATH" LANG=C.UTF-8 "$@"
}

stop_smoke() {
  if [[ -n "$SMOKE_PID_FILE" && -s "$SMOKE_PID_FILE" ]]; then
    local pid; pid="$(cat "$SMOKE_PID_FILE")"
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
      for _ in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
      kill -9 "$pid" 2>/dev/null || true
    fi
  fi
}

cleanup() {
  stop_smoke
  # The smoke directory only holds a temporary COPY of the data; remove it so
  # production data does not linger in /tmp.
  [[ -n "$SMOKE_DIR" && "$SMOKE_DIR" == /tmp/heya-smoke.* ]] && rm -rf -- "$SMOKE_DIR"
}
trap cleanup EXIT

health_ok() {
  # $1 = url, $2 = timeout seconds. Needs 3 consecutive "OK" responses.
  local url="$1" deadline=$((SECONDS + $2)) streak=0
  while (( SECONDS < deadline )); do
    if [[ "$(curl -fsS --max-time 5 "$url" 2>/dev/null || true)" == "OK" ]]; then
      streak=$((streak + 1)); (( streak >= 3 )) && return 0
    else
      streak=0
    fi
    sleep 2
  done
  return 1
}

sync_code() {
  # $1 = source dir (release or snapshot). Copies code into $APP_DIR without
  # touching runtime files, then mirrors node_modules exactly.
  local src="$1"
  rsync -a "${RUNTIME_EXCLUDES[@]}" --exclude=/node_modules/ "$src"/ "$APP_DIR"/
  rsync -a --delete "$src"/node_modules/ "$APP_DIR"/node_modules/
  chmod "$APP_DIR_MODE" "$APP_DIR"
  chown "$APP_DIR_OWNER" "$APP_DIR"
}

rollback() {
  log "ROLLING BACK code to the snapshot in $BACKUP/app-code"
  sync_code "$BACKUP/app-code"
  as_pm2 pm2 reload "$PM2_APP_NAME" || log "pm2 reload during rollback returned an error"
  if health_ok "$HEALTH_URL" "$HEALTH_TIMEOUT"; then
    log "Rollback complete: previous code is serving and healthy."
  else
    log "CRITICAL: previous code is NOT healthy after rollback. Manual intervention needed."
    log "See docs/DEPLOYMENT.md (Manual rollback). Backup: $BACKUP"
  fi
}

on_error() {
  local line="$1"
  trap - ERR
  log "Step failed (line $line)."
  if (( SWITCHED == 1 )); then
    rollback
  else
    log "Production was not changed. New release left for inspection: $RELEASE"
  fi
  exit 1
}
trap 'on_error $LINENO' ERR

# ---- preflight -------------------------------------------------------------
log "Deploying $SHA"
for cmd in tar flock rsync curl runuser getent; do
  command -v "$cmd" >/dev/null || die "required command missing: $cmd"
done
[[ -d "$APP_DIR" ]] || die "APP_DIR $APP_DIR does not exist"
[[ -f "$DATA_DB" ]] || die "database $DATA_DB not found; refusing to deploy"
[[ -x "$NODE_BIN_DIR/node" && -x "$NODE_BIN_DIR/npm" ]] || die "node/npm not found in NODE_BIN_DIR=$NODE_BIN_DIR"

NODE_VERSION="$(as_app node --version)"
[[ "$NODE_VERSION" =~ ^v${REQUIRED_NODE_MAJOR}\. ]] || die "node $NODE_VERSION found, need major $REQUIRED_NODE_MAJOR"
log "node $NODE_VERSION, npm $(as_app npm --version)"

as_pm2 pm2 describe "$PM2_APP_NAME" >/dev/null 2>&1 || die "PM2 process '$PM2_APP_NAME' not found for user $PM2_USER"

mkdir -p "$RELEASES_DIR" "$BACKUP_DIR"
FREE_MB="$(df -Pm "$RELEASES_DIR" | awk 'NR==2 {print $4}')"
(( FREE_MB >= MIN_FREE_MB )) || die "only ${FREE_MB}MB free on $RELEASES_DIR (need $MIN_FREE_MB). Old releases/backups are never removed automatically; prune them by hand."

APP_DIR_MODE="$(stat -c '%a' "$APP_DIR")"
APP_DIR_OWNER="$(stat -c '%U:%G' "$APP_DIR")"

# ---- 2. unpack release -----------------------------------------------------
[[ ! -e "$RELEASE" ]] || die "$RELEASE already exists"
install -d -o "$APP_USER" -g "$APP_GROUP" -m 0755 "$RELEASE"
log "Unpacking release into $RELEASE"
runuser -u "$APP_USER" -- tar -xzf - -C "$RELEASE" --no-same-owner --no-same-permissions
for f in package.json package-lock.json server.js scripts/verify-native.js scripts/backup-sqlite.js; do
  [[ -f "$RELEASE/$f" ]] || die "release is missing $f"
done
# A release must never carry secrets or data. git archive never includes them;
# this is a second guard.
if compgen -G "$RELEASE/.env" >/dev/null || compgen -G "$RELEASE/*.sqlite*" >/dev/null; then
  die "release contains .env or sqlite files; refusing"
fi
echo "$SHA" > "$RELEASE/REVISION"
chown "$APP_USER:$APP_GROUP" "$RELEASE/REVISION"

# ---- 3. install + validate (in the release dir only) -----------------------
log "npm ci --omit=dev"
as_app bash -c "cd '$RELEASE' && npm ci --omit=dev --no-audit --no-fund"
log "Verifying native modules"
as_app bash -c "cd '$RELEASE' && node scripts/verify-native.js"
log "Syntax check"
as_app bash -c "cd '$RELEASE' && find . -path ./node_modules -prune -o \( -name '*.js' -o -name '*.cjs' -o -name '*.mjs' \) -type f -print0 | xargs -0 -n1 node --check"

# ---- 4. backups ------------------------------------------------------------
install -d -o "$APP_USER" -g "$APP_GROUP" -m 0750 "$BACKUP"
log "Backing up SQLite (online backup API, WAL-safe) to $BACKUP"
as_app bash -c "cd '$RELEASE' && node scripts/backup-sqlite.js '$DATA_DB' '$BACKUP/website_data.sqlite'"
if [[ -f "$SETTINGS_FILE" ]]; then
  cp -p -- "$SETTINGS_FILE" "$BACKUP/dashboard-settings.json"
fi
log "Snapshotting current code to $BACKUP/app-code"
rsync -a "${RUNTIME_EXCLUDES[@]}" "$APP_DIR"/ "$BACKUP/app-code"/
[[ -f "$APP_DIR/REVISION" ]] && log "Previous revision: $(cat "$APP_DIR/REVISION")"

# ---- 5. smoke boot against copies -----------------------------------------
if curl -fsS --max-time 2 "http://127.0.0.1:$SMOKE_PORT/health" >/dev/null 2>&1; then
  die "smoke port $SMOKE_PORT is already in use"
fi
SMOKE_DIR="$(mktemp -d /tmp/heya-smoke.XXXXXX)"
mkdir -p "$SMOKE_DIR/uploads/careers"
cp -- "$BACKUP/website_data.sqlite" "$SMOKE_DIR/website_data.sqlite"
[[ -f "$BACKUP/dashboard-settings.json" ]] && cp -- "$BACKUP/dashboard-settings.json" "$SMOKE_DIR/dashboard-settings.json"
SMOKE_PID_FILE="$SMOKE_DIR/server.pid"
chown -R "$APP_USER:$APP_GROUP" "$SMOKE_DIR"
chmod 0700 "$SMOKE_DIR"
log "Smoke-booting release on 127.0.0.1:$SMOKE_PORT (data copies in $SMOKE_DIR, no .env loaded)"
# The release has no .env, so no production secrets are loaded and no external
# service is contacted with real credentials. Server output stays on the VPS.
# The background subshell must not inherit this script's ERR/EXIT traps,
# otherwise stopping the smoke server would run the failure handler in it.
( trap - ERR EXIT; set +e
  as_app bash -c "cd '$RELEASE' && echo \$\$ > '$SMOKE_PID_FILE' && exec env \
    NODE_ENV=production HOST=127.0.0.1 PORT='$SMOKE_PORT' \
    SQLITE_DB_PATH='$SMOKE_DIR/website_data.sqlite' \
    RENDER_DISK_MOUNT_PATH='$SMOKE_DIR' \
    CAREERS_UPLOAD_DIR='$SMOKE_DIR/uploads/careers' \
    SENDGRID_ENABLED=false \
    node server.js" > "$RELEASE/.smoke.log" 2>&1 ) &
if ! health_ok "http://127.0.0.1:$SMOKE_PORT/health" "$SMOKE_TIMEOUT"; then
  log "Smoke boot failed. Server output kept at $RELEASE/.smoke.log"
  false
fi
HOME_STATUS="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1:$SMOKE_PORT/")"
[[ "$HOME_STATUS" == "200" ]] || { log "Smoke: GET / returned $HOME_STATUS"; false; }
log "Smoke boot healthy (/health OK, / 200)"
stop_smoke

# ---- 6. switch code ------------------------------------------------------
log "Switching $APP_DIR to $SHA"
SWITCHED=1
sync_code "$RELEASE"

# ---- 7. reload -----------------------------------------------------------
# No --update-env: PM2 keeps the process's stored script, cwd and environment.
log "pm2 reload $PM2_APP_NAME"
as_pm2 pm2 reload "$PM2_APP_NAME"

# ---- 8. health check -----------------------------------------------------
if ! health_ok "$HEALTH_URL" "$HEALTH_TIMEOUT"; then
  log "Health check failed on $HEALTH_URL"
  false
fi

trap - ERR
echo "$(date -u +%FT%TZ) $SHA $RELEASE $BACKUP" >> "$RELEASES_DIR/deployments.log"
log "Deploy OK: $SHA is live. Release: $RELEASE  Backup: $BACKUP"
