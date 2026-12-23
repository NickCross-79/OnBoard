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

export const VERSION = 2;
export const SCHEMA = [...BASE, ...V2];
export { BASE }; // for testing upgrades
