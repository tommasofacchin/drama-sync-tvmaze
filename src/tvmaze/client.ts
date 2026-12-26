// src/tvmaze/client.ts
//
// TVmaze API client. TVmaze allows at least 20 calls every 10 seconds per IP
// and answers 429 above that, so every call goes through one queue that keeps
// us under ~18 calls / 10 s, and 429 / 5xx / network errors are retried with
// backoff instead of stopping the whole job.

const TVMAZE_BASE_URL = "https://api.tvmaze.com";
const USER_AGENT =
  "gyul-drama-sync/2.0 (+https://github.com/tommasofacchin/drama-sync-tvmaze)";
const MIN_INTERVAL_MS = Number(process.env.TVMAZE_MIN_INTERVAL_MS || 560);
const MAX_ATTEMPTS = 7;

type Image = { medium?: string | null; original?: string | null } | null;
type Country = { code?: string | null; name?: string | null } | null;
type Channel = { id?: number; name?: string | null; country?: Country } | null;

export type TvmazePerson = {
  id: number;
  url?: string | null;
  name: string;
  country?: Country;
  birthday?: string | null;
  deathday?: string | null;
  gender?: string | null;
  image?: Image;
};

export type TvmazeCastItem = {
  person: TvmazePerson;
  character?: { id?: number; name?: string | null } | null;
  self?: boolean;
  voice?: boolean;
};

export type TvmazeEpisode = {
  id: number;
  name: string;
  season: number;
  number: number | null;
  type?: string | null;
  airdate?: string | null;
  runtime?: number | null;
  image?: Image;
  summary?: string | null;
  _embedded?: { guestcast?: TvmazeCastItem[] };
};

export type TvmazeSeason = { id: number; number: number; episodeOrder?: number | null };

export type TvmazeShow = {
  id: number;
  url?: string | null;
  name: string;
  type?: string | null;
  language: string | null;
  genres?: string[];
  status: string | null;
  runtime?: number | null;
  averageRuntime?: number | null;
  premiered: string | null;
  ended?: string | null;
  officialSite?: string | null;
  network?: Channel;
  webChannel?: Channel;
  externals?: { imdb?: string | null } | null;
  image?: Image;
  summary: string | null;
  updated?: number;
  _embedded?: {
    cast?: TvmazeCastItem[];
    episodes?: TvmazeEpisode[];
    seasons?: TvmazeSeason[];
    akas?: { name: string; country?: Country }[];
  };
};

let lastCallAt = 0;
let queue: Promise<void> = Promise.resolve();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Serialises calls and spaces them out.
function takeSlot(): Promise<void> {
  const slot = queue.then(async () => {
    const wait = lastCallAt + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastCallAt = Date.now();
  });
  queue = slot.catch(() => undefined);
  return slot;
}

export let apiCalls = 0;

// GET a TVmaze path. Returns null on 404.
async function get<T>(path: string): Promise<T | null> {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    await takeSlot();
    apiCalls++;
    let res: Response;
    try {
      res = await fetch(`${TVMAZE_BASE_URL}${path}`, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      });
    } catch (error) {
      if (attempt === MAX_ATTEMPTS) throw error;
      await sleep(backoff(attempt));
      continue;
    }

    if (res.status === 404) return null;
    if (res.ok) return (await res.json()) as T;

    if (res.status === 429 || res.status >= 500) {
      const retryAfter = Number(res.headers.get("retry-after"));
      const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : backoff(attempt);
      console.warn(`TVmaze ${res.status} on ${path}, retrying in ${Math.round(wait / 1000)}s (attempt ${attempt})`);
      await sleep(wait);
      continue;
    }

    throw new Error(`TVmaze ${res.status} on ${path}: ${await res.text()}`);
  }
  throw new Error(`TVmaze gave up on ${path} after ${MAX_ATTEMPTS} attempts`);
}

function backoff(attempt: number) {
  return Math.min(60_000, 2_000 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 500);
}

// Every show id with its last update (unix seconds).
export async function fetchAllShowUpdates(): Promise<Record<string, number>> {
  return (await get<Record<string, number>>("/updates/shows")) ?? {};
}

export async function fetchShow(id: number): Promise<TvmazeShow | null> {
  return get<TvmazeShow>(`/shows/${id}`);
}

// One call for the show, its cast, episodes, seasons and alternative titles.
export async function fetchShowWithDetails(id: number): Promise<TvmazeShow | null> {
  const embeds = ["cast", "episodes", "seasons", "akas"].map((e) => `embed[]=${e}`).join("&");
  return get<TvmazeShow>(`/shows/${id}?${embeds}`);
}

// Episodes of one season with their guest cast: one call per season
// instead of one per episode.
export async function fetchSeasonEpisodesWithGuestCast(seasonId: number): Promise<TvmazeEpisode[]> {
  return (await get<TvmazeEpisode[]>(`/seasons/${seasonId}/episodes?embed=guestcast`)) ?? [];
}

export type TvmazeImageSize = { url: string; width?: number | null; height?: number | null };
export type TvmazeShowImage = {
  id: number;
  type: string | null; // poster, banner, background, typography, or null
  main: boolean;
  resolutions: { original?: TvmazeImageSize; medium?: TvmazeImageSize };
};

// Every image of a show (posters, backgrounds, banners). Null if the show is gone.
export async function fetchShowImages(id: number): Promise<TvmazeShowImage[] | null> {
  return get<TvmazeShowImage[]>(`/shows/${id}/images`);
}

// Show index, 250 shows per page. Null once past the last page.
export async function fetchShowIndexPage(page: number): Promise<TvmazeShow[] | null> {
  return get<TvmazeShow[]>(`/shows?page=${page}`);
}

export type TvmazeAka = { name: string; country?: Country };

// Alternative titles of a show. Null if the show is gone.
export async function fetchShowAkas(id: number): Promise<TvmazeAka[] | null> {
  return get<TvmazeAka[]>(`/shows/${id}/akas`);
}

// Every person id with its last update (unix seconds).
export async function fetchAllPeopleUpdates(): Promise<Record<string, number>> {
  return (await get<Record<string, number>>("/updates/people")) ?? {};
}

export async function fetchPerson(id: number): Promise<TvmazePerson | null> {
  return get<TvmazePerson>(`/people/${id}`);
}

// People search: up to 10 results, best first.
export async function searchPeople(name: string): Promise<TvmazePerson[]> {
  const res = await get<{ score: number; person: TvmazePerson }[]>(`/search/people?q=${encodeURIComponent(name)}`);
  return (res ?? []).map((r) => r.person);
}
