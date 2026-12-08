-- People (docs/ADMIN-BUILD-PLAN.md stage 4): invites, who can join, and accounts an admin adds directly.
-- Everything here is read and written by the server only (the admin and join functions, as service_role).

-- Invite links. The token is in the link only: the table keeps its hash (to look it up) and an encrypted copy
-- (APP_SECRET, so the admin can copy the link again while it's pending).
create table invites (
  id           uuid primary key default gen_random_uuid(),
  token_hash   text not null unique,
  token_cipher text not null,
  token_iv     text not null,
  email        text,
  name         text,
  note         text check (char_length(note) <= 200),
  role         app_role not null default 'member' check (role <> 'owner'),
  created_by   uuid references auth.users on delete set null,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  used_at      timestamptz,
  used_by      uuid references auth.users on delete set null,
  cancelled_at timestamptz
);

-- Install-wide settings that aren't secret: for now only who can join (`signup`: invite_only | open | closed).
create table app_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users on delete set null
);

alter table invites enable row level security;
alter table app_settings enable row level security;
revoke all on invites, app_settings from anon, authenticated;
grant all on invites, app_settings to service_role;

-- Accounts an admin adds with a temporary password: asked to choose their own at first sign-in.
alter table profiles add column must_change_password boolean not null default false;

-- How many titles each person has, for the People list (a count only: no library data leaves the database).
create function people_title_counts() returns table (user_id uuid, titles bigint)
language sql stable security definer set search_path = public as $$
  select user_id, count(*) from user_items group by user_id;
$$;

-- Ends every session of an account (used when it's disabled): its refresh tokens stop working at once.
create function end_sessions(target uuid) returns void
language sql security definer set search_path = auth, public as $$
  delete from auth.sessions where user_id = target;
$$;

-- Hands ownership to an admin in one step (the one-owner index forbids two owners even for a moment).
create function transfer_ownership(from_user uuid, to_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from profiles where user_id = from_user and role = 'owner') then
    raise exception 'not_owner';
  end if;
  if not exists (select 1 from profiles where user_id = to_user and role = 'admin') then
    raise exception 'not_an_admin';
  end if;
  update profiles set role = 'admin' where user_id = from_user;
  update profiles set role = 'owner' where user_id = to_user;
end;
$$;

revoke all on function people_title_counts(), end_sessions(uuid), transfer_ownership(uuid, uuid) from public, anon, authenticated;
grant execute on function people_title_counts(), end_sessions(uuid), transfer_ownership(uuid, uuid) to service_role;
