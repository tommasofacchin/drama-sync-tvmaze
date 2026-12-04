-- drama-sync-tvmaze v2: extra fields. Run once in the Supabase SQL Editor
-- BEFORE deploying the new sync code (it writes these columns).
-- Safe to run more than once.

begin;

alter table drama
  add column if not exists original_title   varchar(255),
  add column if not exists type             varchar(30),
  add column if not exists ended_date       date,
  add column if not exists runtime          smallint,
  add column if not exists network_name     varchar(120),
  add column if not exists web_channel_name varchar(120),
  add column if not exists poster_medium_url text,
  add column if not exists tvmaze_url       text,
  add column if not exists imdb_id          varchar(20),
  add column if not exists synced_at        timestamptz;

alter table actor
  add column if not exists deathday           date,
  add column if not exists photo_original_url text,
  add column if not exists tvmaze_url         text;

alter table drama_actor
  add column if not exists is_guest boolean not null default false,
  add column if not exists is_voice boolean not null default false;

alter table episode
  add column if not exists tvmaze_id integer,
  add column if not exists runtime   smallint,
  add column if not exists image_url text;

create index if not exists idx_drama_type on drama(type);

-- The app reads these tables with the anon key; new columns are covered by the
-- existing select grants on the whole table.

commit;
