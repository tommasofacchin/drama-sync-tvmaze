// src/db/actor.ts
import { supabase } from "../supabase/client";
import type { TvmazeCastItem, TvmazePerson } from "../tvmaze/client";

export type ActorRow = {
  id?: number;
  tvmaze_person_id: number;
  name: string;
  country: string | null;
  birthday: string | null;
  deathday: string | null;
  gender: string | null;
  photo_url: string | null;
  photo_original_url: string | null;
  tvmaze_url: string | null;
};

export type DramaActorRow = {
  drama_id: number;
  actor_id: number;
  character_name: string | null;
  billing_order: number | null;
  is_guest: boolean;
  is_voice: boolean;
};

export function mapTvmazePersonToActorRow(person: TvmazePerson): ActorRow {
  return {
    tvmaze_person_id: person.id,
    name: person.name,
    country: person.country?.code ?? null,
    birthday: person.birthday ?? null,
    deathday: person.deathday ?? null,
    gender: person.gender ?? null,
    photo_url: person.image?.medium ?? person.image?.original ?? null,
    photo_original_url: person.image?.original ?? null,
    tvmaze_url: person.url ?? null,
  };
}

export function mapCastItemToDramaActorRow(
  dramaId: number,
  actorId: number,
  item: TvmazeCastItem,
  order: number,
  isGuest: boolean
): DramaActorRow {
  return {
    drama_id: dramaId,
    actor_id: actorId,
    character_name: item.character?.name ?? null,
    billing_order: order,
    is_guest: isGuest,
    is_voice: Boolean(item.voice),
  };
}

// Upserts many actors in one request; returns tvmaze_person_id -> actor.id.
export async function upsertActors(rows: ActorRow[]): Promise<Map<number, number>> {
  const ids = new Map<number, number>();
  const unique = Array.from(new Map(rows.map((r) => [r.tvmaze_person_id, r])).values());
  for (let i = 0; i < unique.length; i += 500) {
    const chunk = unique.slice(i, i + 500);
    const { data, error } = await supabase
      .from("actor")
      .upsert(chunk, { onConflict: "tvmaze_person_id" })
      .select("id, tvmaze_person_id");
    if (error) throw error;
    (data ?? []).forEach((r: { id: number; tvmaze_person_id: number }) => ids.set(r.tvmaze_person_id, r.id));
  }
  return ids;
}

// Writes the cast of a drama and removes people TVmaze no longer lists.
export async function replaceDramaActors(dramaId: number, rows: DramaActorRow[]) {
  if (rows.length === 0) return; // no cast returned: keep what we have
  const { error } = await supabase
    .from("drama_actor")
    .upsert(rows, { onConflict: "drama_id,actor_id" });
  if (error) throw error;

  const keep = rows.map((r) => r.actor_id).join(",");
  const { error: deleteError } = await supabase
    .from("drama_actor")
    .delete()
    .eq("drama_id", dramaId)
    .not("actor_id", "in", `(${keep})`);
  if (deleteError) throw deleteError;
}
