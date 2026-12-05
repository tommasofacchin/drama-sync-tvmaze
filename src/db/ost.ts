// src/db/ost.ts
// Tables drama_ost_state and drama_ost_track (schema in gyul-web/db.sql).
import { supabase } from "../supabase/client";

export type OstStatus = "auto" | "verified" | "hidden";

export type OstState = {
  drama_id: number;
  status: OstStatus;
  deezer_album_ids: number[] | null;
  imported_album_ids: number[] | null;
  matched_albums: number;
  matched_tracks: number;
  searched_at: string | null;
};

export type OstDrama = {
  id: number;
  title: string;
  original_title: string | null;
  status: string | null;
  premiered_date: string | null;
  ended_date: string | null;
};

export type OstTrackRow = {
  drama_id: number;
  source: "deezer";
  source_track_id: number;
  source_album_id: number;
  title: string;
  artist: string | null;
  album_title: string | null;
  season: number | null;
  part_number: number | null;
  sort_order: number;
  duration_sec: number | null;
  is_instrumental: boolean;
  has_preview: boolean;
  cover_url: string | null;
  link_url: string | null;
};

const PAGE = 1000;

async function readAll<T>(table: string, columns: string): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .order(table === "drama" ? "id" : "drama_id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) return rows;
  }
}

export function readDramasForOst(): Promise<OstDrama[]> {
  return readAll<OstDrama>("drama", "id, title, original_title, status, premiered_date, ended_date");
}

export async function readOstStates(): Promise<Map<number, OstState>> {
  const rows = await readAll<OstState>(
    "drama_ost_state",
    "drama_id, status, deezer_album_ids, imported_album_ids, matched_albums, matched_tracks, searched_at"
  );
  return new Map(rows.map((r) => [Number(r.drama_id), r]));
}

// Replaces the tracks of one drama and records the search.
export async function saveOst(
  dramaId: number,
  tracks: OstTrackRow[],
  albumIds: number[],
  replaceTracks: boolean
): Promise<void> {
  if (replaceTracks) {
    const { error: delError } = await supabase.from("drama_ost_track").delete().eq("drama_id", dramaId);
    if (delError) throw delError;
    if (tracks.length) {
      const { error: insError } = await supabase.from("drama_ost_track").insert(tracks);
      if (insError) throw insError;
    }
  }

  const state: Record<string, unknown> = {
    drama_id: dramaId,
    searched_at: new Date().toISOString(),
  };
  if (replaceTracks) {
    state.imported_album_ids = albumIds;
    state.matched_albums = albumIds.length;
    state.matched_tracks = tracks.length;
  }
  const { error } = await supabase.from("drama_ost_state").upsert(state, { onConflict: "drama_id" });
  if (error) throw error;
}
