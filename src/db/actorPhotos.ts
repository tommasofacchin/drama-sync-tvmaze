// src/db/actorPhotos.ts
// Actors added from Wikipedia that have no photo, and linking them to the
// same person on TVmaze. Schema: sql/2026-12-13b_actor_photos.sql.
import { supabase } from "../supabase/client";
import type { TvmazePerson } from "../tvmaze/client";
import { mapTvmazePersonToActorRow } from "./actor";

export type WikiActor = {
  id: number;
  name: string;
  wiki_key: string;
  wikipedia_title: string | null;
  photo_checked_at: string | null;
};

const PAGE = 1000;

// Wikipedia actors with no TVmaze person, never looked up or not for a while.
export async function readActorsWithoutPhoto(recheckBefore: Date): Promise<WikiActor[]> {
  const rows: WikiActor[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("actor")
      .select("id, name, wiki_key, wikipedia_title, photo_checked_at")
      .is("tvmaze_person_id", null)
      .not("wiki_key", "is", null)
      .or(`photo_checked_at.is.null,photo_checked_at.lt.${recheckBefore.toISOString()}`)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as WikiActor[]));
    if (!data || data.length < PAGE) return rows;
  }
}

export async function markChecked(actorId: number): Promise<void> {
  const { error } = await supabase.from("actor").update({ photo_checked_at: new Date().toISOString() }).eq("id", actorId);
  if (error) throw error;
}

async function actorIdForTvmazePerson(personId: number): Promise<number | null> {
  const { data, error } = await supabase.from("actor").select("id").eq("tvmaze_person_id", personId).limit(1);
  if (error) throw error;
  return data?.[0] ? Number(data[0].id) : null;
}

// Links a Wikipedia actor to a TVmaze person. If we already have that person
// (from another drama), the Wikipedia actor is merged into it: its cast rows,
// follows and posts move over, its key becomes an alias, and it is deleted.
// Returns "linked" or "merged".
export async function linkToTvmaze(actor: WikiActor, person: TvmazePerson): Promise<"linked" | "merged"> {
  const fields = { ...mapTvmazePersonToActorRow(person), photo_checked_at: new Date().toISOString() };
  const existingId = await actorIdForTvmazePerson(person.id);

  if (existingId === null) {
    const { error } = await supabase.from("actor").update(fields).eq("id", actor.id);
    if (error) throw error;
    return "linked";
  }

  // 1. Future Wikipedia runs write to the existing actor.
  const { error: aliasError } = await supabase
    .from("actor_wiki_alias")
    .upsert({ wiki_key: actor.wiki_key, actor_id: existingId }, { onConflict: "wiki_key" });
  if (aliasError) throw aliasError;

  // 2. Cast rows: move them, unless the existing actor is already in that drama.
  const { data: rows, error: rowsError } = await supabase.from("drama_actor").select("drama_id").eq("actor_id", actor.id);
  if (rowsError) throw rowsError;
  const dramaIds = (rows ?? []).map((r: { drama_id: number }) => Number(r.drama_id));
  if (dramaIds.length) {
    const { data: have, error: haveError } = await supabase
      .from("drama_actor")
      .select("drama_id")
      .eq("actor_id", existingId)
      .in("drama_id", dramaIds);
    if (haveError) throw haveError;
    const already = new Set((have ?? []).map((r: { drama_id: number }) => Number(r.drama_id)));
    const move = dramaIds.filter((id) => !already.has(id));
    if (move.length) {
      const { error } = await supabase.from("drama_actor").update({ actor_id: existingId }).eq("actor_id", actor.id).in("drama_id", move);
      if (error) throw error;
    }
  }

  // 3. Follows and posts.
  const { data: follows, error: followsError } = await supabase
    .from("user_follow_actor")
    .select("user_id, created_at")
    .eq("actor_id", actor.id);
  if (followsError) throw followsError;
  if (follows?.length) {
    const { error } = await supabase
      .from("user_follow_actor")
      .upsert(follows.map((f) => ({ ...f, actor_id: existingId })), { onConflict: "user_id,actor_id", ignoreDuplicates: true });
    if (error) throw error;
  }
  const { error: postError } = await supabase.from("post").update({ actor_id: existingId }).eq("actor_id", actor.id);
  if (postError) throw postError;

  // 4. Aliases that pointed to the Wikipedia actor, then the actor itself
  //    (its leftover cast rows and follows go with it).
  const { error: reAliasError } = await supabase.from("actor_wiki_alias").update({ actor_id: existingId }).eq("actor_id", actor.id);
  if (reAliasError) throw reAliasError;
  const { error: deleteError } = await supabase.from("actor").delete().eq("id", actor.id);
  if (deleteError) throw deleteError;
  return "merged";
}
