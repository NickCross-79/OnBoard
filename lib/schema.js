/* Database tables. Raise VERSION when adding to them: that's what makes an
   existing database pick up the additions.

   Column names and types match the original OnBoard app, so
   an existing database keeps working with its accounts and boards intact.
   Every statement only adds what's missing; nothing is changed or dropped. */

const BASE = [
  `CREATE TABLE IF NOT EXISTS users (
    id bigserial PRIMARY KEY,
    name varchar(255) NOT NULL,
    email varchar(255) NOT NULL UNIQUE,
    email_verified_at timestamp(0),
    password varchar(255) NOT NULL,
    remember_token varchar(100),
    created_at timestamp(0),
    updated_at timestamp(0)
  )`,
  `CREATE TABLE IF NOT EXISTS password_reset_tokens (
    email varchar(255) PRIMARY KEY,
    token varchar(255) NOT NULL,
    created_at timestamp(0)
  )`,
  `CREATE TABLE IF NOT EXISTS boards (
    id bigserial PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name varchar(255) NOT NULL,
    description varchar(500),
    created_at timestamp(0),
    updated_at timestamp(0)
  )`,
  `CREATE TABLE IF NOT EXISTS board_members (
    id bigserial PRIMARY KEY,
    board_id bigint NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role varchar(255) NOT NULL DEFAULT 'viewer',
    created_at timestamp(0),
    updated_at timestamp(0),
    UNIQUE (board_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS columns (
    id bigserial PRIMARY KEY,
    board_id bigint NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    name varchar(255) NOT NULL,
    position integer NOT NULL DEFAULT 0,
    created_at timestamp(0),
    updated_at timestamp(0)
  )`,
  `CREATE TABLE IF NOT EXISTS cards (
    id bigserial PRIMARY KEY,
    column_id bigint NOT NULL REFERENCES columns(id) ON DELETE CASCADE,
    title varchar(255) NOT NULL,
    description text,
    position integer NOT NULL DEFAULT 0,
    due_date date,
    assignee_id bigint REFERENCES users(id) ON DELETE SET NULL,
    created_at timestamp(0),
    updated_at timestamp(0)
  )`,
  `CREATE TABLE IF NOT EXISTS card_activity (
    id bigserial PRIMARY KEY,
    board_id bigint NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    card_id bigint REFERENCES cards(id) ON DELETE SET NULL,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    action varchar(255) NOT NULL,
    meta json,
    created_at timestamp(0),
    updated_at timestamp(0)
  )`,
  'CREATE INDEX IF NOT EXISTS onboard_columns_board ON columns (board_id)',
  'CREATE INDEX IF NOT EXISTS onboard_cards_column ON cards (column_id)',
  'CREATE INDEX IF NOT EXISTS onboard_cards_assignee ON cards (assignee_id)',
  'CREATE INDEX IF NOT EXISTS onboard_members_user ON board_members (user_id)',
  'CREATE INDEX IF NOT EXISTS onboard_activity_board ON card_activity (board_id, id DESC)',
  `CREATE TABLE IF NOT EXISTS onboard_presence (
    board_id bigint NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    seen_at timestamptz NOT NULL,
    PRIMARY KEY (board_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS onboard_rate_limits (
    key text PRIMARY KEY,
    hits integer NOT NULL,
    resets_at timestamptz NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS onboard_settings (
    key text PRIMARY KEY,
    value text NOT NULL
  )`,
];

/* Version 2: comments, checklists, labels, priority, archive, inbox, history. */
const V2 = [
  'ALTER TABLE columns ADD COLUMN IF NOT EXISTS archived_at timestamptz',
  'ALTER TABLE cards ADD COLUMN IF NOT EXISTS archived_at timestamptz',
  'ALTER TABLE cards ADD COLUMN IF NOT EXISTS priority varchar(20)',
  `CREATE TABLE IF NOT EXISTS onboard_labels (
    id bigserial PRIMARY KEY,
    board_id bigint NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    name varchar(40) NOT NULL,
    color varchar(20) NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS onboard_labels_board ON onboard_labels (board_id)',
  `CREATE TABLE IF NOT EXISTS onboard_card_labels (
    card_id bigint NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    label_id bigint NOT NULL REFERENCES onboard_labels(id) ON DELETE CASCADE,
    PRIMARY KEY (card_id, label_id)
  )`,
  'CREATE INDEX IF NOT EXISTS onboard_card_labels_label ON onboard_card_labels (label_id)',
  `CREATE TABLE IF NOT EXISTS onboard_checklist (
    id bigserial PRIMARY KEY,
    card_id bigint NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    text varchar(200) NOT NULL,
    done boolean NOT NULL DEFAULT false
  )`,
  'CREATE INDEX IF NOT EXISTS onboard_checklist_card ON onboard_checklist (card_id)',
  `CREATE TABLE IF NOT EXISTS onboard_comments (
    id bigserial PRIMARY KEY,
    card_id bigint NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    user_id bigint REFERENCES users(id) ON DELETE SET NULL,
    body text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    edited_at timestamptz
  )`,
  'CREATE INDEX IF NOT EXISTS onboard_comments_card ON onboard_comments (card_id, id)',
  `CREATE TABLE IF NOT EXISTS onboard_notifications (
    id bigserial PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    board_id bigint NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    card_id bigint REFERENCES cards(id) ON DELETE CASCADE,
    comment_id bigint REFERENCES onboard_comments(id) ON DELETE CASCADE,
    actor_id bigint REFERENCES users(id) ON DELETE CASCADE,
    kind varchar(20) NOT NULL,
    meta jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    read_at timestamptz
  )`,
  'CREATE INDEX IF NOT EXISTS onboard_notifications_user ON onboard_notifications (user_id, id DESC)',
  'CREATE INDEX IF NOT EXISTS onboard_notifications_card ON onboard_notifications (card_id)',
  `CREATE TABLE IF NOT EXISTS onboard_history (
    id bigserial PRIMARY KEY,
    board_id bigint NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    user_id bigint REFERENCES users(id) ON DELETE SET NULL,
    change jsonb NOT NULL,
    at timestamptz NOT NULL DEFAULT now()
  )`,
  'CREATE INDEX IF NOT EXISTS onboard_history_board ON onboard_history (board_id, id)',
];

/* Version 3: promises, client requests, files, planning, rewind, automation. */
const V3 = [
  // Something a client did has no account behind it.
  'ALTER TABLE card_activity ALTER COLUMN user_id DROP NOT NULL',
  `ALTER TABLE cards
    ADD COLUMN IF NOT EXISTS assignment varchar(20),
    ADD COLUMN IF NOT EXISTS asked_by bigint REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS proposal jsonb,
    ADD COLUMN IF NOT EXISTS start_date date,
    ADD COLUMN IF NOT EXISTS repeats varchar(20),
    ADD COLUMN IF NOT EXISTS done_at timestamptz`,
  // Cards already in the last column count as finished when they last changed.
  `UPDATE cards k SET done_at = k.updated_at AT TIME ZONE 'utc' FROM columns c
   WHERE c.id = k.column_id AND k.done_at IS NULL AND c.position > 0 AND c.archived_at IS NULL
     AND c.position = (SELECT max(position) FROM columns z WHERE z.board_id = c.board_id AND z.archived_at IS NULL)`,
  `CREATE TABLE IF NOT EXISTS onboard_date_changes (
    id bigserial PRIMARY KEY,
    card_id bigint NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    user_id bigint REFERENCES users(id) ON DELETE SET NULL,
    from_date date NOT NULL,
    to_date date,
    reason varchar(20),
    note varchar(300),
    at timestamptz NOT NULL DEFAULT now()
  )`,
  'CREATE INDEX IF NOT EXISTS onboard_date_changes_card ON onboard_date_changes (card_id)',
  `CREATE TABLE IF NOT EXISTS onboard_requests (
    id bigserial PRIMARY KEY,
    card_id bigint NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    user_id bigint REFERENCES users(id) ON DELETE SET NULL,
    kind varchar(20) NOT NULL,
    message text NOT NULL,
    client_name varchar(100) NOT NULL,
    client_email varchar(254),
    share_files boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    answered_at timestamptz,
    decision varchar(20),
    answer text,
    cancelled_at timestamptz
  )`,
  'CREATE INDEX IF NOT EXISTS onboard_requests_card ON onboard_requests (card_id)',
  `CREATE TABLE IF NOT EXISTS onboard_files (
    id bigserial PRIMARY KEY,
    card_id bigint NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    user_id bigint REFERENCES users(id) ON DELETE SET NULL,
    request_id bigint REFERENCES onboard_requests(id) ON DELETE SET NULL,
    name varchar(200) NOT NULL,
    type varchar(100) NOT NULL,
    size integer NOT NULL,
    data bytea NOT NULL,
    at timestamptz NOT NULL DEFAULT now()
  )`,
  'CREATE INDEX IF NOT EXISTS onboard_files_card ON onboard_files (card_id)',
  `CREATE TABLE IF NOT EXISTS onboard_prefs (
    user_id bigint PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    email_alerts boolean NOT NULL DEFAULT true,
    email_daily boolean NOT NULL DEFAULT false,
    alerted_at timestamptz,
    calendar_key varchar(64)
  )`,
  'ALTER TABLE onboard_notifications ADD COLUMN IF NOT EXISTS emailed_at timestamptz',
  'UPDATE onboard_notifications SET emailed_at = now() WHERE emailed_at IS NULL', // don't email old news
  `CREATE TABLE IF NOT EXISTS onboard_milestones (
    id bigserial PRIMARY KEY,
    board_id bigint NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    name varchar(80) NOT NULL,
    date date NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS onboard_milestones_board ON onboard_milestones (board_id)',
  'ALTER TABLE cards ADD COLUMN IF NOT EXISTS milestone_id bigint REFERENCES onboard_milestones(id) ON DELETE SET NULL',
  `CREATE TABLE IF NOT EXISTS onboard_blocks (
    card_id bigint NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    blocker_id bigint NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    PRIMARY KEY (card_id, blocker_id)
  )`,
  'CREATE INDEX IF NOT EXISTS onboard_blocks_blocker ON onboard_blocks (blocker_id)',
  `CREATE TABLE IF NOT EXISTS onboard_helpers (
    card_id bigint NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (card_id, user_id)
  )`,
  'CREATE INDEX IF NOT EXISTS onboard_helpers_user ON onboard_helpers (user_id)',
  `CREATE TABLE IF NOT EXISTS onboard_views (
    id bigserial PRIMARY KEY,
    board_id bigint NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name varchar(60) NOT NULL,
    filters jsonb NOT NULL
  )`,
  'ALTER TABLE onboard_presence ADD COLUMN IF NOT EXISTS last_visit timestamptz',
  `CREATE TABLE IF NOT EXISTS onboard_presenting (
    board_id bigint PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    screen jsonb NOT NULL,
    seen_at timestamptz NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS onboard_rules (
    id bigserial PRIMARY KEY,
    board_id bigint NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    event varchar(20) NOT NULL,
    column_id bigint REFERENCES columns(id) ON DELETE CASCADE,
    action varchar(20) NOT NULL,
    target varchar(40)
  )`,
  'CREATE INDEX IF NOT EXISTS onboard_rules_board ON onboard_rules (board_id)',
  `CREATE TABLE IF NOT EXISTS onboard_time (
    id bigserial PRIMARY KEY,
    card_id bigint NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    minutes integer,
    note varchar(200),
    started_at timestamptz NOT NULL DEFAULT now()
  )`,
  'CREATE INDEX IF NOT EXISTS onboard_time_card ON onboard_time (card_id)',
  'CREATE UNIQUE INDEX IF NOT EXISTS onboard_time_running ON onboard_time (user_id) WHERE minutes IS NULL',
  `CREATE TABLE IF NOT EXISTS onboard_forms (
    board_id bigint PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
    column_id bigint REFERENCES columns(id) ON DELETE SET NULL,
    title varchar(120) NOT NULL,
    intro varchar(500),
    open boolean NOT NULL DEFAULT true
  )`,
];

// Client onboarding, and the getting-started list.
const V4 = [
  `CREATE TABLE IF NOT EXISTS onboard_welcomes (
    id bigserial PRIMARY KEY,
    board_id bigint NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    user_id bigint REFERENCES users(id) ON DELETE SET NULL,
    client_name varchar(100) NOT NULL,
    client_email varchar(255),
    intro text,
    remind_days integer NOT NULL DEFAULT 0,
    reminders integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    sent_at timestamptz,
    emailed_at timestamptz,
    finished_at timestamptz,
    starts_on date,
    closed_at timestamptz
  )`,
  'CREATE INDEX IF NOT EXISTS onboard_welcomes_board ON onboard_welcomes (board_id)',
  'ALTER TABLE onboard_requests ADD COLUMN IF NOT EXISTS welcome_id bigint REFERENCES onboard_welcomes(id) ON DELETE SET NULL',
  'ALTER TABLE onboard_requests ADD COLUMN IF NOT EXISTS position integer NOT NULL DEFAULT 0',
  'CREATE INDEX IF NOT EXISTS onboard_requests_welcome ON onboard_requests (welcome_id)',
  'ALTER TABLE cards ADD COLUMN IF NOT EXISTS due_after integer', // days after the project starts
  `CREATE TABLE IF NOT EXISTS onboard_welcome_templates (
    id bigserial PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name varchar(80) NOT NULL,
    content jsonb NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS onboard_welcome_templates_user ON onboard_welcome_templates (user_id)',
  'ALTER TABLE onboard_prefs ADD COLUMN IF NOT EXISTS start_hidden boolean NOT NULL DEFAULT false',
];

// Teammate onboarding: a list of first things to do on each board, and who has done them.
const V5 = [
  `CREATE TABLE IF NOT EXISTS onboard_starters (
    board_id bigint PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
    note varchar(1000),
    items jsonb NOT NULL DEFAULT '[]'
  )`,
  `ALTER TABLE board_members
    ADD COLUMN IF NOT EXISTS caught_up_at timestamptz,
    ADD COLUMN IF NOT EXISTS starter_done jsonb NOT NULL DEFAULT '[]'`,
  'UPDATE board_members SET caught_up_at = now() WHERE caught_up_at IS NULL', // people already on a board aren't new
];

// Who is on Pro. Stripe's test and live modes are kept apart.
const V6 = [
  `CREATE TABLE IF NOT EXISTS onboard_plans (
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    live boolean NOT NULL,
    customer varchar(100),
    status varchar(30),
    period_end timestamptz,
    cancels boolean NOT NULL DEFAULT false,
    trial_ends timestamptz,
    trial_told boolean NOT NULL DEFAULT false,
    PRIMARY KEY (user_id, live)
  )`,
  'CREATE INDEX IF NOT EXISTS onboard_plans_customer ON onboard_plans (customer)',
];

// Google accounts people log in with. `sub` is Google's own id for them.
const V7 = [
  `CREATE TABLE IF NOT EXISTS onboard_google (
    user_id bigint PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    sub varchar(255) NOT NULL UNIQUE,
    email varchar(255) NOT NULL
  )`,
];

export const VERSION = 7;
export const SCHEMA = [...BASE, ...V2, ...V3, ...V4, ...V5, ...V6, ...V7];
export { BASE }; // for testing upgrades
