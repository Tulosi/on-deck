-- Service keys saved from Admin → Services (docs/ADMIN-BUILD-PLAN.md stage 2).
-- Values are encrypted by the server with APP_SECRET (AES-GCM) before they're stored; the database never sees a key
-- in the clear. Row-level security is on with no policies, so only the server (service role) can read or write
-- these tables: not signed-in people, and not the admin's browser either.

-- One row per key name (the same names as the old server secrets, e.g. TMDB_READ_TOKEN).
create table app_secrets (
  name       text primary key,
  ciphertext text not null,
  iv         text not null,
  last4      text not null,
  saved_at   timestamptz not null default now(),
  saved_by   uuid references auth.users on delete set null
);

-- The last check of each service (a service can have more than one key, e.g. IGDB's client id and secret).
create table app_service_status (
  service    text primary key,
  state      text not null,         -- ok · limited · refused · error · unchecked
  message    text not null default '',
  checked_at timestamptz not null default now(),
  expires_at timestamptz            -- when the key runs out, if the service says (Hardcover)
);

alter table app_secrets enable row level security;
alter table app_service_status enable row level security;
revoke all on app_secrets, app_service_status from anon, authenticated;
