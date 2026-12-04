// src/db/episode.ts
import { supabase } from "../supabase/client";
import type { TvmazeEpisode } from "../tvmaze/client";

export type EpisodeRow = {
  drama_id: number;
  tvmaze_id: number;
  name: string;
  season: number;
  number: number;
  airdate: string | null;
  runtime: number | null;
  image_url: string | null;
  summary: string | null;
};

export function mapTvmazeEpisodeToEpisodeRow(dramaId: number, episode: TvmazeEpisode): EpisodeRow | null {
  if (!episode.season || !episode.number || episode.season <= 0 || episode.number <= 0) {
    return null;
  }
  const airdate = episode.airdate && episode.airdate.trim() !== "" ? episode.airdate : null;
  return {
    drama_id: dramaId,
    tvmaze_id: episode.id,
    name: episode.name?.trim() || `Episode ${episode.number}`,
    season: episode.season,
    number: episode.number,
    airdate,
    runtime: episode.runtime ?? null,
    image_url: episode.image?.medium ?? episode.image?.original ?? null,
    summary: episode.summary ?? null,
  };
}

// Writes the episode list of a drama and removes episodes TVmaze dropped.
export async function replaceEpisodes(dramaId: number, rows: EpisodeRow[]): Promise<void> {
  if (rows.length === 0) return; // no episodes returned: keep what we have

  const unique = Array.from(new Map(rows.map((r) => [`${r.season}-${r.number}`, r])).values());
  const { error } = await supabase
    .from("episode")
    .upsert(unique, { onConflict: "drama_id,season,number" });
  if (error) throw error;

  const { data: existing, error: readError } = await supabase
    .from("episode")
    .select("id, season, number")
    .eq("drama_id", dramaId);
  if (readError) throw readError;

  const wanted = new Set(unique.map((r) => `${r.season}-${r.number}`));
  const stale = (existing ?? [])
    .filter((r: { season: number; number: number }) => !wanted.has(`${r.season}-${r.number}`))
    .map((r: { id: number }) => r.id);
  if (stale.length === 0) return;

  const { error: deleteError } = await supabase.from("episode").delete().in("id", stale);
  if (deleteError) throw deleteError;
}
