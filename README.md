# OnBoard

A self-hostable, real-time collaborative Kanban board built with Laravel 11 and
Laravel Reverb. Drag a card in one browser window and watch it move in every
other member's window instantly — with **zero paid third-party services**.
Everything (websockets, database, auth) runs locally.

## Stack

| Concern        | Choice                                             |
| -------------- | -------------------------------------------------- |
| Framework      | Laravel 11 (PHP 8.2+)                              |
| Realtime       | Laravel Reverb (self-hosted websockets)            |
| Frontend       | Blade + Alpine.js, Laravel Echo, SortableJS        |
| Database       | SQLite (single file, no server)                    |
| Auth           | Laravel Breeze (session auth)                      |
| Styling        | Tailwind CSS via Vite                              |

## Setup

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

Then run the app — three processes, no external services:

```bash
php artisan serve          # http://localhost:8000
php artisan reverb:start   # websocket server on :8080
npm run dev                # optional: Vite HMR while developing
```

If you built assets with `npm run build`, the third process is optional.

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
