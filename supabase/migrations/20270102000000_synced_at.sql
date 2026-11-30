-- When each connection last synced, for Settings → Connections ("Synced 12 min ago").
--  • plex_synced_at / jellyfin_synced_at: written by the plex-watch / jellyfin functions whenever a watch check
--    reaches the server (the daily job and the app's background sync both go through them). Jellyfin's column
--    covers Emby too (they share one connection).
--  • steam_synced_at / gog_synced_at: written by the steam / gog functions when an ownership check reads the library.
-- Plain columns (no triggers or Supabase-only features), so they carry over to the self-hosted SQLite build.
-- Covered by the existing profiles grants and RLS.
alter table profiles add column plex_synced_at timestamptz;
alter table profiles add column jellyfin_synced_at timestamptz;
alter table profiles add column steam_synced_at timestamptz;
alter table profiles add column gog_synced_at timestamptz;
