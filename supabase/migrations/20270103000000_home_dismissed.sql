-- Home: cards and posters dismissed from a row, as { "<row>:<user_item_id>": { sig, at } }. `sig` is what put the title
-- in that row when it was dismissed (last activity, the upcoming date, the sale price …); it stays off the row while
-- that's unchanged and comes back once something new happens. Entries older than a year are dropped on each write.
-- Plain jsonb on profiles (like new_dismissed), so it carries over to the self-hosted SQLite build as a JSON column.
-- Covered by the existing profiles grants and RLS.
alter table profiles add column home_dismissed jsonb not null default '{}'::jsonb;
