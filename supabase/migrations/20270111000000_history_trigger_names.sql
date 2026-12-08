-- log_history() named its variables `kind` and `at`, the same as history_entries columns, so Postgres refused
-- every statement in it that mentioned them ("column reference "kind" is ambiguous"). That broke rating, and any
-- status change, on a title that isn't on Want to … The variables are renamed and the columns qualified; what the
-- function does is unchanged.
create or replace function log_history() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  entry_kind text;
  entry_at   timestamptz;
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
        select h.id from history_entries h
        where h.item_id = new.id and (new.progress <> 'completed' or h.kind = 'finished')
        order by h.at desc limit 1
      );
    end if;
    if new.progress is not distinct from old.progress then
      return new;
    end if;
    delete from history_entries h
    where h.item_id = new.id and h.source = 'app' and h.created_at > now() - interval '10 minutes'
      and h.kind = case old.progress
        when 'in_progress' then 'started' when 'completed' then 'finished' when 'stalled' then 'stalled'
        when 'dropped' then 'dropped' when 'caught_up' then 'caught_up' else '' end;
  end if;

  entry_kind := case new.progress
    when 'in_progress' then 'started' when 'completed' then 'finished' when 'stalled' then 'stalled'
    when 'dropped' then 'dropped' when 'caught_up' then 'caught_up' else null end;
  -- Back to in progress from stalled is picking it up again, not a new start.
  if entry_kind is null or (tg_op = 'UPDATE' and entry_kind = 'started' and old.progress = 'stalled') then
    return new;
  end if;
  entry_at := case entry_kind
    when 'started' then coalesce(new.started_at, now())
    when 'finished' then coalesce(new.completed_at, now())
    when 'stalled' then coalesce(new.stalled_at, now())
    else now() end;

  -- A finish takes the title's rating, and when it was given if that was earlier in this time through.
  insert into history_entries (user_id, item_id, kind, at, verdict, favourite, rated_at, detail)
  values (
    new.user_id, new.id, entry_kind, entry_at,
    case when entry_kind = 'finished' then new.verdict end,
    entry_kind = 'finished' and new.favourite,
    case when entry_kind = 'finished' and (new.verdict is not null or new.favourite) then coalesce(
      (select h.rated_at from history_entries h
       where h.item_id = new.id and h.verdict is not distinct from new.verdict and h.favourite = new.favourite
         and h.at > coalesce((select max(f.at) from history_entries f where f.item_id = new.id and f.kind = 'finished'), '-infinity')
       order by h.at desc limit 1),
      now()) end,
    case
      when entry_kind = 'caught_up' and new.current_season is not null then jsonb_build_object('season', new.current_season)
      when entry_kind = 'stalled' and (new.reading->>'on')::boolean and new.reading ? 'page' then jsonb_build_object('page', (new.reading->>'page')::int)
      else '{}'::jsonb end
  );
  return new;
end;
$$;
