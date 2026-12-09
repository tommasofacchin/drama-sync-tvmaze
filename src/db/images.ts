// src/db/images.ts
// Tables drama_image and drama_image_state (schema in gyul-web/db.sql).
import { supabase } from "../supabase/client";

export type ImageDrama = {
  id: number;
  tvmaze_id: number;
  title: string;
  status: string | null;
  premiered_date: string | null;
};

export type ImageState = { drama_id: number; synced_at: string | null };

export type DramaImageRow = {
  drama_id: number;
  tvmaze_id: number;
  type: string;
  is_main: boolean;
  url: string;
  medium_url: string | null;
  width: number | null;
  height: number | null;
  sort_order: number;
};

const PAGE = 1000;

async function readAll<T>(table: string, columns: string, order: string): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .order(order, { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) return rows;
  }
}

export function readDramasForImages(): Promise<ImageDrama[]> {
  return readAll<ImageDrama>("drama", "id, tvmaze_id, title, status, premiered_date", "id");
}

export async function readImageStates(): Promise<Map<number, ImageState>> {
  const rows = await readAll<ImageState>("drama_image_state", "drama_id, synced_at", "drama_id");
  return new Map(rows.map((r) => [Number(r.drama_id), r]));
}

// Writes the images of one drama. Images TVmaze no longer has are removed;
// the `hidden` flag set by hand is never touched (the upsert does not send it).
export async function saveImages(dramaId: number, rows: DramaImageRow[], keepOld: boolean): Promise<void> {
  if (!keepOld) {
    if (rows.length) {
      const { error } = await supabase.from("drama_image").upsert(rows, { onConflict: "drama_id,tvmaze_id" });
      if (error) throw error;
    }
    let del = supabase.from("drama_image").delete().eq("drama_id", dramaId);
    if (rows.length) del = del.not("tvmaze_id", "in", `(${rows.map((r) => r.tvmaze_id).join(",")})`);
    const { error: delError } = await del;
    if (delError) throw delError;
  }

  const { error } = await supabase.from("drama_image_state").upsert(
    { drama_id: dramaId, synced_at: new Date().toISOString(), image_count: rows.length },
    { onConflict: "drama_id" }
  );
  if (error) throw error;
}
