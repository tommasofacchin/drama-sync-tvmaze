// src/db/syncState.ts
import { supabase } from "../supabase/client";

export async function getSyncState(source: string): Promise<number | null> {
  const { data, error } = await supabase
    .from("external_sync_state")
    .select("last_since")
    .eq("source", source)
    .maybeSingle();
  if (error) throw error;
  return data ? (data.last_since as number | null) : null;
}

export async function setSyncState(source: string, value: number): Promise<void> {
  const { error } = await supabase
    .from("external_sync_state")
    .upsert(
      { source, last_since: value, updated_at: new Date().toISOString() },
      { onConflict: "source" }
    );
  if (error) throw error;
}
