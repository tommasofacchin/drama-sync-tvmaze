// src/deezer/client.ts
//
// Public Deezer API client (no key needed). Deezer allows about 50 calls every
// 5 seconds; we stay well below that with one queue, and retry its quota error
// (code 4) and network or 5xx errors with backoff.

const DEEZER_BASE_URL = "https://api.deezer.com";
const MIN_INTERVAL_MS = Number(process.env.DEEZER_MIN_INTERVAL_MS || 150);
const MAX_ATTEMPTS = 6;

export type DeezerArtist = { id: number; name: string };

export type DeezerAlbum = {
  id: number;
  title: string;
  link?: string;
  cover_medium?: string;
  nb_tracks?: number;
  record_type?: string; // album | ep | single | compile
  release_date?: string; // only from /album/{id}
  label?: string;
  artist?: DeezerArtist;
};

export type DeezerTrack = {
  id: number;
  title: string;
  title_short?: string;
  title_version?: string;
  link?: string;
  duration?: number;
  preview?: string;
  readable?: boolean;
  artist?: DeezerArtist;
};

type Page<T> = { data?: T[]; total?: number; next?: string };
type DeezerError = { error?: { type?: string; message?: string; code?: number } };

let lastCallAt = 0;
let queue: Promise<void> = Promise.resolve();
export let deezerCalls = 0;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function takeSlot(): Promise<void> {
  const slot = queue.then(async () => {
    const wait = lastCallAt + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastCallAt = Date.now();
  });
  queue = slot.catch(() => undefined);
  return slot;
}

function backoff(attempt: number) {
  return Math.min(30_000, 1_500 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 400);
}

async function get<T>(path: string): Promise<T | null> {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    await takeSlot();
    deezerCalls++;
    let res: Response;
    try {
      res = await fetch(`${DEEZER_BASE_URL}${path}`, { headers: { Accept: "application/json" } });
    } catch (error) {
      if (attempt === MAX_ATTEMPTS) throw error;
      await sleep(backoff(attempt));
      continue;
    }

    if (res.status === 429 || res.status >= 500) {
      await sleep(backoff(attempt));
      continue;
    }
    if (!res.ok) throw new Error(`Deezer ${res.status} on ${path}`);

    const json = (await res.json()) as T & DeezerError;
    if (json && json.error) {
      if (json.error.code === 4) { // quota exceeded
        await sleep(backoff(attempt));
        continue;
      }
      if (json.error.code === 800) return null; // no data
      throw new Error(`Deezer error on ${path}: ${json.error.message || json.error.type}`);
    }
    return json;
  }
  throw new Error(`Deezer gave up on ${path} after ${MAX_ATTEMPTS} attempts`);
}

export async function searchAlbums(query: string, limit = 50): Promise<DeezerAlbum[]> {
  const page = await get<Page<DeezerAlbum>>(`/search/album?q=${encodeURIComponent(query)}&limit=${limit}`);
  return page?.data ?? [];
}

export async function fetchAlbum(id: number): Promise<DeezerAlbum | null> {
  return get<DeezerAlbum>(`/album/${id}`);
}

export async function fetchAlbumTracks(id: number): Promise<DeezerTrack[]> {
  const page = await get<Page<DeezerTrack>>(`/album/${id}/tracks?limit=200`);
  return page?.data ?? [];
}
