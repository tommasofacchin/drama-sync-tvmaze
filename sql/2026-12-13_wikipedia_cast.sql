-- drama-sync-tvmaze: cast from Wikipedia. Run once in the Supabase SQL Editor
-- BEFORE deploying the new code: the TVmaze sync now only removes its own
-- cast rows (drama_actor.source = 'tvmaze'), so it needs the column.
-- Safe to run more than once.

begin;

-- Actors found only on Wikipedia have no TVmaze person.
alter table actor
  alter column tvmaze_person_id drop not null;

alter table actor
  add column if not exists wikidata_id     varchar(20),
  add column if not exists wikipedia_title text,
  -- Stable key for actors added from Wikipedia: the Wikidata item when the
  -- name is linked ("wd:Q123"), otherwise "name:<drama id>:<name>" so two
  -- unlinked people with the same name are never merged.
  add column if not exists wiki_key        varchar(160);

create unique index if not exists idx_actor_wiki_key on actor(wiki_key);
create index if not exists idx_actor_wikidata_id on actor(wikidata_id);

-- Where each cast row comes from. The TVmaze sync never touches rows from
-- Wikipedia, and the Wikipedia job never touches rows from TVmaze.
alter table drama_actor
  add column if not exists source varchar(20) not null default 'tvmaze';

create index if not exists idx_drama_actor_source on drama_actor(drama_id, source);

-- One row per drama the Wikipedia cast job has looked at.
create table if not exists drama_cast_wiki_state (
  drama_id    bigint primary key references drama(id) on delete cascade,
  status      varchar(20) not null,   -- added, nothing_new, no_article, no_cast, unparsed, skipped
  wiki_title  text,                   -- English Wikipedia article used
  revid       bigint,                 -- article revision read
  found       smallint not null default 0, -- actors read from the article
  added       smallint not null default 0, -- actors that TVmaze did not have
  hidden      boolean not null default false, -- true: the job removes and never adds Wikipedia cast for this drama
  checked_at  timestamptz not null default now()
);

alter table drama_cast_wiki_state enable row level security;
revoke all on table drama_cast_wiki_state from anon, authenticated;

-- The app reads actor and drama_actor with the anon key; the new columns are
-- covered by the existing select grants on the whole table.

commit;
