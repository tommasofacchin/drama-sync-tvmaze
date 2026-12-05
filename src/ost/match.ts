// src/ost/match.ts
//
// Decides which Deezer albums are the official OST of a drama. Pure functions,
// no API calls, so the rules are easy to test (see src/ost/match.test.ts).
//
// Official K-drama OST releases are named in a few regular ways:
//   "Queen of Tears (Original Television Soundtrack), Pt.4"
//   "Crash Landing on You OST Part 11"
//   "Lovely Runner, Pt. 1 (Original Soundtrack)"
//   "HOSPITAL PLAYLIST Season2, Pt. 4 (Original Television Soundtrack)"
//   "Melting (A Business Proposal OST Part.4)"      <- song title first
// Covers and fan albums use the same words, so they are filtered by
// keywords (piano, cover, live...), a few cover-only artists, and by
// requiring the name before "OST" to be exactly the drama title.

import type { DeezerAlbum, DeezerTrack } from "../deezer/client";

export type DramaRef = { title: string; originalTitle?: string | null };

export type AlbumMatch = {
  album: DeezerAlbum;
  season: number | null;
  part: number | null;
  kind: "part" | "full";
};

const OFFICIAL = /(\bo\.?s\.?t\b\.?|original\s+(?:television\s+|tv\s+|drama\s+|series\s+)?sound\s?track|사운드트랙)/i;
const NAME_END = /\s*(?:\(|\||,|\s-\s|\bo\.?s\.?t\b|\bpt\b\.?\s*\d|\bpart\b\.?\s*\d|\boriginal\s+(?:television\s+|tv\s+|drama\s+|series\s+)?sound\s?track)/i;
const PAREN_FORM = /\(([^()]*?)\s+(?:o\.?s\.?t\b\.?|original\s+(?:television\s+)?sound\s?track)([^()]*)\)/i;
const PAREN_TAIL = /\b(part|pt|special|bonus)\b/i;
const SEASON_SUFFIX = /\s*(?:season|시즌)\s*(\d+)\s*$/i;
const PART = /\b(?:part|pt)\b\.?\s*(\d+)/i;

const EXCLUDE = new RegExp(
  [
    "piano", "guitar", "violin", "cello", "kalimba", "ukulele", "acoustic", "orgel", "music\\s*box",
    "lo-?fi", "8-?bit", "lullaby", "karaoke", "cover", "covers", "inspired", "fan[\\s-]?made",
    "tribute", "live", "remix", "remixes", "version", "ver\\.", "medley", "mashup",
    "best", "collection", "compilation", "kpop ost", "k-pop ost", "ost album",
    "피아노", "커버", "오르골", "기타", "연주",
  ].map((w) => `(?:^|[^\\p{L}\\p{N}])${w}(?=$|[^\\p{L}\\p{N}])`).join("|"),
  "iu"
);

// Artists that only publish covers or unofficial compilations. Add more with
// the env var OST_EXCLUDED_ARTISTS="Name one,Name two".
const EXCLUDED_ARTISTS = new Set(
  [
    "K-Drama Music", "Kairos Covers", "Relivka", "SoundNJoy", "Ragakov", "Shin Giwon Piano",
    "Vita", "Five Sense", "3Min Echo", "Jô Marcos",
    ...(process.env.OST_EXCLUDED_ARTISTS || "").split(","),
  ]
    .map((s) => norm(s))
    .filter(Boolean)
);
// "Original Soundtrack from the Netflix Series" is fine; "from ACID Vynil",
// "from the Webtoon ...", "from \"Pit Babe\"" or "Soundtrack of Running Man
// Philippines" are another work with the same name.
const PLATFORM = /(netflix|disney|coupang|prime\s*video|amazon|tving|wavve|apple\s*tv|kakao|viki|hulu|jtbc|tvn|sbs|kbs|mbc|ena|ocn)/i;
const OTHER_WORK = /\b(?:from|of)\b\s+(?:the\s+)?(.{0,40})/i;

const EXCLUDED_ARTIST_WORDS = /(piano|cover|music\s*box|orgel|lo-?fi|karaoke|lullaby|relax|study)/i;

export function norm(s: string | null | undefined): string {
  return (s || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/^(?:the|a|an)\s+/, "")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function dramaNames(drama: DramaRef): Set<string> {
  const names = new Set<string>();
  for (const t of [drama.title, drama.originalTitle]) {
    const n = norm(t);
    if (n) names.add(n);
  }
  return names;
}

function parseName(raw: string): { name: string; season: number | null } {
  let name = raw.trim();
  let season: number | null = null;
  const s = name.match(SEASON_SUFFIX);
  if (s) {
    season = Number(s[1]);
    name = name.slice(0, s.index).trim();
  }
  return { name, season };
}

// Name of the drama an album says it belongs to, or null if it does not
// look like an OST release at all.
export function albumDramaName(title: string): { name: string; season: number | null } | null {
  if (!OFFICIAL.test(title)) return null;

  // Song title first: "Melting (A Business Proposal OST Part.4)".
  const paren = title.match(PAREN_FORM);
  if (paren && paren[1].trim() && PAREN_TAIL.test(paren[2] || "")) {
    const before = title.slice(0, paren.index).trim();
    // Only when something comes before the brackets (a song title).
    if (before) return parseName(paren[1]);
  }

  const end = title.search(NAME_END);
  if (end <= 0) return null;
  return parseName(title.slice(0, end));
}

export function matchAlbum(album: DeezerAlbum, drama: DramaRef): AlbumMatch | null {
  const parsed = albumDramaName(album.title || "");
  if (!parsed) return null;
  if (!dramaNames(drama).has(norm(parsed.name))) return null;

  // Exclusion words count only when they are not part of the drama title
  // ("Live" is also a drama).
  const titleWithoutName = album.title.replace(parsed.name, " ");
  if (EXCLUDE.test(titleWithoutName)) return null;

  // Only what follows the drama name: a song title before it may say "of".
  const nameAt = album.title.indexOf(parsed.name);
  const afterName = nameAt >= 0 ? album.title.slice(nameAt + parsed.name.length) : album.title;
  const other = afterName.match(OTHER_WORK);
  if (other && !PLATFORM.test(other[1])) return null;

  const artist = album.artist?.name || "";
  if (EXCLUDED_ARTISTS.has(norm(artist)) || EXCLUDED_ARTIST_WORDS.test(artist)) return null;

  const partMatch = album.title.match(PART);
  const part = partMatch ? Number(partMatch[1]) : null;
  const type = (album.record_type || "").toLowerCase();
  const kind: AlbumMatch["kind"] =
    part === null && (type === "album" || type === "compile") && (album.nb_tracks || 0) >= 8 ? "full" : "part";

  return { album, season: parsed.season, part, kind };
}

// For albums chosen by hand (drama_ost_state.deezer_album_ids): no filters,
// only the season and part read from the title.
export function describeAlbum(album: DeezerAlbum): AlbumMatch {
  const parsed = albumDramaName(album.title || "");
  const partMatch = (album.title || "").match(PART);
  return { album, season: parsed?.season ?? null, part: partMatch ? Number(partMatch[1]) : null, kind: "part" };
}

// From every search result, the albums to import: per season the parts
// (singles, specials) when there are any, otherwise the full album(s).
export function pickAlbums(results: DeezerAlbum[], drama: DramaRef): AlbumMatch[] {
  const seen = new Set<number>();
  const matches: AlbumMatch[] = [];
  for (const album of results) {
    if (seen.has(album.id)) continue;
    seen.add(album.id);
    const m = matchAlbum(album, drama);
    if (m) matches.push(m);
  }

  const bySeason = new Map<number, AlbumMatch[]>();
  for (const m of matches) {
    const key = m.season ?? 1;
    if (!bySeason.has(key)) bySeason.set(key, []);
    bySeason.get(key)!.push(m);
  }

  const picked: AlbumMatch[] = [];
  for (const group of bySeason.values()) {
    const parts = group.filter((m) => m.kind === "part");
    // Two releases called "Part 1" for the same season are usually a remake
    // or a re-release: keep the oldest (lowest Deezer id).
    const byPart = new Map<number, AlbumMatch>();
    const rest: AlbumMatch[] = [];
    for (const m of parts.length ? parts : group) {
      if (m.part === null) { rest.push(m); continue; }
      const prev = byPart.get(m.part);
      if (!prev || m.album.id < prev.album.id) byPart.set(m.part, m);
    }
    picked.push(...byPart.values(), ...rest);
  }
  return picked.sort(
    (a, b) =>
      (a.season ?? 1) - (b.season ?? 1) ||
      (a.part ?? 999) - (b.part ?? 999) ||
      a.album.id - b.album.id
  );
}

// A drama's OST comes out from a few months before the premiere to a couple
// of years after the end (later seasons can come years after). Albums outside
// that window belong to another work with the same name ("Lost", "Anna").
export function inReleaseWindow(
  releaseDate: string | null | undefined,
  drama: { premiered_date?: string | null; ended_date?: string | null },
  season: number | null
): boolean {
  const release = releaseDate ? Date.parse(releaseDate) : NaN;
  const premiered = drama.premiered_date ? Date.parse(drama.premiered_date) : NaN;
  if (!Number.isFinite(release) || !Number.isFinite(premiered)) return true;
  const ended = drama.ended_date ? Date.parse(drama.ended_date) : NaN;
  const day = 24 * 3600 * 1000;
  const start = premiered - 180 * day;
  const end = (Number.isFinite(ended) ? Math.max(ended, premiered) : premiered) + (2 + (season && season > 1 ? 4 : 0)) * 365 * day;
  return release >= start && release <= end;
}

export function isInstrumental(track: DeezerTrack): boolean {
  const text = `${track.title || ""} ${track.title_version || ""}`;
  return /(?:^|[^\p{L}])(inst\.?|instrumental|mr)(?=$|[^\p{L}])/iu.test(text) || /반주/.test(text);
}

// Same song on two releases (a part and a special, say): keep the first.
export function trackKey(track: DeezerTrack): string {
  return `${norm(track.title_short || track.title)}|${norm(track.title_version)}|${norm(track.artist?.name)}`;
}
