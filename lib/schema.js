/* Database tables. Column names and types match the original OnBoard app, so
   an existing database keeps working with its accounts and boards intact.
   Every statement only adds what's missing; nothing is changed or dropped. */

export const SCHEMA = [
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
  // New in this version.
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
  // Created last: its presence means every statement above has run.
  `CREATE TABLE IF NOT EXISTS onboard_settings (
    key text PRIMARY KEY,
    value text NOT NULL
  )`,
];
