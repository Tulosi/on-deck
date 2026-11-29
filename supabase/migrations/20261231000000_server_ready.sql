-- When a title lands on one of the user's own servers (Plex, or Jellyfin / Emby), even if it was already on a
-- streaming service. server_ready_requested: it had been requested (Seerr) before, so the alert says
-- "Your request is ready".
alter table user_availability
  add column server_ready_at timestamptz,
  add column server_ready_on text check (server_ready_on in ('plex', 'jellyfin')),
  add column server_ready_requested boolean not null default false;
