-- Notifications you clear from the bell (one, or Clear all). Hidden, not deleted: the daily job reads past
-- notifications to alert about each thing once (dedup_key, and price alerts' last-alerted price), so deleting
-- them could bring the same alert back. Users may only set read_at and cleared_at.
alter table notifications add column cleared_at timestamptz;
grant update (cleared_at) on notifications to authenticated;
