// One-off: saves the TVmaze alternative titles of the dramas imported before the
// sync did it (one call each).
//
//   ALIASES_DRY_RUN=true npm run aliases   # only print what would be saved
//   FROM_ID=1234 npm run aliases           # resume from a drama id

import { fetchShowAkas, apiCalls } from "../tvmaze/client";
import { aliasNames } from "../tvmaze/aliases";
import { replaceTvmazeAliases } from "../db/alias";
import { supabase } from "../supabase/client";

const MAX_MINUTES = Number(process.env.MAX_MINUTES || 50);
const DRY_RUN = process.env.ALIASES_DRY_RUN === "true";
const FROM_ID = Number(process.env.FROM_ID || 0);

type Row = { id: number; tvmaze_id: number; title: string; original_title: string | null };

async function readDramas(): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("drama")
      .select("id, tvmaze_id, title, original_title")
      .gte("id", FROM_ID)
      .order("id")
      .range(from, from + 999);
    if (error) throw error;
    rows.push(...((data ?? []) as Row[]));
    if (!data || data.length < 1000) return rows;
  }
}

async function main() {
  const deadline = Date.now() + MAX_MINUTES * 60_000;
  const todo = await readDramas();
  console.log(`Aliases: ${todo.length} dramas${DRY_RUN ? " (dry run)" : ""}`);
  let dramas = 0;
  let total = 0;

  for (const d of todo) {
    if (Date.now() > deadline) {
      console.log(`Time budget reached; run it again with FROM_ID=${d.id}`);
      break;
    }
    const akas = await fetchShowAkas(Number(d.tvmaze_id));
    if (!akas) continue;
    const names = aliasNames(akas, [d.title, d.original_title]);
    if (!DRY_RUN) await replaceTvmazeAliases(d.id, names);
    if (names.length === 0) continue;
    dramas++;
    total += names.length;
    if (DRY_RUN) console.log(`  ${d.title}: ${names.join(" | ")}`);
  }
  console.log(`Done: ${total} names on ${dramas} dramas, ${apiCalls} TVmaze calls`);
}

main().catch((err) => {
  console.error("Aliases failed:", err);
  process.exit(1);
});
