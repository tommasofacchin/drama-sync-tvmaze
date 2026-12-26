// src/jobs/syncPeople.ts
//
// Daily job, after syncShows: the actors TVmaze changed since the last run (a new photo, a
// birthday...). syncShows reads an actor again only when one of their dramas changes, so a new
// photo alone never arrived. One list call, then one call per changed actor of ours. Progress is
// saved as it goes: a run that stops early carries on from there.
//
//   npm run people                       # within MAX_MINUTES
//   PEOPLE_DRY_RUN=true npm run people   # report only, nothing is written

import { apiCalls, fetchAllPeopleUpdates, fetchPerson } from "../tvmaze/client";
import { peopleToRead, type PersonUpdate } from "../tvmaze/peopleUpdates";
import { readTvmazeActors, updateActorFromTvmaze } from "../db/actor";
import { getSyncState, setSyncState } from "../db/syncState";

const SOURCE = "tvmaze_people";
const MAX_MINUTES = Number(process.env.MAX_MINUTES || 10);
const DRY_RUN = process.env.PEOPLE_DRY_RUN === "true";
const SAVE_EVERY = 25;
// The backfill read every drama again on this day: the first run starts from there.
const FIRST_SINCE = Date.UTC(2026, 11, 4) / 1000;

async function main() {
  const startedAt = Date.now();
  const deadline = startedAt + MAX_MINUTES * 60_000;
  const since = (await getSyncState(SOURCE)) ?? FIRST_SINCE;

  const { old, changed } = peopleToRead(await readTvmazeActors(), await fetchAllPeopleUpdates(), since);
  console.log(
    `Sync people: ${changed.length} of our actors changed since ${new Date(since * 1000).toISOString()}, ` +
      `${old.length} never read again${DRY_RUN ? " (dry run, nothing is written)" : ""}`
  );

  const counts = { read: 0, photos: 0, failed: 0 };
  // False when it did not work: the next run tries again.
  const readAgain = async ({ actor }: PersonUpdate): Promise<boolean> => {
    try {
      const person = await fetchPerson(actor.tvmaze_person_id);
      counts.read++;
      if (!person) return true; // gone from TVmaze: keep what we have
      const photo = person.image?.medium ?? person.image?.original ?? null;
      if (photo !== actor.photo_url) {
        counts.photos++;
        console.log(`  photo: ${person.name} (${actor.id}) ${actor.photo_url ?? "none"} -> ${photo ?? "none"}`);
      }
      if (!DRY_RUN) await updateActorFromTvmaze(actor.id, person);
      return true;
    } catch (error) {
      counts.failed++;
      console.error(`  ✗ actor ${actor.id}:`, error instanceof Error ? error.message : error);
      if (counts.failed >= 20) throw new Error("Too many failures in one run, stopping.");
      return false;
    }
  };
  const outOfTime = () => Date.now() > deadline;

  let savedUpTo = since;
  let blocked = false;
  let done = 0;
  for (const update of changed) {
    if (outOfTime()) break;
    if (!(await readAgain(update))) blocked = true;
    done++;
    // Sorted by time, so everything up to this one is done.
    const next = changed[done];
    if (!blocked && (!next || next.ts !== update.ts)) savedUpTo = update.ts;
    if (!DRY_RUN && done % SAVE_EVERY === 0) await setSyncState(SOURCE, savedUpTo);
  }
  if (!DRY_RUN) await setSyncState(SOURCE, savedUpTo);

  // These leave the list by themselves once read: no point to save.
  for (const update of old) {
    if (outOfTime()) break;
    await readAgain(update);
  }

  if (outOfTime()) console.log(`Time budget of ${MAX_MINUTES} min reached; the next run continues from here.`);
  console.log(
    `Done: ${counts.read} actors read, ${counts.photos} photos changed, ${counts.failed} failed, ` +
      `${apiCalls} TVmaze calls, ${Math.round((Date.now() - startedAt) / 1000)}s`
  );
}

main().catch((err) => {
  console.error("People sync failed:", err);
  process.exit(1);
});
