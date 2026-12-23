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
| `lib/` | Accounts, boards, database and email |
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

Tables are created on first use. On an existing database, only missing tables
and indexes are added, and old passwords keep working.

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

## Permissions

Checked in `lib/boards.js` on every request.

| | Viewer | Editor | Owner |
| --- | --- | --- | --- |
| See the board and its history | Yes | Yes | Yes |
| Change cards, columns and board details | | Yes | Yes |
| Manage members, delete the board | | | Yes |
