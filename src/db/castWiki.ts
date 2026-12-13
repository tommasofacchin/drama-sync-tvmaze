// src/db/castWiki.ts
// Cast rows from Wikipedia (drama_actor.source = 'wikipedia'), the actors
// they point to, and drama_cast_wiki_state. Schema: sql/2026-12-13_wikipedia_cast.sql.
import { supabase } from "../supabase/client";

export type CastDrama = {
  id: number;
  tvmaze_id: number;
  title: string;
  original_title: string | null;
  status: string | null;
  premiered_date: string | null;
};

export type CastState = {
  drama_id: number;
  status: string;
  checked_at: string | null;
  hidden: boolean;
};

export type ExistingCast = { tvmazeNames: string[]; wikiCount: number };

export type WikiActorInput = {
  wiki_key: string;
  name: string;
  wikidata_id: string | null;
  wikipedia_title: string | null;
};

export type WikiCastRowInput = {
  wiki_key: string;
  character_name: string | null;
  billing_order: number;
  is_guest: boolean;
};

export type StateRow = {
  drama_id: number;
  status: string;
  wiki_title: string | null;
  revid: number | null;
  found: number;
  added: number;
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

export function readDramasForCast(): Promise<CastDrama[]> {
  return readAll<CastDrama>("drama", "id, tvmaze_id, title, original_title, status, premiered_date", "id");
}

export async function readCastStates(): Promise<Map<number, CastState>> {
  const rows = await readAll<CastState>("drama_cast_wiki_state", "drama_id, status, checked_at, hidden", "drama_id");
  return new Map(rows.map((r) => [Number(r.drama_id), r]));
}

// Every drama's current cast: the TVmaze names (to skip people TVmaze already
// has) and how many rows came from Wikipedia.
export async function readExistingCast(): Promise<Map<number, ExistingCast>> {
  type Row = { drama_id: number; actor_id: number; source: string | null; actor: { name: string } | null };
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("drama_actor")
      .select("drama_id, actor_id, source, actor(name)")
      .order("drama_id", { ascending: true })
      .order("actor_id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as unknown as Row[]));
    if (!data || data.length < PAGE) break;
  }
  const out = new Map<number, ExistingCast>();
  for (const r of rows) {
    const id = Number(r.drama_id);
    const entry = out.get(id) ?? { tvmazeNames: [], wikiCount: 0 };
    if (r.source === "wikipedia") entry.wikiCount++;
    else if (r.actor?.name) entry.tvmazeNames.push(r.actor.name);
    out.set(id, entry);
  }
  return out;
}

// Writes the Wikipedia cast of one drama: upserts the actors, upserts the
// cast rows, removes Wikipedia rows that are no longer in the article.
// TVmaze rows are never touched.
export async function saveWikiCast(dramaId: number, actors: WikiActorInput[], cast: WikiCastRowInput[]): Promise<void> {
  const ids = new Map<string, number>();
  if (actors.length) {
    const { data, error } = await supabase
      .from("actor")
      .upsert(actors, { onConflict: "wiki_key" })
      .select("id, wiki_key");
    if (error) throw error;
    (data ?? []).forEach((r: { id: number; wiki_key: string }) => ids.set(r.wiki_key, Number(r.id)));
  }

  const rows = cast
    .map((c) => {
      const actorId = ids.get(c.wiki_key);
      if (!actorId) return null;
      return {
        drama_id: dramaId,
        actor_id: actorId,
        character_name: c.character_name,
        billing_order: c.billing_order,
        is_guest: c.is_guest,
        is_voice: false,
        source: "wikipedia",
      };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);

  if (rows.length) {
    const { error } = await supabase.from("drama_actor").upsert(rows, { onConflict: "drama_id,actor_id" });
    if (error) throw error;
  }
  let del = supabase.from("drama_actor").delete().eq("drama_id", dramaId).eq("source", "wikipedia");
  if (rows.length) del = del.not("actor_id", "in", `(${rows.map((r) => r.actor_id).join(",")})`);
  const { error: delError } = await del;
  if (delError) throw delError;
}

export async function removeWikiCast(dramaId: number): Promise<void> {
  const { error } = await supabase.from("drama_actor").delete().eq("drama_id", dramaId).eq("source", "wikipedia");
  if (error) throw error;
}

// The hidden flag is never sent, so a value set by hand stays.
export async function saveCastState(row: StateRow): Promise<void> {
  const { error } = await supabase
    .from("drama_cast_wiki_state")
    .upsert({ ...row, checked_at: new Date().toISOString() }, { onConflict: "drama_id" });
  if (error) throw error;
}
