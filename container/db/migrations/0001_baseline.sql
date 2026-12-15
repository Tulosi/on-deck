-- On Deck self-host database, baseline (Stage 2b of docs/SELFHOST-PLAN.md).
-- The end state of the hosted app's 63 Postgres migrations (supabase/migrations), as one SQLite schema. Nothing
-- is backfilled: a self-hosted server starts empty, and hosted data comes over through Settings > Your data.
--
-- Type conventions (the driver in Stage 2c reads these back from PRAGMA table_info, see container/db/schema.ts):
--   BOOL_INT   0 or 1; the driver turns it into true / false
--   JSON_TEXT  JSON text (objects, arrays, and Postgres text[] / timestamptz[] columns as JSON arrays)
--   TEXT       ids (UUID v4 text), enums (CHECKed), and timestamps
-- Timestamps are ISO-8601 UTC text in the same shape as JavaScript's toISOString() ("2026-12-15T19:43:03.123Z"),
-- so they compare correctly as text, exactly like the Postgres timestamptz values the app already handles.
--
-- Deliberately NOT here (done in code, listed in docs/SELFHOST-PLAN.md so none is lost):
--   history logging (log_history), role / password-flag guards, clearing the password flag on a password change,
--   people_title_counts / end_sessions / transfer_ownership, get_shared_list / get_share_info (queries in the
--   driver), the jobs schema (pg_cron, pg_net) and the key-shop trigger (Stage 3 scheduler), sessions and reset
--   tokens (migration 0002, Stage 2d), and Row Level Security (per-operation checks in the container's API).

-- ─── Accounts ─────────────────────────────────────────────────────────────

CREATE TABLE users (
  id            TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE profiles (
  user_id             TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name        TEXT,
  country_code        TEXT NOT NULL DEFAULT 'US',
  currency            TEXT NOT NULL DEFAULT 'USD',
  seerr_url           TEXT,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  streaming_services  JSON_TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(streaming_services)),
  card_chips          JSON_TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(card_chips)),
  steam_id            TEXT,
  steam_name          TEXT,
  steam_sync          BOOL_INT NOT NULL DEFAULT 0 CHECK (steam_sync IN (0, 1)),
  steam_seen_appids   JSON_TEXT CHECK (steam_seen_appids IS NULL OR json_valid(steam_seen_appids)),
  gog_username        TEXT,
  gog_sync            BOOL_INT NOT NULL DEFAULT 0 CHECK (gog_sync IN (0, 1)),
  gog_seen_ids        JSON_TEXT CHECK (gog_seen_ids IS NULL OR json_valid(gog_seen_ids)),
  timezone            TEXT,
  daily_checked_at    TEXT,
  alert_settings      JSON_TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(alert_settings)),
  last_seen_home_at   TEXT,
  nav_layout          JSON_TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(nav_layout)),
  plex_synced_at      TEXT,
  jellyfin_synced_at  TEXT,
  steam_synced_at     TEXT,
  gog_synced_at       TEXT,
  new_dismissed       JSON_TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(new_dismissed)),
  home_dismissed      JSON_TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(home_dismissed)),
  role                TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'people_manager', 'member')),
  must_change_password BOOL_INT NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1)),
  password_problem    TEXT CHECK (password_problem IS NULL OR length(password_problem) <= 300),
  onboarding          JSON_TEXT CHECK (onboarding IS NULL OR json_valid(onboarding))
);
CREATE UNIQUE INDEX profiles_one_owner ON profiles (role) WHERE role = 'owner';

-- A profile for every new account (hosted: handle_new_user). The first account on a server is its owner.
CREATE TRIGGER users_create_profile AFTER INSERT ON users
BEGIN
  INSERT INTO profiles (user_id, display_name, role)
  VALUES (
    NEW.id,
    CASE WHEN instr(NEW.email, '@') > 1 THEN substr(NEW.email, 1, instr(NEW.email, '@') - 1) ELSE NEW.email END,
    CASE WHEN EXISTS (SELECT 1 FROM profiles WHERE role = 'owner') THEN 'member' ELSE 'owner' END
  );
END;

CREATE TRIGGER profiles_touch AFTER UPDATE ON profiles
  WHEN NEW.updated_at IS OLD.updated_at
BEGIN
  UPDATE profiles SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE user_id = NEW.user_id;
END;

-- Service links. The tokens and keys themselves are in user_secrets (hosted: the Supabase vault).
CREATE TABLE user_integrations (
  user_id                TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  plex_username          TEXT,
  linked_at              TEXT,
  jellyfin_url           TEXT,
  jellyfin_user_id       TEXT,
  jellyfin_username      TEXT,
  jellyfin_server_id     TEXT,
  jellyfin_server_name   TEXT,
  jellyfin_seerr_url     TEXT,
  jellyfin_seerr_user    INTEGER,
  jellyfin_seerr_user_name TEXT,
  jellyfin_product       TEXT NOT NULL DEFAULT 'jellyfin' CHECK (jellyfin_product IN ('jellyfin', 'emby'))
);

-- Per-person secrets (plex_token, jellyfin_token, jellyfin_seerr_key), encrypted with APP_SECRET (AES-256-GCM,
-- the same scheme as app_secrets and supabase/functions/_shared/admin/crypto.ts).
CREATE TABLE user_secrets (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL CHECK (name IN ('plex_token', 'jellyfin_token', 'jellyfin_seerr_key')),
  ciphertext TEXT NOT NULL,
  iv         TEXT NOT NULL,
  saved_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, name)
);

-- ─── Titles and the library ───────────────────────────────────────────────

CREATE TABLE titles (
  id            TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  media_type    TEXT NOT NULL CHECK (media_type IN ('movie', 'tv', 'game', 'book')),
  source        TEXT NOT NULL,
  source_id     TEXT NOT NULL,
  title         TEXT NOT NULL,
  year          INTEGER,
  cover_url     TEXT,
  backdrop_url  TEXT,
  genres        JSON_TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(genres)),
  external_ids  JSON_TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(external_ids)),
  ratings       JSON_TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(ratings)),
  metadata      JSON_TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata)),
  release_date  TEXT,
  refreshed_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  release_seen  JSON_TEXT CHECK (release_seen IS NULL OR json_valid(release_seen)),
  release_dates JSON_TEXT CHECK (release_dates IS NULL OR json_valid(release_dates)),
  UNIQUE (media_type, source, source_id)
);

CREATE TABLE user_items (
  id                     TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  user_id                TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title_id               TEXT NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  owned                  BOOL_INT NOT NULL DEFAULT 0 CHECK (owned IN (0, 1)),
  progress               TEXT NOT NULL DEFAULT 'wanted' CHECK (progress IN ('wanted', 'in_progress', 'caught_up', 'stalled', 'completed', 'dropped')),
  verdict                TEXT CHECK (verdict IN ('liked', 'disliked')),
  favourite              BOOL_INT NOT NULL DEFAULT 0 CHECK (favourite IN (0, 1)),
  priority               TEXT CHECK (priority IN ('high', 'medium', 'low')),
  notes                  TEXT,
  current_season         INTEGER,
  current_episode        INTEGER,
  started_at             TEXT,
  completed_at           TEXT,
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  plex_sync              BOOL_INT NOT NULL DEFAULT 1 CHECK (plex_sync IN (0, 1)),
  season_overrides       JSON_TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(season_overrides)),
  episode_overrides      JSON_TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(episode_overrides)),
  owned_locked           BOOL_INT NOT NULL DEFAULT 0 CHECK (owned_locked IN (0, 1)),
  progress_locked        BOOL_INT NOT NULL DEFAULT 0 CHECK (progress_locked IN (0, 1)),
  steam_playtime_minutes INTEGER,
  steam_last_played      TEXT,
  gog_playtime_minutes   INTEGER,
  gog_last_played        TEXT,
  notify                 BOOL_INT NOT NULL DEFAULT 1 CHECK (notify IN (0, 1)),
  rating_skipped         JSON_TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(rating_skipped)),
  plex_checked_at        TEXT,
  stalled_at             TEXT,
  archived_at            TEXT,
  last_activity_at       TEXT,
  snoozed_until          TEXT,
  past_completions       JSON_TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(past_completions)),
  watch_source           TEXT CHECK (watch_source IN ('plex', 'jellyfin', 'steam', 'gog')),
  plex_server            TEXT,
  reading                JSON_TEXT CHECK (reading IS NULL OR json_valid(reading)),
  UNIQUE (user_id, title_id)
);
CREATE INDEX user_items_user_idx ON user_items (user_id, progress);

CREATE TRIGGER user_items_touch AFTER UPDATE ON user_items
  WHEN NEW.updated_at IS OLD.updated_at
BEGIN
  UPDATE user_items SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;

-- Last activity (hosted: stamp_last_activity, final version). New rows start at now unless given a time. A change
-- to progress / season / episode / episode overrides stamps now, unless the same write set last_activity_at or
-- plex_checked_at (a Plex sync). Steam and GOG last-played times can only move it later.
CREATE TRIGGER user_items_last_activity_insert AFTER INSERT ON user_items
BEGIN
  UPDATE user_items SET last_activity_at = (
    SELECT CASE
      WHEN NEW.gog_last_played IS NOT NULL AND (b IS NULL OR NEW.gog_last_played > b) THEN NEW.gog_last_played
      ELSE b END
    FROM (
      SELECT CASE
        WHEN NEW.steam_last_played IS NOT NULL AND (a IS NULL OR NEW.steam_last_played > a) THEN NEW.steam_last_played
        ELSE a END AS b
      FROM (SELECT coalesce(NEW.last_activity_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) AS a)
    )
  ) WHERE id = NEW.id;
END;

CREATE TRIGGER user_items_last_activity_update AFTER UPDATE ON user_items
BEGIN
  UPDATE user_items SET last_activity_at = (
    SELECT CASE
      WHEN NEW.gog_last_played IS NOT NULL AND (b IS NULL OR NEW.gog_last_played > b) THEN NEW.gog_last_played
      ELSE b END
    FROM (
      SELECT CASE
        WHEN NEW.steam_last_played IS NOT NULL AND (a IS NULL OR NEW.steam_last_played > a) THEN NEW.steam_last_played
        ELSE a END AS b
      FROM (
        SELECT CASE
          WHEN NEW.last_activity_at IS OLD.last_activity_at
            AND NEW.plex_checked_at IS OLD.plex_checked_at
            AND (NEW.progress IS NOT OLD.progress
              OR NEW.current_season IS NOT OLD.current_season
              OR NEW.current_episode IS NOT OLD.current_episode
              OR NEW.episode_overrides IS NOT OLD.episode_overrides)
          THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          ELSE NEW.last_activity_at END AS a
      )
    )
  ) WHERE id = NEW.id;
END;

-- ─── Collections, sharing, calendar ───────────────────────────────────────

CREATE TABLE collections (
  id          TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  description TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  rules       TEXT
);

CREATE TABLE collection_items (
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  user_item_id  TEXT NOT NULL REFERENCES user_items(id) ON DELETE CASCADE,
  position      INTEGER NOT NULL DEFAULT 0,
  added_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (collection_id, user_item_id)
);

CREATE TABLE share_links (
  id            TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token         TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(16)))),
  media_type    TEXT CHECK (media_type IN ('movie', 'tv', 'game', 'book')),
  collection_id TEXT REFERENCES collections(id) ON DELETE CASCADE,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  revoked_at    TEXT,
  view          TEXT,
  expires_at    TEXT
);

CREATE TABLE calendar_feeds (
  user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token      TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(32)))),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ─── Prices and availability (shared cache, and per person) ───────────────

CREATE TABLE game_prices (
  title_id        TEXT NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  country_code    TEXT NOT NULL,
  currency        TEXT NOT NULL,
  steam_price     REAL,
  steam_discount  INTEGER,
  best_price      REAL,
  best_shop       TEXT,
  best_url        TEXT,
  historical_low  REAL,
  fetched_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  is_free         BOOL_INT NOT NULL DEFAULT 0 CHECK (is_free IN (0, 1)),
  official_shop   TEXT,
  official_price  REAL,
  official_url    TEXT,
  official_low    REAL,
  steam_regular   REAL,
  keyshop_price   REAL,
  keyshop_low     REAL,
  keyshop_url     TEXT,
  steam_low       REAL,
  PRIMARY KEY (title_id, country_code)
);

CREATE TABLE user_availability (
  user_id                TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title_id               TEXT NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  plex_status            TEXT,
  jellyfin_status        TEXT,
  plex_link              TEXT,
  jellyfin_link          TEXT,
  streaming              JSON_TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(streaming)),
  country                TEXT,
  available              BOOL_INT NOT NULL DEFAULT 0 CHECK (available IN (0, 1)),
  available_changed_at   TEXT,
  became_available_at    TEXT,
  checked_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  server_ready_at        TEXT,
  server_ready_on        TEXT CHECK (server_ready_on IN ('plex', 'jellyfin')),
  server_ready_requested BOOL_INT NOT NULL DEFAULT 0 CHECK (server_ready_requested IN (0, 1)),
  PRIMARY KEY (user_id, title_id)
);

-- ─── Notifications, push, history, imports, job log ───────────────────────

CREATE TABLE notifications (
  id         TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title_id   TEXT REFERENCES titles(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  message    TEXT NOT NULL,
  payload    JSON_TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload)),
  dedup_key  TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  read_at    TEXT,
  cleared_at TEXT,
  UNIQUE (user_id, dedup_key)
);
CREATE INDEX notifications_user_recent ON notifications (user_id, created_at DESC);

CREATE TABLE push_subscriptions (
  id           TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint     TEXT NOT NULL UNIQUE,
  p256dh       TEXT NOT NULL,
  auth         TEXT NOT NULL,
  device       TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_push_at TEXT,
  ip           TEXT,
  city         TEXT,
  region       TEXT,
  country      TEXT,
  seen_at      TEXT
);
CREATE INDEX push_subscriptions_user ON push_subscriptions (user_id);

CREATE TABLE history_entries (
  id         TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id    TEXT NOT NULL REFERENCES user_items(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('started', 'finished', 'stalled', 'dropped', 'caught_up')),
  at         TEXT NOT NULL,
  verdict    TEXT CHECK (verdict IN ('liked', 'disliked')),
  favourite  BOOL_INT NOT NULL DEFAULT 0 CHECK (favourite IN (0, 1)),
  rated_at   TEXT,
  note       TEXT,
  detail     JSON_TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail)),
  source     TEXT NOT NULL DEFAULT 'app' CHECK (source IN ('app', 'manual', 'import')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX history_entries_user_idx ON history_entries (user_id, at DESC);
CREATE INDEX history_entries_item_idx ON history_entries (item_id, at);

CREATE TABLE import_skips (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key        TEXT NOT NULL,
  skipped_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, key)
);

CREATE TABLE job_runs (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  job     TEXT NOT NULL,
  ran_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ok      BOOL_INT NOT NULL CHECK (ok IN (0, 1)),
  summary JSON_TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(summary))
);
CREATE INDEX job_runs_recent ON job_runs (job, ran_at DESC);

-- ─── Server settings, keys, invites ───────────────────────────────────────

CREATE TABLE app_secrets (
  name       TEXT PRIMARY KEY,
  ciphertext TEXT NOT NULL,
  iv         TEXT NOT NULL,
  last4      TEXT NOT NULL,
  saved_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  saved_by   TEXT REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE app_service_status (
  service    TEXT PRIMARY KEY,
  state      TEXT NOT NULL,
  message    TEXT NOT NULL DEFAULT '',
  checked_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT
);

CREATE TABLE app_settings (
  key        TEXT PRIMARY KEY,
  value      JSON_TEXT NOT NULL CHECK (json_valid(value)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE invites (
  id           TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  token_hash   TEXT NOT NULL UNIQUE,
  token_cipher TEXT NOT NULL,
  token_iv     TEXT NOT NULL,
  email        TEXT,
  name         TEXT,
  note         TEXT CHECK (note IS NULL OR length(note) <= 200),
  role         TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'people_manager', 'member')),
  created_by   TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at   TEXT NOT NULL,
  used_at      TEXT,
  used_by      TEXT REFERENCES users(id) ON DELETE SET NULL,
  cancelled_at TEXT
);
