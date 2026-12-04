// src/db/genre.ts
import { supabase } from "../supabase/client";

const genreIds = new Map<string, number>();

export async function genreId(name: string): Promise<number> {
  const cached = genreIds.get(name);
  if (cached) return cached;
  const { data, error } = await supabase
    .from("genre")
    .upsert({ name }, { onConflict: "name" })
    .select("id")
    .single();
  if (error) throw error;
  genreIds.set(name, data.id as number);
  return data.id as number;
}

// Writes the genres of a drama and removes the ones TVmaze dropped.
export async function replaceDramaGenres(dramaId: number, names: string[]) {
  const clean = Array.from(new Set(names.map((n) => n.trim()).filter(Boolean)));
  if (clean.length === 0) return;
  const ids: number[] = [];
  for (const name of clean) ids.push(await genreId(name));

  const { error } = await supabase
    .from("drama_genre")
    .upsert(ids.map((genre_id) => ({ drama_id: dramaId, genre_id })), { onConflict: "drama_id,genre_id" });
  if (error) throw error;

  const { error: deleteError } = await supabase
    .from("drama_genre")
    .delete()
    .eq("drama_id", dramaId)
    .not("genre_id", "in", `(${ids.join(",")})`);
  if (deleteError) throw deleteError;
}
