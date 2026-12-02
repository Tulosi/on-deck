-- Which Plex server tracks a title when more than one of your Plex servers has it (your own and a shared one, say):
-- its Plex machine id. Null = automatic (servers you own first). Chosen on the title page's "Track from".
alter table user_items add column plex_server text;
