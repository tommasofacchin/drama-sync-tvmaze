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
│  │  └─ client.ts        # TVMaze API client 
│  ├─ db/
│  │  ├─ drama.ts         # drama table mapping, upserts, K-drama check
│  │  ├─ episode.ts       # episode table
│  │  ├─ actor.ts         # actor table + drama_actor join helpers
│  │  ├─ genre.ts         # genre + drama_genre helpers
│  │  └─ syncState.ts     # last_since tracking per source
│  ├─ jobs/
│  │  ├─ syncShows.ts     # daily sync job
│  │  ├─ backfill.ts      # one-off import of every K-drama
│  │  └─ importShow.ts    # writes one drama with episodes and cast
│  └─ supabase/
│     └─ client.ts        # Supabase client setup
├─ .github/
│  └─ workflows/
│     ├─ sync-tvmaze.yml      # daily sync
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

**Backfill** (`npm run backfill`, workflow *Backfill TVMaze*, run by hand): walks the
whole TVmaze show index (`/shows?page=N`) and imports every K-drama, old ones included.
It saves the next page in `external_sync_state` (`tvmaze_index`), so you can run it
again until the log says it reached the end. `FROM_PAGE=0` starts over.

**Rate limit:** TVmaze allows at least 20 calls / 10 s per IP. All calls go through one
queue (~18 calls / 10 s) and 429 / 5xx answers are retried with backoff.

---

## Setup

1. Run `sql/2026-12-04_more_drama_fields.sql` once in the Supabase SQL Editor.
2. Repository secrets: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
3. Optional env: `MAX_MINUTES`, `INCLUDED_TYPES`, `INCLUDE_GUEST_CAST=false`,
   `TVMAZE_MIN_INTERVAL_MS`.

The scheduled workflow re-enables itself on every run, so GitHub does not switch it
off after 60 days without commits.

`sql/optional_remove_non_dramas.sql` removes variety/talk/news shows imported by the
old version. Run it only after the backfill, and read it first.

---

 > Data and images are provided by [TVmaze.com](https://www.tvmaze.com) and are licensed under [CC BY-SA](https://creativecommons.org/licenses/by-sa/4.0/).
