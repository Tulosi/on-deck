-- Book page tracking and the History log (title pages' History card, the Logbook page).

-- Books: page tracking, switched on per book. { on: bool, page: int, unit: 'pages' | 'percent', at: iso }.
-- Null = never turned on.
alter table user_items add column reading jsonb;

-- One row per thing that happened to a title: started, finished, stalled, dropped, caught up.
-- Written by the trigger below when a status changes (so Plex / Steam sync and the daily job are logged too),
-- by hand ("Add an earlier time") and by imports from other trackers.
create table history_entries (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  item_id     uuid not null references user_items on delete cascade,
  kind        text not null check (kind in ('started', 'finished', 'stalled', 'dropped', 'caught_up')),
  at          timestamptz not null,
  verdict     verdict,
  favourite   boolean not null default false,
  rated_at    timestamptz,                   -- when that rating was given in Your take (null: unknown, or none)
  note        text,
  detail      jsonb not null default '{}',   -- { season } for caught_up, { page } for stalled
  source      text not null default 'app' check (source in ('app', 'manual', 'import')),
  created_at  timestamptz not null default now()
);
create index history_entries_user_idx on history_entries (user_id, at desc);
create index history_entries_item_idx on history_entries (item_id, at);

alter table history_entries enable row level security;
create policy "own history" on history_entries
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on history_entries to authenticated;
grant all on history_entries to service_role;

-- Status changes → history. A change undone within 10 minutes (a mis-tap, or Undo) removes what it logged, so
-- the log keeps what really happened rather than every tap.
create function log_history() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  kind text;
  at   timestamptz;
begin
  if tg_op = 'UPDATE' then
    -- A rating given in Your take belongs to the time through it was given in: the latest finish once it's
    -- finished, otherwise the latest entry (the time through still going, stalled or dropped). History shows it
    -- with its date and doesn't change it; Your take is where ratings are given.
    if new.progress <> 'wanted' and (new.verdict is distinct from old.verdict or new.favourite is distinct from old.favourite) then
      update history_entries
      set verdict = new.verdict, favourite = new.favourite,
          rated_at = case when new.verdict is null and not new.favourite then null else now() end
      where id = (
        select id from history_entries
        where item_id = new.id and (new.progress <> 'completed' or kind = 'finished')
        order by at desc limit 1
      );
    end if;
    if new.progress is not distinct from old.progress then
      return new;
    end if;
    delete from history_entries
    where item_id = new.id and source = 'app' and created_at > now() - interval '10 minutes'
      and kind = case old.progress
        when 'in_progress' then 'started' when 'completed' then 'finished' when 'stalled' then 'stalled'
        when 'dropped' then 'dropped' when 'caught_up' then 'caught_up' else '' end;
  end if;

  kind := case new.progress
    when 'in_progress' then 'started' when 'completed' then 'finished' when 'stalled' then 'stalled'
    when 'dropped' then 'dropped' when 'caught_up' then 'caught_up' else null end;
  -- Back to in progress from stalled is picking it up again, not a new start.
  if kind is null or (tg_op = 'UPDATE' and kind = 'started' and old.progress = 'stalled') then
    return new;
  end if;
  at := case kind
    when 'started' then coalesce(new.started_at, now())
    when 'finished' then coalesce(new.completed_at, now())
    when 'stalled' then coalesce(new.stalled_at, now())
    else now() end;

  -- A finish takes the title's rating, and when it was given if that was earlier in this time through.
  insert into history_entries (user_id, item_id, kind, at, verdict, favourite, rated_at, detail)
  values (
    new.user_id, new.id, kind, at,
    case when kind = 'finished' then new.verdict end,
    kind = 'finished' and new.favourite,
    case when kind = 'finished' and (new.verdict is not null or new.favourite) then coalesce(
      (select h.rated_at from history_entries h
       where h.item_id = new.id and h.verdict is not distinct from new.verdict and h.favourite = new.favourite
         and h.at > coalesce((select max(f.at) from history_entries f where f.item_id = new.id and f.kind = 'finished'), '-infinity')
       order by h.at desc limit 1),
      now()) end,
    case
      when kind = 'caught_up' and new.current_season is not null then jsonb_build_object('season', new.current_season)
      when kind = 'stalled' and (new.reading->>'on')::boolean and new.reading ? 'page' then jsonb_build_object('page', (new.reading->>'page')::int)
      else '{}'::jsonb end
  );
  return new;
end;
$$;

create trigger user_items_history after insert or update of progress, verdict, favourite on user_items
  for each row execute function log_history();

-- Backfill from what's already recorded.
insert into history_entries (user_id, item_id, kind, at)
  select user_id, id, 'started', started_at from user_items where started_at is not null;
insert into history_entries (user_id, item_id, kind, at)
  select user_id, id, 'finished', d from user_items, unnest(past_completions) as d;
insert into history_entries (user_id, item_id, kind, at, verdict, favourite)
  select user_id, id, 'finished', completed_at, verdict, favourite from user_items
  where progress = 'completed' and completed_at is not null;
insert into history_entries (user_id, item_id, kind, at)
  select user_id, id, 'stalled', stalled_at from user_items where progress = 'stalled' and stalled_at is not null;
insert into history_entries (user_id, item_id, kind, at)
  select user_id, id, 'dropped', coalesce(last_activity_at, updated_at) from user_items where progress = 'dropped';
insert into history_entries (user_id, item_id, kind, at, detail)
  select user_id, id, 'caught_up', coalesce(last_activity_at, updated_at),
    case when current_season is not null then jsonb_build_object('season', current_season) else '{}'::jsonb end
  from user_items where progress = 'caught_up';
