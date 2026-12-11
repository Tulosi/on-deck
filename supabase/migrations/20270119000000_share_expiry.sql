-- Optional expiry for share links (share_links.expires_at; null = never). Past it, the list is empty and the page says
-- the link expired. Renewing clears the date.

alter table share_links add column expires_at timestamptz;

drop function if exists get_shared_list(text);
create function get_shared_list(share_token text)
returns table (
  media_type media_type, title text, year int, cover_url text, genres text[], ratings jsonb,
  progress progress_state, verdict verdict, favourite boolean, owned boolean,
  release_date date, byline text, sort_key int,
  added_at date, priority priority, details jsonb
)
language sql stable security definer set search_path = public as $$
  select t.media_type, t.title, t.year, t.cover_url, t.genres, t.ratings,
         i.progress, i.verdict, i.favourite, i.owned,
         t.release_date,
         coalesce(t.metadata->'authors'->>0, t.metadata->'developer'->>0) as byline,
         coalesce(ci.position, 0) as sort_key,
         i.created_at::date as added_at,
         case when s.view ~ '(^|&)(priority=|sort=priority(&|$)|group=priority(&|$))' then i.priority else null end as priority,
         -- Only what the release logic needs (is it out yet, and how precise is the date).
         jsonb_strip_nulls(jsonb_build_object(
           'status', t.metadata->>'status',
           'release_precision', t.metadata->>'release_precision',
           'release_label', t.metadata->>'release_label'
         )) as details
  from share_links s
  join user_items i on i.user_id = s.user_id
  join titles t on t.id = i.title_id
  left join collection_items ci on ci.collection_id = s.collection_id and ci.user_item_id = i.id
  where s.token = share_token
    and s.revoked_at is null
    and (s.expires_at is null or s.expires_at > now())
    and i.progress <> 'dropped'
    and i.archived_at is null
    and (s.media_type is null or t.media_type = s.media_type)
    and (s.collection_id is null or ci.user_item_id is not null)
  order by coalesce(ci.position, 0), ci.added_at, i.updated_at desc
  limit 5000;
$$;

drop function if exists get_share_info(text);
create function get_share_info(share_token text)
returns table (media_type media_type, collection_name text, collection_description text, created_at timestamptz, view text, expired boolean)
language sql stable security definer set search_path = public as $$
  -- An expired link still answers, so the page can say it expired; it gives nothing else away.
  select case when x.expired then null else s.media_type end,
         case when x.expired then null else c.name end,
         case when x.expired then null else c.description end,
         s.created_at,
         case when x.expired then null else s.view end,
         x.expired
  from share_links s
  left join collections c on c.id = s.collection_id
  cross join lateral (select s.expires_at is not null and s.expires_at <= now() as expired) x
  where s.token = share_token and s.revoked_at is null;
$$;

revoke all on function get_shared_list(text) from public;
revoke all on function get_share_info(text) from public;
grant execute on function get_shared_list(text) to anon, authenticated;
grant execute on function get_share_info(text) to anon, authenticated;
