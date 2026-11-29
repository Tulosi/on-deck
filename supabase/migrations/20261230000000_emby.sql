-- Emby support: Emby shares the Jellyfin connection (Jellyfin began as a fork of Emby and the API is shared), so a
-- user links one of the two. jellyfin_product says which; every jellyfin_* column applies to either.
alter table user_integrations
  add column jellyfin_product text not null default 'jellyfin' check (jellyfin_product in ('jellyfin', 'emby'));
