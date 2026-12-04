# HEYA deployment and install guide

Production: Ubuntu 24.04 VPS, Node 24 (v24.23.0), npm 11, PM2, Nginx → `127.0.0.1:9000`.

| What | Path |
|---|---|
| App code (PM2 runs `server.js` here) | `/var/heya/app` |
| Env file (secrets, stays on the server) | `/var/heya/app/.env` |
| SQLite database (WAL mode) | `/var/heya/data/website_data.sqlite` |
| Dashboard settings | `/var/heya/data/dashboard-settings.json` |
| Careers uploads | `/var/heya/uploads/careers` |
| New releases (created by deploys) | `/var/heya/releases/<time>-<sha>` |
| Backups (created by deploys) | `/var/heya/backups/<time>-<sha>` |

How the app finds its data (from `db.js`, `dashboard-settings-store.js`, `careers-db.js`):

- Database: `SQLITE_DB_PATH`, else `RENDER_DISK_MOUNT_PATH/website_data.sqlite`, else `./website_data.sqlite`.
- Settings: `RENDER_DISK_MOUNT_PATH/dashboard-settings.json`, else `./data/dashboard-settings.json`.
- Uploads: `CAREERS_UPLOAD_DIR`, else `./data/uploads/careers`.

So production `.env` should contain `SQLITE_DB_PATH=/var/heya/data/website_data.sqlite`,
`RENDER_DISK_MOUNT_PATH=/var/heya/data` and `CAREERS_UPLOAD_DIR=/var/heya/uploads/careers`
(check with `grep -E '^(SQLITE_DB_PATH|RENDER_DISK_MOUNT_PATH|CAREERS_UPLOAD_DIR)=' /var/heya/app/.env`).
The deploy never edits `.env`. Even if these are not set, the deploy still never overwrites
`data/`, `*.sqlite*` or `uploads/` inside the app directory.

On startup the app creates missing tables (`CREATE TABLE IF NOT EXISTS`), seeds the rejection-reason
list only when it is empty, and fills offer-tracking history. These are part of the existing app,
not dummy data. `seed-dummy-data.js` is never run by CI or the deploy.

---

## 1. Why earlier `npm install` failed on the VPS

`better-sqlite3` (12.4.1) runs `prebuild-install || node-gyp rebuild --release` when it installs.

1. **No prebuilt binary was downloaded.** `prebuild-install` fetches
   `better-sqlite3-v12.4.1-node-v137-linux-x64.tar.gz` from GitHub releases. That file exists
   (checked: Node 24 = ABI 137, linux x64/arm64/arm all published), so "no prebuilt binary" means the
   download failed (no outbound HTTPS to `github.com` / `objects.githubusercontent.com`, a proxy,
   a timeout) or an npm setting forced a source build (`build_from_source=true`,
   `npm_config_build_from_source`). Check: `npm config get build-from-source` must print `false` or `undefined`.
2. **The source-build fallback had no toolchain.** `node-gyp` needs `python3`, `make` and `g++`.
   A minimal Ubuntu 24.04 does not have them, so "Python not found" and "make not found" followed.
3. **PATH was not inherited.** npm ran the install scripts from a shell (sudo, PM2, cron or a
   non-login SSH session) whose PATH did not contain the right `node`/`python3`/`make`. `sudo`
   replaces PATH with `secure_path`; an nvm-installed node is not on root's PATH at all.

The other native or platform packages do not compile on Linux x64 and are not the cause:

- `esbuild` 0.25.12 uses the prebuilt `@esbuild/linux-x64` optional package.
- `sass` 1.108.2 is pure JavaScript.
- Its optional `@parcel/watcher` 2.6.0 uses the prebuilt `@parcel/watcher-linux-x64-glibc`, and only
  builds from source when `npm_config_build_from_source=true`.
- `package-lock.json` (v3) already lists every Linux optional package, so `npm ci` installs the same tree everywhere.

Fixes in this repo:

- **One documented install command.** `npm ci --omit=dev`, which also fails fast if the lockfile and package.json disagree.
- **Pinned Node major.** `.nvmrc` = 24, used by CI. `engines` in package.json is unchanged.
- **Native-module check.** `scripts/verify-native.js` loads better-sqlite3 (a real WAL write in a temp file), esbuild and sass. If anything fails, it prints node, ABI, PATH, python3, make, g++ and the build-from-source setting.
- **Explicit PATH in the deploy.** It runs npm as the app user with a clean environment and an explicit PATH (`NODE_BIN_DIR`), so sudo, PM2 or SSH environments cannot change which tools are used.

## 2. Install procedure (VPS, or any Linux box)

```bash
# one-time packages: build tools are only a fallback, but keep them installed
sudo apt-get update
sudo apt-get install -y build-essential python3 make g++ rsync curl ca-certificates
# Node 24 must be on PATH for the user that installs and runs the app
node --version   # v24.x
npm config get build-from-source   # must be false/undefined

cd <app or release directory>
npm ci --omit=dev --no-audit --no-fund
node scripts/verify-native.js      # must end with "All native dependencies load correctly."
```

Do not use `npm install` on the server (it can rewrite the lockfile). Never run `npm audit fix --force`.
Do not run npm from inside another npm script.

Ubuntu packages needed:

- `build-essential`, `python3`, `make`, `g++`: fallback for compiling better-sqlite3 if the prebuilt download fails.
- `rsync`, `curl`, `ca-certificates`: used by the deploy script.
- Already present on Ubuntu 24.04: `tar`, `util-linux` (`flock`, `runuser`), `sudo` 1.9.15.

## 3. How a deploy works

1. Push to `main`. The **CI** workflow (`.github/workflows/ci.yml`) runs these steps on Ubuntu 24.04 with Node 24:
   - `npm ci`, which also checks the lockfile
   - `verify-native.js`
   - `node --check` on every tracked JS file (it parses the files without running them)
   - `bash -n` on the deploy scripts
   - the existing Render env check
2. **Deploy to VPS** (`.github/workflows/deploy.yml`) starts on `workflow_run` and runs only if CI
   succeeded for a **push to main** in this repository. A failed CI run, a pull request or a fork never deploys.
3. It checks out the exact commit CI tested and packs it with `git archive`. Only committed files go in, so never `.env`, databases or uploads.
4. It connects over SSH with a pinned host key and streams the tarball to `/usr/local/sbin/heya-deploy <sha>` (`deploy/heya-deploy.sh`), which:
   - takes a `flock` lock
   - unpacks into a new release directory, then runs `npm ci`, the native check and the syntax check **there**
   - takes a WAL-safe SQLite backup (`scripts/backup-sqlite.js`: online backup API plus `integrity_check`), and copies `dashboard-settings.json` and the current code (including `node_modules`)
   - smoke-boots the new release on port 9099 against **copies** of the data, with no `.env` loaded: `/health` must answer OK three times and `/` must return 200
   - copies the code into `/var/heya/app`, excluding `.env*`, `data/`, `uploads/`, `*.sqlite*`, logs, `ecosystem.config.*` and `.git`, then mirrors `node_modules`
   - runs `pm2 reload <name>` without `--update-env`, so PM2's stored script, cwd and env are kept
   - health-checks `http://127.0.0.1:9000/health`. If it fails, it copies the previous code back, reloads and checks again.

Production changes only after every validation step has passed. Releases and backups are never deleted
automatically; prune old ones by hand when disk space matters (the deploy refuses to run below 1 GB free).

The database is **not** rolled back automatically. A deploy only adds tables or columns at startup,
and restoring the backup would lose anything written after it. Restore it by hand only if needed (below).

## 4. One-time VPS setup (run by an admin, by hand)

```bash
# 1. dedicated deploy user, no password, no shell login other than the forced command
sudo adduser --disabled-password --gecos "" heya-deploy

# 2. install scripts and config (from a checkout of this repo)
sudo install -o root -g root -m 0755 deploy/heya-deploy.sh     /usr/local/sbin/heya-deploy
sudo install -o root -g root -m 0755 deploy/heya-deploy-ssh.sh /usr/local/bin/heya-deploy-ssh
sudo install -d -o root -g root -m 0755 /etc/heya
sudo install -o root -g root -m 0644 deploy/deploy.conf.example /etc/heya/deploy.conf
sudo nano /etc/heya/deploy.conf     # set APP_USER, PM2_USER, PM2_APP_NAME (pm2 ls), NODE_BIN_DIR (which node)

# 3. sudo rule: only the deploy script, only with a sha
sudo visudo -cf deploy/sudoers.example && \
  sudo install -o root -g root -m 0440 deploy/sudoers.example /etc/sudoers.d/heya-deploy

# 4. key pair for GitHub Actions (on your own machine, not the server)
ssh-keygen -t ed25519 -N "" -C github-actions-heya-deploy -f heya_deploy_key
#    put the PUBLIC key on the server, locked to the forced command:
sudo install -d -o heya-deploy -g heya-deploy -m 700 /home/heya-deploy/.ssh
echo 'command="/usr/local/bin/heya-deploy-ssh",restrict ssh-ed25519 AAAA...your-public-key... github-actions-heya-deploy' | \
  sudo tee /home/heya-deploy/.ssh/authorized_keys
sudo chown heya-deploy:heya-deploy /home/heya-deploy/.ssh/authorized_keys
sudo chmod 600 /home/heya-deploy/.ssh/authorized_keys

# 5. host key for pinning (run from your own machine)
ssh-keyscan -p 22 -t ed25519 <vps-host>     # compare the fingerprint with: sudo ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

If PM2 runs as root, set `PM2_USER=root` (and `APP_USER=root` if root owns `/var/heya/app` and the data).
The deploy user itself never gets general root access: sudo allows exactly one script, and that script
validates its argument.

## 5. GitHub secrets (Settings → Secrets and variables → Actions)

| Secret | Value |
|---|---|
| `VPS_HOST` | VPS hostname or IP |
| `VPS_PORT` | SSH port (optional, default 22) |
| `VPS_DEPLOY_USER` | `heya-deploy` |
| `VPS_SSH_PRIVATE_KEY` | full contents of `heya_deploy_key` (the private key from step 4) |
| `VPS_KNOWN_HOSTS` | output line(s) of `ssh-keyscan` from step 5, after checking the fingerprint |

The job uses the `production` environment, so you can add required reviewers there if you want a manual approval.
No application secrets go to GitHub. `.env` stays only on the server.

`render.yaml` and the Render deploy hook are no longer used by this workflow. If the Render service is
still linked to a repository with auto-deploy, turn that off in Render to avoid two deployments.

## 6. Manual rollback

Code (any previous deploy):

```bash
ls /var/heya/backups/        # pick the backup taken just BEFORE the bad deploy
B=/var/heya/backups/<stamp>
sudo rsync -a --exclude=/.env --exclude='/.env.*' --exclude=/data/ --exclude=/uploads/ \
  --exclude='*.sqlite' --exclude='*.sqlite-*' --exclude='*.db' --exclude=/logs/ --exclude='*.log' \
  --exclude='/ecosystem.config.*' --exclude=/.git/ --exclude=/node_modules/ "$B/app-code/" /var/heya/app/
sudo rsync -a --delete "$B/app-code/node_modules/" /var/heya/app/node_modules/
pm2 reload <name>            # as the PM2 user
curl -fsS http://127.0.0.1:9000/health
```

Database (only if data itself is damaged). This loses writes made after the backup:

```bash
pm2 stop <name>
cp -p /var/heya/data/website_data.sqlite      /var/heya/data/website_data.sqlite.before-restore
cp -p /var/heya/data/website_data.sqlite-wal  /var/heya/data/website_data.sqlite-wal.before-restore 2>/dev/null || true
rm -f /var/heya/data/website_data.sqlite-wal /var/heya/data/website_data.sqlite-shm
cp -p "$B/website_data.sqlite" /var/heya/data/website_data.sqlite
chown <app-user>:<app-group> /var/heya/data/website_data.sqlite
pm2 start <name>
```

Dashboard settings: `cp -p "$B/dashboard-settings.json" /var/heya/data/dashboard-settings.json`.

A one-off manual backup at any time (safe while the app runs, as the app user):

```bash
cd /var/heya/app && node scripts/backup-sqlite.js /var/heya/data/website_data.sqlite /var/heya/backups/manual-$(date +%F-%H%M).sqlite
```
