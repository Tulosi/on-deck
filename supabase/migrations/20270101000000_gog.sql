-- GOG alongside Steam, for games. GOG has no official API for other apps, so On Deck reads the user's public GOG
-- profile (www.gog.com/u/<username>/games/stats): the games on it, with play time and last played. No GOG sign-in,
-- so there's no token to keep.
--  • profiles.gog_username: the GOG profile (written by the `gog` function once it has checked the profile is
--    readable). gog_sync / gog_seen_ids: like steam_sync / steam_seen_appids (offer newly found GOG games on Home).
--  • user_items.gog_playtime_minutes / gog_last_played: like the steam_* pair. Non-null = on the user's GOG profile.
--  • user_items.watch_source now also takes 'steam' | 'gog': which platform's play time and launch link a game
--    uses when it's on both (null = automatic: Steam first, then GOG).
-- Covered by the existing profiles / user_items grants and RLS.
alter table profiles add column gog_username text;
alter table profiles add column gog_sync boolean not null default false;
alter table profiles add column gog_seen_ids text[];

alter table user_items add column gog_playtime_minutes integer;
alter table user_items add column gog_last_played timestamptz;

alter table user_items drop constraint if exists user_items_watch_source_check;
alter table user_items add constraint user_items_watch_source_check
  check (watch_source in ('plex', 'jellyfin', 'steam', 'gog'));

-- GOG play counts as activity (Home's Continue order), like Steam play.
create or replace function stamp_last_activity() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.last_activity_at = coalesce(new.last_activity_at, now());
  elsif new.last_activity_at is not distinct from old.last_activity_at
    and new.plex_checked_at is not distinct from old.plex_checked_at
    and (new.progress is distinct from old.progress
      or new.current_season is distinct from old.current_season
      or new.current_episode is distinct from old.current_episode) then
    new.last_activity_at = now();
  end if;
  if new.steam_last_played is not null
    and (new.last_activity_at is null or new.steam_last_played > new.last_activity_at) then
    new.last_activity_at = new.steam_last_played;
  end if;
  if new.gog_last_played is not null
    and (new.last_activity_at is null or new.gog_last_played > new.last_activity_at) then
    new.last_activity_at = new.gog_last_played;
  end if;
  return new;
end $$;
