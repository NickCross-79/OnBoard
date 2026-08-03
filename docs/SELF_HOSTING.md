# Self-hosting OnBoard

OnBoard is fully self-hostable. Everything the hosted service does — real-time
card moves, presence avatars, the live activity feed — runs on your own
hardware with no third-party services and no API keys, because the websocket
server ([Laravel Reverb](https://reverb.laravel.com)) ships with the app.

There are two paths below. Start with the **quick start** to try it; use the
**production setup** when you want it reachable at a domain over HTTPS.

---

## Requirements

- **PHP 8.2+** with the `pdo_sqlite` and `pcntl` extensions
  (`pcntl` is required by Reverb — check with `php -m | grep pcntl`)
- **Composer**
- **Node 18+** and npm (only to build the frontend assets)

That's it. No Docker, no Redis, no external database required.

---

## Quick start

Gets you a working instance on `localhost` in about five minutes.

```bash
git clone https://github.com/NickCross-79/OnBoard.git
cd OnBoard

composer install
cp .env.example .env
php artisan key:generate
touch database/database.sqlite
php artisan migrate

npm install
npm run build
```

The shipped `.env.example` already defaults to the self-hosted stack —
SQLite for the database, Reverb for websockets — so there is nothing to edit
to get started.

Want the demo boards and users to poke at? Run `php artisan migrate --seed`
instead of `php artisan migrate`. That creates four accounts
(`alice@example.com`, `ben@example.com`, `carol@example.com`,
`devon@example.com`, password `password`) across two populated boards. Skip
`--seed` for a clean instance you'll register real accounts on.

Then start the two processes, in separate terminals:

```bash
php artisan serve          # the app, on http://localhost:8000
php artisan reverb:start   # the websocket server, on :8080
```

Open http://localhost:8000. To see the real-time sync, open a board in two
browser windows (one incognito), log in as two different users, and drag a
card in one — it moves in the other instantly.

---

## Production setup

For a real server with a domain and HTTPS. The example assumes Ubuntu with
nginx and PHP-FPM, and that the app lives at `/var/www/onboard`.

### 1. Install the app

Same as the quick start, minus `artisan serve`, plus production optimizations:

```bash
cd /var/www/onboard
composer install --no-dev --optimize-autoloader
npm ci && npm run build
php artisan migrate --force
```

Make sure the web server user owns the writable paths:

```bash
chown -R www-data:www-data storage bootstrap/cache database
```

### 2. Configure `.env`

```env
APP_ENV=production
APP_DEBUG=false
APP_URL=https://onboard.example.com

DB_CONNECTION=sqlite

BROADCAST_CONNECTION=reverb
QUEUE_CONNECTION=sync

# Generate your own — do NOT ship the example values.
REVERB_APP_ID=<random>
REVERB_APP_KEY=<random>
REVERB_APP_SECRET=<random>

# What the BROWSER connects to. Because the page is served over HTTPS,
# browsers require a secure websocket (wss://), which the nginx config
# below provides by proxying :443 through to Reverb on localhost:8080.
REVERB_HOST=onboard.example.com
REVERB_PORT=443
REVERB_SCHEME=https

VITE_REVERB_APP_KEY="${REVERB_APP_KEY}"
VITE_REVERB_HOST="${REVERB_HOST}"
VITE_REVERB_PORT="${REVERB_PORT}"
VITE_REVERB_SCHEME="${REVERB_SCHEME}"
```

Generate the three Reverb secrets with something like
`head -c 24 /dev/urandom | base64 | tr -d '/+='`.

> **Important:** the `VITE_*` values are compiled into the JavaScript bundle
> at build time, not read at runtime. Any time you change one, you must
> re-run `npm run build` or the browser will keep using the old value.

Then cache the config:

```bash
php artisan config:cache
php artisan route:cache
php artisan view:cache
```

(Re-run these after any future `.env` change — a cached config ignores the file.)

### 3. nginx + TLS

Copy [`deploy/nginx.conf.example`](../deploy/nginx.conf.example) to
`/etc/nginx/sites-available/onboard`, edit the placeholders marked at the top
of the file (domain, root path, PHP-FPM socket), then:

```bash
ln -s /etc/nginx/sites-available/onboard /etc/nginx/sites-enabled/
nginx -t          # always check the syntax before reloading
systemctl reload nginx
```

Add HTTPS with certbot (free):

```bash
apt install certbot python3-certbot-nginx
certbot --nginx -d onboard.example.com
```

The config includes a `location /app` block that proxies websocket
connections through to Reverb. This is what lets browsers reach the
websocket server over `wss://` on port 443 — without it, the board loads but
never updates in real time.

Laravel is already configured to trust proxy headers (see
`bootstrap/app.php`), so it will correctly detect HTTPS behind nginx and
generate `https://` URLs.

### 4. Keep Reverb running

Reverb is a long-running process; if it stops, real-time updates stop with
it (the app keeps working, it just stops syncing live). Run it under systemd
so it restarts automatically.

Copy [`deploy/reverb.service.example`](../deploy/reverb.service.example) to
`/etc/systemd/system/reverb.service`, edit the paths, then:

```bash
systemctl daemon-reload
systemctl enable --now reverb
systemctl status reverb
```

### 5. Verify it works

1. Visit your domain — you should get the landing page over HTTPS.
2. Register an account and create a board.
3. Open that board in two browsers logged in as two different users. Drag a
   card. If it moves in both windows, websockets are working end to end.

If the board loads but nothing syncs, the websocket connection is the thing
to check: open the browser console and look for a failed connection to
`wss://yourdomain/app/...`. That points at either the nginx `/app` block or
Reverb not running (`systemctl status reverb`).

---

## Operating it

### Backups

With SQLite, your entire database is one file. A nightly copy is a
legitimate backup strategy at team scale:

```bash
0 3 * * * sqlite3 /var/www/onboard/database/database.sqlite ".backup '/var/backups/onboard-$(date +\%F).sqlite'"
```

Use `.backup` rather than `cp` — it's safe to run while the app is live.

### Using Postgres or MySQL instead

SQLite is genuinely fine for a team, but if you'd rather use a database
server, just switch the `DB_*` values in `.env` and re-run
`php artisan migrate --force`. Postgres compatibility is covered by the test
suite, which is run against both SQLite and Postgres.

### Upgrading

```bash
cd /var/www/onboard
git pull
composer install --no-dev --optimize-autoloader
npm ci && npm run build
php artisan migrate --force
php artisan config:cache && php artisan route:cache && php artisan view:cache
systemctl restart reverb
```

### Running the tests

```bash
php artisan test
```

Tests use the `log` broadcast driver, so Reverb doesn't need to be running.

---

## A note on the sample configs

The files in [`deploy/`](../deploy/) are working templates based on the
standard Laravel + Reverb deployment pattern, but they were written without
a live nginx/systemd host to validate them against — so treat them as a
starting point, not gospel. Run `nginx -t` before reloading nginx, and
`systemctl status reverb` after enabling the service, and you'll catch any
typo or path mismatch immediately.

The application itself is verified: the full test suite passes against both
SQLite and Postgres, and the real-time layer has been exercised end to end
with two live browser sessions.
