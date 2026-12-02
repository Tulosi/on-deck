-- Step 2 of 2 (after the functions that use Vault are deployed): copy anything the old functions wrote since
-- step 1, then drop the plain columns, so no secret is stored outside Vault.
select public.user_secret_set(user_id, 'plex_token', plex_token) from public.user_integrations where plex_token is not null;
select public.user_secret_set(user_id, 'jellyfin_token', jellyfin_token) from public.user_integrations where jellyfin_token is not null;
select public.user_secret_set(user_id, 'jellyfin_seerr_key', jellyfin_seerr_key)
  from public.user_integrations where jellyfin_seerr_key is not null;

alter table public.user_integrations
  drop column plex_token,
  drop column jellyfin_token,
  drop column jellyfin_seerr_key;
