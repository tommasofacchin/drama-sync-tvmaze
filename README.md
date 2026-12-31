# drama-sync-tvmaze

This is a Node.js/TypeScript job that keeps a Supabase/PostgreSQL database of Korean dramas in sync with TVMaze.

It daily pulls updated shows from the TVMaze API, filters for K‑dramas, and upserts shows, genres and cast information into the database. The script is designed to run both locally and on a schedule via GitHub Actions.

---

## Tech stack

- Node.js + TypeScript
- PostgreSQL (hosted on Supabase)
- TVMaze public API
- `@supabase/supabase-js` for database access
- GitHub Actions workflow for scheduled runs

---

## Project structure

```text
drama-sync-tvmaze/
├─ src/
│  ├─ tvmaze/
│  │  ├─ client.ts        # TVMaze API client 
│  │  └─ aliases.ts       # which alternative titles the search uses
│  ├─ deezer/
│  │  └─ client.ts        # Deezer API client (OST)
│  ├─ wikipedia/
│  │  ├─ client.ts        # Wikidata + English Wikipedia API client
│  │  ├─ cast.ts          # reads the Cast section of an article (no AI)
│  │  └─ cast.test.ts     # parser checks
│  ├─ ost/
│  │  ├─ match.ts         # which Deezer albums are a drama's official OST
│  │  └─ match.test.ts    # matching rules on real album titles
│  ├─ db/
│  │  ├─ drama.ts         # drama table mapping, upserts, K-drama check
│  │  ├─ episode.ts       # episode table
│  │  ├─ actor.ts         # actor table + drama_actor join helpers
│  │  ├─ genre.ts         # genre + drama_genre helpers
│  │  ├─ alias.ts         # drama_alias: other names of a drama
│  │  ├─ ost.ts           # drama_ost_state + drama_ost_track
│  │  ├─ images.ts        # drama_image + drama_image_state
│  │  ├─ castWiki.ts      # cast from Wikipedia + drama_cast_wiki_state
│  │  └─ syncState.ts     # last_since tracking per source
│  ├─ jobs/
│  │  ├─ syncShows.ts     # daily sync job
│  │  ├─ syncPeople.ts    # actors TVmaze changed (new photos), after the daily sync
│  │  ├─ backfill.ts      # one-off import of every K-drama
│  │  ├─ syncOst.ts       # OST from Deezer
│  │  ├─ syncImages.ts    # photo gallery from TVmaze
│  │  ├─ syncCastWiki.ts  # missing cast from Wikipedia
│  │  ├─ syncActorPhotos.ts # TVmaze photos for actors added from Wikipedia
│  │  ├─ fixKoreanTitles.ts # one-off: Hangul titles instead of romanisations
│  │  ├─ syncAliases.ts   # one-off: alternative titles of dramas already imported
│  │  └─ importShow.ts    # writes one drama with episodes and cast
│  └─ supabase/
│     └─ client.ts        # Supabase client setup
├─ .github/
│  └─ workflows/
│     ├─ sync-tvmaze.yml      # daily sync
│     ├─ sync-ost.yml         # daily OST sync (Deezer)
│     ├─ sync-images.yml      # daily photo gallery sync (TVmaze)
│     ├─ sync-cast-wiki.yml   # cast from Wikipedia (nightly)
│     ├─ sync-actor-photos.yml # photos for Wikipedia actors (nightly)
│     ├─ fix-korean-titles.yml # one-off Korean title fix (by hand)
│     ├─ sync-aliases.yml     # one-off alternative titles (by hand)
│     └─ backfill-tvmaze.yml  # one-off backfill, run by hand
├─ sql/                       # migrations to run in Supabase
├─ package.json
├─ package-lock.json
├─ tsconfig.json
└─ README.md
```

---

## How the sync works

**Daily sync** (`npm run sync`, workflow *Sync TVMaze*, every night):

1. Read `last_since` for the `tvmaze_shows` source.
2. Get every show TVmaze changed since then (`/updates/shows`), oldest change first.
3. For each one, fetch the show (one call) and keep it only if it is a K-drama:
   Korean language or a Korean network/platform, and type `Scripted`
   (set `INCLUDED_TYPES=Scripted,Variety,Reality` to keep more).
4. For K-dramas, fetch show + cast + episodes + seasons + alternative titles in **one** call,
   then the guest cast with one call per season, and write:
   drama, genres, episodes, main cast and guest cast (`is_guest`).
   Episodes, cast and genres that TVmaze removed are removed here too.
5. Save progress every 25 shows. A run that stops (time budget `MAX_MINUTES`,
   errors) carries on from there next time; a show that failed is retried.

**Changed actors** (`npm run people`, second step of the same workflow): the daily sync reads an
actor again only when one of their dramas changes. This one gets the people TVmaze changed since
the last run (`/updates/people`, saved as `tvmaze_people`) and reads again those we have, so a new
photo, birthday or name arrives the night after. `PEOPLE_DRY_RUN=true` only reports.

**Backfill** (`npm run backfill`, workflow *Backfill TVMaze*, run by hand): walks the
whole TVmaze show index (`/shows?page=N`) and imports every K-drama, old ones included.
It saves the next page in `external_sync_state` (`tvmaze_index`), so you can run it
again until the log says it reached the end. `FROM_PAGE=0` starts over.

**Rate limit:** TVmaze allows at least 20 calls / 10 s per IP. All calls go through one
queue (~18 calls / 10 s) and 429 / 5xx answers are retried with backoff.

**OST** (`npm run ost`, workflow *Sync OST (Deezer)*, every night after the TVmaze sync):
searches the public Deezer API (no key) for each drama's official soundtrack and writes
`drama_ost_track` (schema in `gyul-web/db.sql`, section 1b).

1. Searches albums for "<title> OST", "<title> Original Soundtrack" and "<Korean title> OST".
2. Keeps only official releases: the name before "OST" / "(Original Television Soundtrack)"
   must be exactly the drama title; covers, piano/live versions and cover-only artists are
   dropped (`src/ost/match.ts`, tested by `npm run test:ost`).
3. Drops albums that say they come "from"/"of" another work (a platform like Netflix is fine)
   and albums released outside the drama's window (6 months before the premiere to 2 years
   after the end, 6 for later seasons), so "Lost" or "Anna" don't get a Western soundtrack.
4. Per season it imports the parts (Part 1, Pt. 2, specials; the oldest when a part appears
   twice) or, if there are none, the full album.
5. Due dramas: never searched; airing or recent ones every 7 days; older ones every 120 days.

Fix a match by hand in `drama_ost_state`: `status = 'hidden'` hides it in the app,
`'verified'` stops the job from touching it, and `deezer_album_ids` (e.g. `'{319921697}'`)
says exactly which Deezer albums to import on the next run.
Run by hand with `drama_ids` to redo some dramas, or `dry_run` to only see the log.
Deezer preview links expire, so the app asks Deezer for a fresh one on play.

**Images** (`npm run images`, workflow *Sync images (TVmaze)*, every night after the OST sync):
reads each drama's photo gallery from TVmaze (`/shows/:id/images`, one call per drama) and
writes `drama_image` (schema in `gyul-web/db.sql`, section 1c): backgrounds first, then posters
and banners, at most 24 per drama (`IMAGES_MAX_PER_DRAMA`). Title logos are skipped.
Never synced dramas first; airing or recent ones again every 14 days, older ones every 180.
Hide a bad image with `drama_image.hidden = true`: the job keeps it hidden.
Run by hand with `drama_ids` to redo some dramas.

**Cast from Wikipedia** (`npm run cast`, workflow *Sync cast (Wikipedia)*): TVmaze often
lists only the two leads of a K-drama. For dramas with fewer than 10 people in the TVmaze
cast (`CAST_BELOW`), this job reads the Cast section of the English Wikipedia article and
adds the people TVmaze does not have, with `drama_actor.source = 'wikipedia'`. No AI and no
key: the wikitext is parsed by `src/wikipedia/cast.ts` (`npm run test:cast`).

1. Finds the article from the TVmaze id on Wikidata (P8600), or by a Wikipedia search that
   is accepted only when the title matches and the article says "South Korean" and the
   premiere year.
2. Reads `* [[Actor]] as Character` lines under Main / Supporting / Special appearances
   (special appearances become `is_guest`). Articles with the cast in a table are reported
   as `unparsed`.
3. Skips people TVmaze already has (same name, spelling aside: "Jung Hae-in" = "Jung Hae In").
   Linked actors get their Wikidata item, so one actor is one row across dramas; unlinked
   ones get one row per drama. These actors have no photo.
4. Fetches 50 articles per call, one call per second. Due dramas: never checked; airing or
   recent ones every 7 days; older ones every 90.

The TVmaze sync only removes its own rows (`source = 'tvmaze'`) and drops Wikipedia rows of
people TVmaze starts listing itself. To turn the Wikipedia cast off for one drama, set
`drama_cast_wiki_state.hidden = true`: the next run removes its rows and leaves it alone.
Every run writes `cast-wiki-report.csv` (artifact *cast-wiki-report*) and a table on the run
page. Try it with `CAST_DRY_RUN=true CAST_LIMIT=50` first (the workflow's default inputs).

**Actor photos** (`npm run photos`, workflow *Actor photos (TVmaze)*): actors added from
Wikipedia have no photo, but many are on TVmaze, just not in that drama's TVmaze cast. The job
searches TVmaze by name and links the actor only when exactly one South Korean person (or one
with no country) has the same name; a birth year in the Wikipedia title ("born 1993") must agree
with the TVmaze birthday (`src/wikipedia/personMatch.ts`, `npm run test:photos`). Linking brings
the TVmaze photo, birthday and gender. If that person was already in the database from another
drama, the two actors are merged (cast rows, follows and posts move over) and
`actor_wiki_alias` makes the Wikipedia job write to the merged actor from then on. Actors with
no clear match are tried again after 60 days (`PHOTO_RECHECK_DAYS`). Needs
`sql/2026-12-13b_actor_photos.sql`.

**Korean titles**: `original_title` is now the Hangul title only (TVmaze often lists the
romanisation first). `npm run titles` (workflow *Fix Korean titles*) fixes the dramas imported
before, from the TVmaze alternative titles and the Korean label on Wikidata; with no Hangul
title anywhere the field becomes empty.

---

## Setup

1. Run `sql/2026-12-04_more_drama_fields.sql` once in the Supabase SQL Editor, then
   `sql/2026-12-13_wikipedia_cast.sql` (needed by the TVmaze sync too, from this version on), then
   `sql/2026-12-13b_actor_photos.sql`.
   For the OST and images jobs, run `db.sql` from gyul-web too (it creates their tables).
2. Repository secrets: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
3. Optional env: `MAX_MINUTES`, `INCLUDED_TYPES`, `INCLUDE_GUEST_CAST=false`,
   `TVMAZE_MIN_INTERVAL_MS`, `IMAGES_DRAMA_IDS`, `IMAGES_MAX_PER_DRAMA`; for the OST job `OST_DRAMA_IDS`, `OST_DRY_RUN=true`,
   `OST_EXCLUDED_ARTISTS`, `DEEZER_MIN_INTERVAL_MS`; for the cast job `CAST_DRY_RUN=true`, `CAST_LIMIT`,
   `CAST_DRAMA_IDS`, `CAST_BELOW`, `CAST_MAX_ADD`, `CAST_REPORT`, `WIKI_MIN_INTERVAL_MS`.

The scheduled workflow re-enables itself on every run, so GitHub does not switch it
off after 60 days without commits.

`sql/optional_remove_non_dramas.sql` removes variety/talk/news shows imported by the
old version. Run it only after the backfill, and read it first.

---

 > Data and images are provided by [TVmaze.com](https://www.tvmaze.com) and are licensed under [CC BY-SA](https://creativecommons.org/licenses/by-sa/4.0/).
> OST data from [Deezer](https://www.deezer.com).
> Extra cast from [Wikipedia](https://en.wikipedia.org), licensed under [CC BY-SA](https://creativecommons.org/licenses/by-sa/4.0/); links from [Wikidata](https://www.wikidata.org) (CC0).
