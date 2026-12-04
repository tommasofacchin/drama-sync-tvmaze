// src/db/drama.ts
import { supabase } from "../supabase/client";
import type { TvmazeShow } from "../tvmaze/client";

export type DramaRow = {
  id?: number;
  tvmaze_id: number;
  title: string;
  original_title: string | null;
  type: string | null;
  language: string | null;
  country: string | null;
  premiered_date: string | null;
  ended_date: string | null;
  status: string | null;
  runtime: number | null;
  network_name: string | null;
  web_channel_name: string | null;
  summary_html: string | null;
  poster_url: string | null;
  poster_medium_url: string | null;
  official_site: string | null;
  tvmaze_url: string | null;
  imdb_id: string | null;
  synced_at: string;
};

// Which kinds of show we keep. TVmaze types include Scripted, Reality,
// Variety, Talk Show, News, Documentary, Animation, Game Show, Sports.
const INCLUDED_TYPES = (process.env.INCLUDED_TYPES || "Scripted")
  .split(",")
  .map((t) => t.trim().toLowerCase())
  .filter(Boolean);

export function showCountry(show: TvmazeShow): string | null {
  return show.network?.country?.code ?? show.webChannel?.country?.code ?? null;
}

// A K-drama: Korean language or a Korean network/platform, and a scripted show.
export function isKDrama(show: TvmazeShow): boolean {
  const korean = show.language === "Korean" || showCountry(show) === "KR";
  const type = String(show.type || "").toLowerCase();
  return korean && INCLUDED_TYPES.includes(type);
}

function koreanTitle(show: TvmazeShow): string | null {
  const akas = show._embedded?.akas ?? [];
  const kr = akas.find((aka) => aka.country?.code === "KR" && aka.name && aka.name !== show.name);
  return kr?.name ?? null;
}

export function mapTvmazeShowToDramaRow(show: TvmazeShow): DramaRow {
  return {
    tvmaze_id: show.id,
    title: show.name,
    original_title: koreanTitle(show),
    type: show.type ?? null,
    language: show.language ?? null,
    country: showCountry(show),
    premiered_date: show.premiered ?? null,
    ended_date: show.ended ?? null,
    status: show.status ?? null,
    runtime: show.runtime ?? show.averageRuntime ?? null,
    network_name: show.network?.name ?? null,
    web_channel_name: show.webChannel?.name ?? null,
    summary_html: show.summary ?? null,
    poster_url: show.image?.original ?? null,
    poster_medium_url: show.image?.medium ?? null,
    official_site: show.officialSite ?? null,
    tvmaze_url: show.url ?? null,
    imdb_id: show.externals?.imdb ?? null,
    synced_at: new Date().toISOString(),
  };
}

export async function upsertDrama(row: DramaRow): Promise<number> {
  const { data, error } = await supabase
    .from("drama")
    .upsert(row, { onConflict: "tvmaze_id" })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as number;
}
