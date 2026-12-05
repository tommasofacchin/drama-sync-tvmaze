// src/jobs/syncOst.ts
//
// Finds the official OST of each drama on Deezer (public API, no key) and
// writes it to drama_ost_track. Runs after the TVmaze sync and picks the
// dramas that are due:
//   * never searched, or albums chosen by hand that are not imported yet;
//   * airing or recent dramas (last 18 months): again every 7 days,
//     because OST parts keep coming out while a drama airs;
//   * older dramas: again every 120 days.
// Albums found by search must also come out near the drama's dates.
// Dramas marked 'verified' or 'hidden' in drama_ost_state are left alone,
// except that hand-picked albums (deezer_album_ids) are always imported.
//
//   npm run ost                    # due dramas, within MAX_MINUTES
//   OST_DRAMA_IDS=12,34 npm run ost  # only these dramas, due or not
//   OST_DRY_RUN=true npm run ost   # search and log, write nothing

import { searchAlbums, fetchAlbum, fetchAlbumTracks, deezerCalls, type DeezerAlbum } from "../deezer/client";
import { pickAlbums, matchAlbum, describeAlbum, inReleaseWindow, isInstrumental, trackKey, type AlbumMatch } from "../ost/match";
import { readDramasForOst, readOstStates, saveOst, type OstDrama, type OstState, type OstTrackRow } from "../db/ost";

const MAX_MINUTES = Number(process.env.MAX_MINUTES || 50);
const DRY_RUN = process.env.OST_DRY_RUN === "true";
const ONLY_IDS = (process.env.OST_DRAMA_IDS || "")
  .split(",")
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isInteger(n) && n > 0);
const DAY = 24 * 3600 * 1000;

function sameIds(a: number[] | null | undefined, b: number[] | null | undefined) {
  const x = [...(a ?? [])].map(Number).sort((p, q) => p - q);
  const y = [...(b ?? [])].map(Number).sort((p, q) => p - q);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

function isRecent(drama: OstDrama, now: number) {
  if (drama.status === "Running" || drama.status === "In Development" || drama.status === "To Be Determined") return true;
  const premiered = drama.premiered_date ? Date.parse(drama.premiered_date) : NaN;
  return Number.isFinite(premiered) && now - premiered < 548 * DAY;
}

function hasOverride(state?: OstState) {
  return Boolean(state?.deezer_album_ids && state.deezer_album_ids.length);
}

function isDue(drama: OstDrama, state: OstState | undefined, now: number) {
  if (hasOverride(state)) return !sameIds(state!.deezer_album_ids, state!.imported_album_ids);
  if (!state || !state.searched_at) return state?.status !== "hidden" && state?.status !== "verified";
  if (state.status !== "auto") return false;
  const age = now - Date.parse(state.searched_at);
  return age > (isRecent(drama, now) ? 7 : 120) * DAY;
}

async function findAlbums(drama: OstDrama): Promise<{ albums: AlbumMatch[]; results: number }> {
  const queries = [`${drama.title} OST`, `${drama.title} Original Soundtrack`];
  if (drama.original_title) queries.push(`${drama.original_title} OST`);
  const ref = { title: drama.title, originalTitle: drama.original_title };
  const candidates = new Map<number, DeezerAlbum>();
  let results = 0;
  for (const q of queries) {
    const found = await searchAlbums(q);
    results += found.length;
    for (const album of found) {
      if (!candidates.has(album.id) && matchAlbum(album, ref)) candidates.set(album.id, album);
    }
  }

  // Search results have no release date: read it, and drop albums released
  // far from the drama's dates (another work with the same name).
  const inWindow: DeezerAlbum[] = [];
  for (const album of candidates.values()) {
    const full = await fetchAlbum(album.id);
    const season = matchAlbum(album, ref)?.season ?? null;
    if (full && !inReleaseWindow(full.release_date, drama, season)) {
      console.log(`    - skipped "${album.title}" [${album.id}], released ${full.release_date}`);
      continue;
    }
    inWindow.push(full ? { ...album, release_date: full.release_date, label: full.label } : album);
  }
  return { albums: pickAlbums(inWindow, ref), results };
}

async function handPicked(ids: number[]): Promise<AlbumMatch[]> {
  const albums: AlbumMatch[] = [];
  for (const id of ids) {
    const album = await fetchAlbum(Number(id));
    if (album) albums.push(describeAlbum(album));
    else console.warn(`    album ${id} not found on Deezer`);
  }
  return albums;
}

async function buildTracks(dramaId: number, albums: AlbumMatch[]): Promise<OstTrackRow[]> {
  const rows: OstTrackRow[] = [];
  const seen = new Set<string>();
  for (const m of albums) {
    const tracks = await fetchAlbumTracks(m.album.id);
    for (const t of tracks) {
      const key = trackKey(t);
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({
        drama_id: dramaId,
        source: "deezer",
        source_track_id: t.id,
        source_album_id: m.album.id,
        title: (t.title || "").slice(0, 255),
        artist: t.artist?.name?.slice(0, 255) || m.album.artist?.name?.slice(0, 255) || null,
        album_title: m.album.title?.slice(0, 255) || null,
        season: m.season,
        part_number: m.part,
        sort_order: rows.length,
        duration_sec: typeof t.duration === "number" ? t.duration : null,
        is_instrumental: isInstrumental(t),
        has_preview: Boolean(t.preview),
        cover_url: m.album.cover_medium || null,
        link_url: t.link || (t.id ? `https://www.deezer.com/track/${t.id}` : null),
      });
    }
  }
  return rows;
}

async function main() {
  const startedAt = Date.now();
  const deadline = startedAt + MAX_MINUTES * 60_000;
  const now = Date.now();

  const [dramas, states] = await Promise.all([readDramasForOst(), readOstStates()]);
  const due = dramas
    .filter((d) => (ONLY_IDS.length ? ONLY_IDS.includes(Number(d.id)) : isDue(d, states.get(Number(d.id)), now)))
    .sort((a, b) => {
      // Never searched first, then recent dramas, then newest premiere.
      const sa = states.get(Number(a.id))?.searched_at ? 1 : 0;
      const sb = states.get(Number(b.id))?.searched_at ? 1 : 0;
      if (sa !== sb) return sa - sb;
      const ra = isRecent(a, now) ? 0 : 1;
      const rb = isRecent(b, now) ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return String(b.premiered_date || "").localeCompare(String(a.premiered_date || ""));
    });

  console.log(`OST sync: ${due.length} of ${dramas.length} dramas due${DRY_RUN ? " (dry run)" : ""}`);

  let done = 0, withOst = 0, failed = 0, tracksTotal = 0;
  for (const drama of due) {
    if (Date.now() > deadline) {
      console.log(`Time budget of ${MAX_MINUTES} min reached; the next run continues from here.`);
      break;
    }
    const state = states.get(Number(drama.id));
    try {
      const override = hasOverride(state);
      const search = override ? null : await findAlbums(drama);
      const albums = override ? await handPicked(state!.deezer_album_ids!) : search!.albums;
      const tracks = await buildTracks(Number(drama.id), albums);

      // The job may replace tracks for 'auto' dramas and for hand-picked albums.
      let replace = override || !state || state.status === "auto";
      // A search where Deezer returns nothing at all (a hiccup) does not wipe
      // tracks found before; albums rejected by the rules do.
      if (replace && search && search.results === 0 && (state?.matched_tracks || 0) > 0) {
        console.log(`  ~ ${drama.title}: Deezer returned nothing, keeping the ${state!.matched_tracks} tracks found before`);
        replace = false;
      }

      const label = albums.map((m) => `${m.album.title} [${m.album.id}]`).join(" · ");
      console.log(`  ${tracks.length ? "✓" : "·"} ${drama.title} (#${drama.id}): ${albums.length} albums, ${tracks.length} tracks${label ? ` — ${label}` : ""}`);

      if (!DRY_RUN) await saveOst(Number(drama.id), tracks, albums.map((m) => m.album.id), replace);
      done++;
      if (tracks.length) withOst++;
      tracksTotal += tracks.length;
    } catch (error) {
      failed++;
      console.error(`  ✗ ${drama.title} (#${drama.id}):`, error instanceof Error ? error.message : error);
      if (failed >= 20) throw new Error("Too many failures in one run, stopping.");
    }
  }

  console.log(
    `Done: ${done}/${due.length} searched, ${withOst} with an OST, ${tracksTotal} tracks, ${failed} failed, ` +
      `${deezerCalls} Deezer calls, ${Math.round((Date.now() - startedAt) / 1000)}s`
  );
}

main().catch((err) => {
  console.error("OST sync failed:", err);
  process.exit(1);
});
