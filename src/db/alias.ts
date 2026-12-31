// drama_alias rows with source 'tvmaze'. The table belongs to the app (db.sql
// in gyul-web); the names added there by hand are never touched.

import { supabase } from "../supabase/client";

export async function replaceTvmazeAliases(dramaId: number, names: string[]) {
  const { data, error } = await supabase
    .from("drama_alias")
    .select("name")
    .eq("drama_id", dramaId)
    .eq("source", "tvmaze");
  if (error) throw error;

  const dropped = (data ?? []).map((r) => r.name as string).filter((n) => !names.includes(n));
  if (dropped.length > 0) {
    const { error: deleteError } = await supabase
      .from("drama_alias")
      .delete()
      .eq("drama_id", dramaId)
      .eq("source", "tvmaze")
      .in("name", dropped);
    if (deleteError) throw deleteError;
  }

  if (names.length === 0) return;
  const { error: insertError } = await supabase.from("drama_alias").upsert(
    names.map((name) => ({ drama_id: dramaId, name, source: "tvmaze" })),
    { onConflict: "drama_id,name", ignoreDuplicates: true }
  );
  if (insertError) throw insertError;
}
