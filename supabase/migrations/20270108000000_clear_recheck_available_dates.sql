-- One-off: a recheck at 2026-12-02 20:29–20:30 UTC filled in Plex statuses that a failed Seerr sign-in had blanked,
-- and in doing so marked those titles as newly available. They weren't new, so clear that date so the daily run
-- doesn't send "Now available" for them. Only rows set in that window are touched.
update public.user_availability
set became_available_at = null
where became_available_at >= '2026-12-02 20:29:00+00'
  and became_available_at < '2026-12-02 20:31:00+00'
  and server_ready_at is null;
