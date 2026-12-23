# OnBoard

Shared kanban boards that stay in sync. A public site at `/`, and a dashboard
at `/dashboard` for people with an account.

It's plain HTML, CSS and JavaScript with one Vercel Function and a Postgres
database. There's no build step.

| Path | What it is |
| --- | --- |
| `public/index.html`, `style.css`, `main.js` | Public site |
| `public/dashboard.html`, `dashboard/` | Dashboard (also serves `/login`, `/signup` and `/reset-password`) |
| `api/app/[resource].js` | The API. Every route is listed at the top of the file |
| `public/theme.js` | Light and dark mode, shared by both |
| `lib/` | Accounts (`auth`), boards and cards (`boards`, `cards`), inbox and search (`inbox`), and what every change goes through (`core`) |
| `scripts/dev-server.js` | Local server |

## Run it locally

Requires Node 22.

```bash
npm install
npm run dev    # http://localhost:3000, with demo boards in a temporary database
npm test
```

Log in as `alice@example.com` or `ben@example.com` with the password `password`.
Demo accounts exist only in the temporary local database.

## Deploy on Vercel

1. In Vercel, choose **Add New → Project** and import this repository. Leave the build settings as they are.
2. Give it a database:
   - **Keep the accounts and boards from the old Render app:** under **Settings → Environment Variables**, add `DATABASE_URL` with that Neon database's connection string.
   - **Start fresh:** under **Storage**, create a **Neon** database and connect it to the project. This sets `DATABASE_URL` for you.
3. Redeploy.

Tables are created on first use. When a new version needs more, they're added
the first time it runs. Nothing is ever dropped or rewritten, so the version
before it keeps working too. See `lib/schema.js`.

| Variable | What it's for |
| --- | --- |
| `DATABASE_URL` | **Required.** Postgres connection string. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Optional. Password reset emails through [Resend](https://resend.com). Without both, the "Forgot your password?" link is hidden. |
| `SITE_URL` | Optional. Public address used in those emails. Defaults to the Vercel production domain. |

Preview deployments use whichever database their `DATABASE_URL` points to. Set
the variable for Production only if previews shouldn't touch real data.

## How it stays in sync

While a board is on screen, the dashboard asks for changes every 2 seconds if
someone else is there or something changed in the last minute, and every
8 seconds otherwise. It stops while the tab is hidden. If nothing is new, the
reply is only a version number and who's online.

## History

Activity (`card_activity`) is the readable list people see. `onboard_history`
is the complete record: every value each edit changed, starting from a copy of
the whole board. `applyChange` in `lib/core.js` replays it. Any change made
through `edit()` is recorded without extra code. Comments aren't part of it.

## Permissions

Checked in `lib/core.js` on every request.

| | Viewer | Editor | Owner |
| --- | --- | --- | --- |
| See the board and its history | Yes | Yes | Yes |
| Change cards, columns, labels and board details | | Yes | Yes |
| Comment, and edit or delete your own comments | | Yes | Yes |
| Delete anyone's comments | | | Yes |
| Manage members, delete the board | | | Yes |
