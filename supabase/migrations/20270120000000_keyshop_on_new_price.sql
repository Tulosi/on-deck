-- A game added to a region's price list gets its key-shop (gg.deals) price at once, instead of at the next 6-hourly run.
-- The `prices` Edge Function creates a price row with Steam's price; this starts the same "Key-shop prices" GitHub
-- workflow the schedule starts (jobs.start_keyshop), through Supabase's own scheduler call and Vault token.
--
-- Only rows that are actually new count: an upsert that just refreshes existing rows fires the UPDATE trigger, not
-- this one, so the 12-hourly refreshes start nothing. One start per save, however many rows it adds; GitHub's
-- workflow concurrency keeps overlapping runs from stacking up. Free games have no key shops, so they don't count.

create or replace function jobs.on_new_prices() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from new_rows where not is_free) then
    perform jobs.start_keyshop();
  end if;
  return null;
end $$;

revoke all on function jobs.on_new_prices() from public, anon, authenticated;

drop trigger if exists game_prices_new_rows on public.game_prices;
create trigger game_prices_new_rows
  after insert on public.game_prices
  referencing new table as new_rows
  for each statement execute function jobs.on_new_prices();
