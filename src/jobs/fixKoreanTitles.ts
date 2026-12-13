// src/jobs/fixKoreanTitles.ts
//
// One-off fix for drama.original_title. The TVmaze sync used to take the first
// South Korean alternative title, which is often the romanisation
// ("Eommachinguadeul" instead of "엄마친구아들"). The sync now keeps only titles
// in Hangul; this job fixes the dramas imported before, without waiting for
// TVmaze to update them.
//
// For every drama whose original_title is empty or not in Hangul: the TVmaze
// alternative titles (one call each), then the Korean label on Wikidata. With
// no Hangul title anywhere, original_title becomes empty, so the app no longer
// shows a romanisation as the Korean name.
//
//   TITLES_DRY_RUN=true npm run titles   # only print what would change

import { fetchShowAkas, apiCalls } from "../tvmaze/client";
import { hasHangul, koreanTitleFromAkas } from "../db/drama";
import { koreanLabelsByTvmazeId } from "../wikipedia/client";
import { supabase } from "../supabase/client";

const MAX_MINUTES = Number(process.env.MAX_MINUTES || 50);
const DRY_RUN = process.env.TITLES_DRY_RUN === "true";

type Row = { id: number; tvmaze_id: number; title: string; original_title: string | null };

async function readDramas(): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("drama")
      .select("id, tvmaze_id, title, original_title")
      .order("id")
      .range(from, from + 999);
    if (error) throw error;
    rows.push(...((data ?? []) as Row[]));
    if (!data || data.length < 1000) return rows;
  }
}

async function main() {
  const startedAt = Date.now();
  const deadline = startedAt + MAX_MINUTES * 60_000;
  const todo = (await readDramas()).filter((d) => !hasHangul(d.original_title));
  console.log(`Korean titles: ${todo.length} dramas without a title in Hangul${DRY_RUN ? " (dry run)" : ""}`);

  const fromWikidata = await koreanLabelsByTvmazeId(todo.map((d) => Number(d.tvmaze_id)));
  let fixed = 0;
  let cleared = 0;
  let unchanged = 0;

  for (const d of todo) {
    if (Date.now() > deadline) {
      console.log(`Time budget of ${MAX_MINUTES} min reached; run it again to finish.`);
      break;
    }
    const akas = await fetchShowAkas(Number(d.tvmaze_id));
    const hangul = koreanTitleFromAkas(akas ?? []) ?? fromWikidata.get(Number(d.tvmaze_id)) ?? null;
    if (hangul === d.original_title) {
      unchanged++;
      continue;
    }
    if (hangul) fixed++;
    else cleared++;
    if (fixed + cleared <= 30) console.log(`  ${d.title}: ${d.original_title ?? "(empty)"} -> ${hangul ?? "(empty)"}`);
    if (!DRY_RUN) {
      const { error } = await supabase.from("drama").update({ original_title: hangul }).eq("id", d.id);
      if (error) throw error;
    }
  }
  console.log(
    `Done: ${fixed} set to Hangul, ${cleared} romanised titles removed, ${unchanged} already empty, ` +
      `${apiCalls} TVmaze calls, ${Math.round((Date.now() - startedAt) / 1000)}s`
  );
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Korean titles fix failed:", err);
    process.exit(1);
  });
}
