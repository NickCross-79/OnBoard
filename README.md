# OnBoard

Project management that gets new people up to speed: teammates who join partway
through, and new clients. A public site at `/`, and a dashboard at `/dashboard`
for people with an account.

It's plain HTML, CSS and JavaScript with one Vercel Function and a Postgres
database. There's no build step.

| Path | What it is |
| --- | --- |
| `public/index.html`, `pricing.html`, `style.css`, `main.js` | Public site |
| `public/dashboard.html`, `dashboard/` | Dashboard (also serves `/login`, `/signup` and `/reset-password`) |
| `public/request.html`, `welcome.html`, `form.html`, `guest.js` | Pages for people without an account: a client's reply, a new client's onboarding, and a board's intake form |
| `api/app/[resource].js` | The API. Every route is listed at the top of the file |
| `public/privacy.html`, `terms.html` | Privacy policy and terms. Keep them true: update them when what's stored, how long, or who handles it changes |
| `public/theme.js` | Light and dark mode, shared by both |
| `lib/` | Accounts (`auth`), signing in with Google (`google`), boards and cards (`boards`, `cards`), inbox and search (`inbox`), accepting cards and moving dates (`promises`), client requests (`requests`), client onboarding (`welcome`), catching up new teammates (`catchup`), files, milestones and blockers (`plan`), automations (`rules`), Rewind and forecasts (`insight`), time, import, export, forms and calendars (`connect`), emails (`alerts`), plans and limits (`billing`), payments (`stripe`), and what every change goes through (`core`) |
| `scripts/dev-server.js` | Local server |

## Run it locally

Requires Node 22.

```bash
npm install
npm run dev    # http://localhost:3000, with demo boards in a temporary database
npm test
```

Log in as `alice@example.com` or `ben@example.com` with the password `password`.
Devon (`devon@example.com`) has a client in the middle of onboarding,
and has just joined Alice's Product Launch board.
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
| `RESEND_API_KEY`, `EMAIL_FROM` | Optional. Email through [Resend](https://resend.com): password resets, inbox alerts, the morning summary and client requests. Without both, "Forgot your password?" is hidden and no email is sent. |
| `EMAIL_DAILY_LIMIT` | Optional. The most alert emails to send in a day. Defaults to 80, to stay under Resend's free limit. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional. Shows "Continue with Google". Make a **Web application** client in Google Cloud, with `/api/app/google-callback` on your site as an authorized redirect URI. Without both, the button is hidden. |
| `STRIPE_SECRET_KEY` | Optional. Turns on the Free and Pro plans, paid through [Stripe](https://stripe.com). Without it there are no plans or limits, and everyone has everything. See [Plans](#plans). |
| `STRIPE_WEBHOOK_SECRET` | Needed with a live key. Proves that a message about a plan came from Stripe. |
| `STRIPE_TAX` | Optional. `on` has Stripe work out and add tax. Set up Stripe Tax first. |
| `SITE_URL` | Optional. Public address used in emails, client links, forms and calendars. Defaults to the Vercel production domain. |

Preview deployments use whichever database their `DATABASE_URL` points to. Set
the variable for Production only if previews shouldn't touch real data.

## Plans

Everything on a board follows its owner's plan. Limits and prices are at the top of `lib/billing.js`; change `public/pricing.html` and the terms with them.

1. In Stripe, copy a secret key (`sk_test_...` for a sandbox, `sk_live_...` for real payments) into `STRIPE_SECRET_KEY`. The product, prices and plan page are made in Stripe the first time they're needed.
2. Under **Workbench → Webhooks**, add the address `/api/app/stripe` on your site for `checkout.session.completed` and every `customer.subscription.*` event. Put its signing secret in `STRIPE_WEBHOOK_SECRET`.

Test and live plans are kept apart, so nothing from testing carries over. People who signed up before plans were turned on keep everything for 30 days, counted separately for test and live.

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

## Clients and links

Client requests, intake forms and calendars work without an account. Their
addresses contain a signed key, so anyone with the address can use it. A
request takes one reply. Closing it stops its address working.

An onboarding is one address for a list of steps. Each step is a card with a
client request on it. When the last step is done, the board's other cards get
their due dates, counted from the start date. Reminder emails go out with the
daily job, at most five per client, and only while something is left to do.

Files are kept in the database: 4 MB each, and 100 MB across the boards one
person owns.

## The sample project

`/sample` gives a visitor their own copy of a project, without an account.
They're Devon, who has just joined. Copies close after 24 hours and are
deleted by the next copy or the daily job. Nothing in one can send email,
store files or add real people (`NOT_IN_SAMPLE` in the API, and the checks for
`sample.invalid`).

The copy comes from `lib/sample-data.js`. After changing
`scripts/demo-data.js` or the tables, run `npm run build-sample`. A test fails
if you forget.

## The daily job

Vercel calls `/api/app/daily` once a day (see `vercel.json`). It sends the
morning summary to people who asked for it, and any alerts still waiting. It
also clears old samples, rate limits and password reset records. Emails go out at most once a day, however often the address is called.

## The forecast

`lib/insight.js` picks random days from the board's last 8 weeks and counts how
long the open cards would take at that pace, 2,000 times over. It shows the
date half of those runs met, and the date 85% did. It needs a week of history
and 5 finished cards.

## Permissions

Checked in `lib/core.js` on every request.

| | Viewer | Editor | Owner |
| --- | --- | --- | --- |
| See the board and its history | Yes | Yes | Yes |
| Change cards, columns, labels and board details | | Yes | Yes |
| Accept or decline a card you're assigned | Yes | Yes | Yes |
| Comment, and edit or delete your own comments | | Yes | Yes |
| Files, client requests, time, milestones, automations and the intake form | | Yes | Yes |
| Delete anyone's comments | | | Yes |
| Manage members, delete the board | | | Yes |
