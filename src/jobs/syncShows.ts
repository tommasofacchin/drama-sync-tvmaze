// src/jobs/syncShows.ts
//
// Daily job: looks at every show TVmaze changed since the last run and
// imports the K-dramas among them. Progress is saved as it goes, so a run
// that stops early (time budget, error) carries on where it left off.

import { fetchAllShowUpdates, fetchShow, apiCalls } from "../tvmaze/client";
import { isKDrama } from "../db/drama";
import { getSyncState, setSyncState } from "../db/syncState";
import { importShow } from "./importShow";

const SOURCE = "tvmaze_shows";
const MAX_MINUTES = Number(process.env.MAX_MINUTES || 50);
const SAVE_EVERY = 25;

async function main() {
  const startedAt = Date.now();
  const deadline = startedAt + MAX_MINUTES * 60_000;

  const stored = await getSyncState(SOURCE);
  const since = stored ?? Math.floor(Date.now() / 1000) - 24 * 3600;
  console.log(`Sync TVmaze: changes since ${new Date(since * 1000).toISOString()}`);

  const updates = Object.entries(await fetchAllShowUpdates())
    .map(([id, ts]) => ({ id: Number(id), ts: Number(ts) }))
    .filter((u) => u.ts > since)
    .sort((a, b) => a.ts - b.ts || a.id - b.id);
  console.log(`${updates.length} shows changed`);

  let checked = 0;
  let imported = 0;
  let failed = 0;
  let savedUpTo = since;
  // After a failure we stop moving the saved point, so the next run retries that show.
  let blocked = false;

  for (const update of updates) {
    if (Date.now() > deadline) {
      console.log(`Time budget of ${MAX_MINUTES} min reached; the next run continues from here.`);
      break;
    }

    try {
      // A cheap call first; the full one only for K-dramas.
      const show = await fetchShow(update.id);
      if (show && isKDrama(show)) {
        const result = await importShow(update.id);
        if (result === "imported") imported++;
      }
    } catch (error) {
      failed++;
      blocked = true;
      console.error(`  ✗ show ${update.id}:`, error instanceof Error ? error.message : error);
      if (failed >= 20) throw new Error("Too many failures in one run, stopping.");
    }

    checked++;
    // Updates are sorted by time, so everything up to this one is done.
    const nextUpdate = updates[checked];
    if (!blocked && (!nextUpdate || nextUpdate.ts !== update.ts)) savedUpTo = update.ts;
    if (checked % SAVE_EVERY === 0) await setSyncState(SOURCE, savedUpTo);
  }

  await setSyncState(SOURCE, savedUpTo);
  console.log(
    `Done: ${checked}/${updates.length} checked, ${imported} K-dramas imported, ${failed} failed, ` +
      `${apiCalls} TVmaze calls, ${Math.round((Date.now() - startedAt) / 1000)}s`
  );
}

main().catch((err) => {
  console.error("Sync failed:", err);
  process.exit(1);
});
