-- A second Seerr, paired with the user's Jellyfin (their first Seerr, profiles.seerr_url, is paired with Plex and
-- signs in with the Plex token). This one signs in with its API key (Seerr → Settings → General), acting as the
-- Seerr user linked to the same Jellyfin account when there is one. Server-side only, like the tokens.
alter table user_integrations
  add column jellyfin_seerr_url text,
  add column jellyfin_seerr_key text,
  add column jellyfin_seerr_user integer, -- Seerr user id requests are made as; null = the API key's owner
  add column jellyfin_seerr_user_name text;
