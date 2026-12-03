-- Movie release dates by country move out of titles.metadata into their own column. They're the largest part of a
-- title (TMDB lists every country) and nothing in the app reads them yet (they're for the planned
-- theatrical-or-digital choice), so the app's library read can leave them out: about half of that download.
alter table public.titles add column if not exists release_dates jsonb;

update public.titles
set release_dates = metadata -> 'release_dates',
    metadata = metadata - 'release_dates'
where metadata ? 'release_dates';
