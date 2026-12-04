// src/jobs/backfill.ts
//
// One-off import of every K-drama TVmaze has, old ones included, by walking
// the show index (250 shows per page). Resumable: the next page to read is
// saved in external_sync_state ("tvmaze_index"), so you can run it again
// until it reports it reached the end.
//
//   FROM_PAGE=0 npm run backfill   # start over from the first page

import { fetchShowIndexPage, apiCalls } from "../tvmaze/client";
import { isKDrama } from "../db/drama";
import { getSyncState, setSyncState } from "../db/syncState";
import { importShow } from "./importShow";

const SOURCE = "tvmaze_index";
const MAX_MINUTES = Number(process.env.MAX_MINUTES || 330);

async function main() {
  const startedAt = Date.now();
  const deadline = startedAt + MAX_MINUTES * 60_000;
  const fromEnv = process.env.FROM_PAGE;
  let page = fromEnv !== undefined && fromEnv !== "" ? Number(fromEnv) : (await getSyncState(SOURCE)) ?? 0;

  let imported = 0;
  let failed = 0;
  console.log(`Backfill from index page ${page}`);

  while (Date.now() < deadline) {
    const shows = await fetchShowIndexPage(page);
    if (!shows) {
      console.log(`Reached the end of the TVmaze index at page ${page}.`);
      break;
    }

    const kdramas = shows.filter(isKDrama);
    if (kdramas.length) console.log(`Page ${page}: ${kdramas.length} K-dramas`);

    for (const show of kdramas) {
      try {
        if ((await importShow(show.id)) === "imported") imported++;
      } catch (error) {
        failed++;
        console.error(`  ✗ show ${show.id}:`, error instanceof Error ? error.message : error);
        if (failed >= 50) throw new Error("Too many failures, stopping.");
      }
    }

    page++;
    await setSyncState(SOURCE, page);
  }

  console.log(
    `Backfill stopped at page ${page}: ${imported} K-dramas imported, ${failed} failed, ` +
      `${apiCalls} TVmaze calls, ${Math.round((Date.now() - startedAt) / 60_000)} min`
  );
}

main().catch((err) => {
  console.error("Backfill failed:", err);
  process.exit(1);
});
