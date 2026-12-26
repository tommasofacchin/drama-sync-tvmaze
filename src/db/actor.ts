// src/db/actor.ts
import { supabase } from "../supabase/client";
import type { TvmazeCastItem, TvmazePerson } from "../tvmaze/client";
import type { KnownActor } from "../tvmaze/peopleUpdates";
import { normalizeName } from "../wikipedia/cast";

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

// Every actor linked to a TVmaze person.
export async function readTvmazeActors(): Promise<KnownActor[]> {
  const PAGE = 1000;
  const rows: KnownActor[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("actor")
      .select("id, tvmaze_person_id, photo_url, tvmaze_url")
      .not("tvmaze_person_id", "is", null)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as KnownActor[]));
    if (!data || data.length < PAGE) return rows;
  }
}

export async function updateActorFromTvmaze(actorId: number, person: TvmazePerson): Promise<void> {
  const { error } = await supabase.from("actor").update(mapTvmazePersonToActorRow(person)).eq("id", actorId);
  if (error) throw error;
}

// Writes the cast of a drama and removes people TVmaze no longer lists.
// Rows added from Wikipedia (source = 'wikipedia') are left alone, except the
// ones TVmaze now lists itself (same name), which would be duplicates.
export async function replaceDramaActors(dramaId: number, rows: DramaActorRow[], names: string[] = []) {
  if (rows.length === 0) return; // no cast returned: keep what we have
  const { error } = await supabase
    .from("drama_actor")
    // A row Wikipedia added for the same actor becomes a TVmaze row.
    .upsert(rows.map((r) => ({ ...r, source: "tvmaze" })), { onConflict: "drama_id,actor_id" });
  if (error) throw error;

  const keep = rows.map((r) => r.actor_id).join(",");
  const { error: deleteError } = await supabase
    .from("drama_actor")
    .delete()
    .eq("drama_id", dramaId)
    .eq("source", "tvmaze")
    .not("actor_id", "in", `(${keep})`);
  if (deleteError) throw deleteError;

  await removeWikiDuplicates(dramaId, names);
}

// Wikipedia rows of people TVmaze lists itself under another actor row.
async function removeWikiDuplicates(dramaId: number, names: string[]) {
  if (names.length === 0) return;
  const { data, error } = await supabase
    .from("drama_actor")
    .select("actor_id, actor(name)")
    .eq("drama_id", dramaId)
    .eq("source", "wikipedia");
  if (error) throw error;
  const tvmaze = new Set(names.map(normalizeName));
  const dupes = ((data ?? []) as unknown as { actor_id: number; actor: { name: string } | null }[])
    .filter((r) => r.actor?.name && tvmaze.has(normalizeName(r.actor.name)))
    .map((r) => r.actor_id);
  if (dupes.length === 0) return;
  const { error: deleteError } = await supabase
    .from("drama_actor")
    .delete()
    .eq("drama_id", dramaId)
    .eq("source", "wikipedia")
    .in("actor_id", dupes);
  if (deleteError) throw deleteError;
}
