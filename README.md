# OnBoard

A real-time collaborative Kanban board built with Laravel 11 and Laravel
Reverb. Drag a card in one browser window and watch it move in every other
member's window instantly — plus live presence avatars, a streaming activity
feed, and per-board roles.

## Two ways to use OnBoard

**1. Hosted — nothing to run** → **[onboard-m9ma.onrender.com](https://onboard-m9ma.onrender.com)**

Sign up and start a board. Free, no credit card, no installation.

**2. Self-hosted — your server, your data** → **[Self-hosting guide](docs/SELF_HOSTING.md)**

Run the whole thing on your own infrastructure. The websocket server ships
with the app ([Laravel Reverb](https://reverb.laravel.com)), so there are no
third-party services and no API keys — nothing leaves your machines. The
[quick start](#quick-start) below gets you running locally in a few minutes;
the guide covers a production server with a domain, HTTPS, and systemd.

## Stack

| Concern        | Choice                                             |
| -------------- | -------------------------------------------------- |
| Framework      | Laravel 11 (PHP 8.2+)                              |
| Realtime       | Laravel Reverb (self-hosted websockets)            |
| Frontend       | Blade + Alpine.js, Laravel Echo, SortableJS        |
| Database       | SQLite (single file, no server)                    |
| Auth           | Laravel Breeze (session auth)                      |
| Styling        | Tailwind CSS via Vite                              |

## Quick start

Works as both the local development setup and the first step of self-hosting.

Requirements: PHP 8.2+ (with `pdo_sqlite` and `pcntl`), Composer, Node 18+.

```bash
composer install
cp .env.example .env
php artisan key:generate
touch database/database.sqlite
php artisan migrate --seed
npm install
npm run build
```

`.env.example` already defaults to the self-hosted stack (SQLite + Reverb),
so there's nothing to configure to get going. Drop `--seed` if you want a
clean instance instead of the demo data.

Then run the app — no external services:

```bash
php artisan serve          # http://localhost:8000
php artisan reverb:start   # websocket server on :8080
npm run dev                # optional: Vite HMR while developing
```

If you built assets with `npm run build`, the third process is optional.

Putting this on a real server with a domain? See the
**[self-hosting guide](docs/SELF_HOSTING.md)** for nginx, HTTPS, and keeping
Reverb alive under systemd.

## Demo it

The seeder creates two boards and four users (password for all: `password`):

| User               | Product Launch | Website Redesign |
| ------------------ | -------------- | ---------------- |
| alice@example.com  | owner          | editor           |
| ben@example.com    | editor         | owner            |
| carol@example.com  | editor         | —                |
| devon@example.com  | viewer         | editor           |

1. Open two browser windows side by side (one of them incognito).
2. Log in as **alice@example.com** in one and **ben@example.com** in the other.
3. Open **Product Launch** in both.
4. Drag a card between columns in either window — it moves instantly in the
   other, the activity feed ("Show activity") logs it live in both, and the
   header shows who's currently viewing via the green-dotted presence avatars.
5. Add/edit/delete cards and columns, or add members from board **Settings** —
   all of it syncs live. Log in as **devon** to see the read-only viewer role.

## Architecture

### Data model

`users` ─┬─ owns ──> `boards` ──> `columns` ──> `cards` (position-ordered)
         └─ `board_members` pivot (role: owner / editor / viewer)
`card_activity` — per-board audit log powering the activity feed.

### Authorization

All permission checks live in `app/Policies/BoardPolicy.php` (view, update,
delete, `manageCards`, `manageMembers`). Controllers and Form Requests call
the policy — no hand-rolled checks. Columns and cards delegate to their
board's policy.

### Drag-and-drop & ordering

SortableJS moves the DOM node immediately (optimistic UI), then
`PATCH /cards/{card}/move` persists it. `app/Services/CardMover.php` re-indexes
every affected column to contiguous integer positions (0..n) inside a
transaction — no float positions. The response returns the authoritative
order, which the client reconciles against; on error it re-syncs from
`GET /boards/{board}/state`.

### Realtime

Events in `app/Events/` extend `BoardEvent` (`ShouldBroadcast`) and broadcast
on the **private channel** `board.{id}`: `CardMoved`, `CardCreated`,
`CardUpdated`, `CardDeleted`, `ColumnCreated/Updated/Deleted`,
`ActivityLogged`. Channel authorization in `routes/channels.php` requires
board membership; presence for "who's viewing" uses `board.{id}.presence`.
Mutating events use `toOthers()` so the acting client isn't double-applied.
Card/column create & update events carry server-rendered HTML (editor and
viewer variants) so the Blade partials stay the single source of markup.

The queue runs with the `sync` driver, so broadcasts fire during the request —
no queue worker needed for the demo.

### Tests

```bash
php artisan test
```

Feature tests cover the authorization matrix (owner / editor / viewer /
non-member), board & card CRUD, and the move endpoint's re-indexing
invariants. Tests broadcast to the `log` driver, so no Reverb server is
needed to run them.

> Note: Laravel 11 receives security fixes but `composer audit` reports
> advisories fixed only in Laravel 12. For internet-facing production use,
> plan an upgrade to Laravel 12.

## Run your own hosted instance for $0

A third option, in between the two above: if you want your own always-online
instance but *don't* want a server to maintain, the app can run entirely on
free cloud tiers. This is exactly how the hosted service at
[onboard-m9ma.onrender.com](https://onboard-m9ma.onrender.com) runs.

Prefer to own the whole stack instead? Use the
[self-hosting guide](docs/SELF_HOSTING.md) — that keeps websockets in-house
via Reverb, whereas this path hands them to Pusher's free tier so there's no
long-running process of yours to babysit.

Swap in three free-tier services — the app already supports this via config,
no code changes needed:

| Concern    | Local dev            | Free hosted deploy            |
| ---------- | --------------------- | ------------------------------ |
| Hosting    | `php artisan serve`   | [Render](https://render.com) free Web Service (Docker) |
| Database   | SQLite file           | [Neon](https://neon.tech) free Postgres (permanent, no card) |
| Realtime   | self-hosted Reverb    | [Pusher](https://pusher.com) free Channels sandbox |

This trades "always instant" for "always $0": Render's free tier spins a
service down after 15 minutes with no visitors and takes about a minute to
wake back up on the next request; Neon's compute pauses similarly and wakes
in a few seconds. Fine for a portfolio demo, not for something latency-sensitive.

### 1. Create the two external services (5 minutes)

- **Neon**: create a project, then copy the host, database name, username,
  and password from its connection details (or the full connection string).
  **Use the "direct" (non-pooled) connection, not the pooled one** — the
  pooled hostname has `-pooler` in it and runs PgBouncer in transaction
  mode, which breaks Laravel's migrations (they need session state to
  persist across statements, which a transaction-mode pooler doesn't
  support). At this traffic level there's no benefit to pooling anyway, so
  just use the direct host everywhere (`DB_HOST` without `-pooler`).
- **Pusher**: create a Channels app, then copy the App ID, Key, Secret, and
  Cluster from its dashboard.

### 2. Deploy to Render

1. Push this repo to your own GitHub account.
2. In Render, "New +" → "Blueprint", point it at your fork — it will read
   `render.yaml` and create the web service from the included `Dockerfile`.
3. Render will prompt for the env vars marked `sync: false` in `render.yaml`.
   Fill them in from step 1, plus:
   - `APP_KEY` — generate locally with `php artisan key:generate --show`
   - `APP_URL` — your Render URL (or custom domain), e.g. `https://onboard.onrender.com`
4. Deploy. On each deploy, `scripts/00-laravel-deploy.sh` runs automatically
   (via the base image's `RUN_SCRIPTS=1`) to install dependencies, cache
   config/routes/views, and run `php artisan migrate --force`.

That's it — no `reverb:start` process, no queue worker, no server to patch.
`resources/js/echo.js` picks Pusher over Reverb automatically based on the
`VITE_BROADCASTER` env var, and `config/database.php`'s `pgsql` connection
picks up `DB_SSLMODE=require` for Neon — everything else in the app
(events, channels, policies, activity feed) is unchanged from local dev.

> Verified end-to-end: migrations, the demo seeder, and the full test suite
> all pass against a real Postgres database, including the
> `CardMover` re-indexing query (which needed one portability fix — SQLite
> is loose about the types in a `CASE` expression, Postgres is not). The
> Docker image itself (`Dockerfile` + `render.yaml`) is built from Render's
> own documented Laravel deployment pattern but hasn't been test-deployed
> to a live Render account — sandbox constraints here don't allow running
> the Docker daemon. Sanity-check the first deploy before relying on it.
