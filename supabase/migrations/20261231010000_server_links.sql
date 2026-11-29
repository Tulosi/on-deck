-- Where each title opens on the user's own servers, saved by the availability check so cards can show
-- "Open in Plex / Jellyfin / Emby" without a live call per card. Null = not on that server, or not known yet.
alter table user_availability
  add column plex_link text,
  add column jellyfin_link text;
