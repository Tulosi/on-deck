-- TV: single episodes marked watched or not watched by hand, on top of "watched up to" (current_season /
-- current_episode) and the per-season settings (season_overrides). Keys are "<season>:<episode>", values true
-- (watched) or false (not watched), e.g. {"1:7": false, "2:3": true}. An episode without a key follows the season
-- setting, then the "watched up to" pointer. Plex / Jellyfin sync moves the pointer and leaves these alone.
-- A plain JSON column (no triggers of its own), so it carries over to the self-hosted SQLite build.
-- Covered by the existing user_items grants and RLS.
alter table user_items add column episode_overrides jsonb not null default '{}';

-- Ticking an episode counts as activity (Home's Continue order), like moving "watched up to".
create or replace function stamp_last_activity() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.last_activity_at = coalesce(new.last_activity_at, now());
  elsif new.last_activity_at is not distinct from old.last_activity_at
    and new.plex_checked_at is not distinct from old.plex_checked_at
    and (new.progress is distinct from old.progress
      or new.current_season is distinct from old.current_season
      or new.current_episode is distinct from old.current_episode
      or new.episode_overrides is distinct from old.episode_overrides) then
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
