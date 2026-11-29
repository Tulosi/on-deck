-- Jellyfin alongside Plex.
--  • user_integrations: the user's Jellyfin server and the access token from Quick Connect sign-in (server-side
--    only, like the Plex token: the table has no client grants).
--  • user_items.watch_source: which server's watch history tracks this title when it's on both.
--    Null = automatic (Plex first, then Jellyfin, whichever has it).
--  • user_availability.jellyfin_status: available | missing; null = Jellyfin not linked.
alter table user_integrations
  add column jellyfin_url text,
  add column jellyfin_token text,
  add column jellyfin_user_id text,
  add column jellyfin_username text,
  add column jellyfin_server_id text,
  add column jellyfin_server_name text;

alter table user_items add column watch_source text check (watch_source in ('plex', 'jellyfin'));

alter table user_availability add column jellyfin_status text;
