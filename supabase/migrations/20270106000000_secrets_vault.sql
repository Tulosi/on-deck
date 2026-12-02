-- Server tokens move into Supabase Vault (encrypted at rest): the Plex token, the Jellyfin / Emby token and the
-- Jellyfin Seerr API key. They were already server-only (user_integrations has no client grants); now they're
-- also encrypted. Each is a Vault secret named user/<user id>/<name>, read and written only through the two
-- functions below, which only the service role (the edge functions) may call.
--
-- Step 1 of 2: copy the values into Vault and keep the old columns, so the functions deployed before this change
-- keep working until the new ones are out. 20270106000001 copies anything written in between and drops them.

create or replace function public.user_secrets_get(p_user uuid) returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(split_part(s.name, '/', 3), s.decrypted_secret), '{}'::jsonb)
  from vault.decrypted_secrets s
  where s.name like 'user/' || p_user::text || '/%'
$$;

-- A null value removes the secret.
create or replace function public.user_secret_set(p_user uuid, p_name text, p_value text) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  n text := 'user/' || p_user::text || '/' || p_name;
  sid uuid;
begin
  if p_name not in ('plex_token', 'jellyfin_token', 'jellyfin_seerr_key') then
    raise exception 'unknown secret %', p_name;
  end if;
  select id into sid from vault.secrets where name = n;
  if p_value is null or p_value = '' then
    if sid is not null then
      delete from vault.secrets where id = sid;
    end if;
  elsif sid is null then
    perform vault.create_secret(p_value, n);
  else
    perform vault.update_secret(sid, p_value);
  end if;
end
$$;

revoke all on function public.user_secrets_get(uuid) from public, anon, authenticated;
revoke all on function public.user_secret_set(uuid, text, text) from public, anon, authenticated;
grant execute on function public.user_secrets_get(uuid) to service_role;
grant execute on function public.user_secret_set(uuid, text, text) to service_role;

-- A deleted account (its user_integrations row goes with it) takes its secrets along.
create or replace function public.user_secrets_forget() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where name like 'user/' || old.user_id::text || '/%';
  return old;
end
$$;
revoke all on function public.user_secrets_forget() from public, anon, authenticated;

create trigger user_integrations_forget_secrets
  after delete on public.user_integrations
  for each row execute function public.user_secrets_forget();

-- Copy what's there now.
select public.user_secret_set(user_id, 'plex_token', plex_token) from public.user_integrations where plex_token is not null;
select public.user_secret_set(user_id, 'jellyfin_token', jellyfin_token) from public.user_integrations where jellyfin_token is not null;
select public.user_secret_set(user_id, 'jellyfin_seerr_key', jellyfin_seerr_key)
  from public.user_integrations where jellyfin_seerr_key is not null;
