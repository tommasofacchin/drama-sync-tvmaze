-- drama-sync-tvmaze: photos for actors added from Wikipedia. Run once in the
-- Supabase SQL Editor before the first "Actor photos" run. Safe to run again.

begin;

-- When the photo job last looked this actor up on TVmaze.
alter table actor
  add column if not exists photo_checked_at timestamptz;

-- A Wikipedia actor that turned out to be a TVmaze actor we already had is
-- merged into it; this remembers where its key now points, so the Wikipedia
-- cast job writes to the merged actor instead of creating it again.
create table if not exists actor_wiki_alias (
  wiki_key  varchar(160) primary key,
  actor_id  bigint not null references actor(id) on delete cascade
);

alter table actor_wiki_alias enable row level security;
revoke all on table actor_wiki_alias from anon, authenticated;

commit;
