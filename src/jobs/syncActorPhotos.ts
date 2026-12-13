// src/jobs/syncActorPhotos.ts
//
// Photos for the actors added from Wikipedia. Many of them are on TVmaze
// already, just not in that drama's TVmaze cast: we search TVmaze by name and,
// when exactly one South Korean person matches (src/wikipedia/personMatch.ts),
// link the actor to it. That brings the TVmaze photo, birthday and gender. If
// we already had that person from another drama, the two rows are merged.
//
// Each actor is looked up once; those with no match are tried again after
// PHOTO_RECHECK_DAYS (default 60). One TVmaze call per actor. Saves as it goes.
//
//   npm run photos                                     # within MAX_MINUTES
//   PHOTO_DRY_RUN=true PHOTO_LIMIT=200 npm run photos  # trial: report only
//
// Report: actor-photos-report.csv (PHOTO_REPORT).

import { appendFileSync, writeFileSync } from "node:fs";
import { apiCalls, searchPeople } from "../tvmaze/client";
import { pickPerson } from "../wikipedia/personMatch";
import { linkToTvmaze, markChecked, readActorsWithoutPhoto } from "../db/actorPhotos";

const MAX_MINUTES = Number(process.env.MAX_MINUTES || 50);
const DRY_RUN = process.env.PHOTO_DRY_RUN === "true";
const LIMIT = Number(process.env.PHOTO_LIMIT || 0);
const RECHECK_DAYS = Number(process.env.PHOTO_RECHECK_DAYS || 60);
const REPORT = process.env.PHOTO_REPORT || "actor-photos-report.csv";

const csv = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

async function main() {
  const startedAt = Date.now();
  const deadline = startedAt + MAX_MINUTES * 60_000;
  let actors = await readActorsWithoutPhoto(new Date(Date.now() - RECHECK_DAYS * 24 * 3600 * 1000));
  // Never looked up first.
  actors.sort((a, b) => Number(!!a.photo_checked_at) - Number(!!b.photo_checked_at) || a.id - b.id);
  if (LIMIT > 0) actors = actors.slice(0, LIMIT);
  console.log(`Actor photos: ${actors.length} Wikipedia actors to look up${DRY_RUN ? " (dry run, nothing is written)" : ""}`);

  const report: string[][] = [];
  const counts = { linked: 0, merged: 0, with_photo: 0, none: 0, ambiguous: 0, failed: 0 };

  for (const actor of actors) {
    if (Date.now() > deadline) {
      console.log(`Time budget of ${MAX_MINUTES} min reached; the next run continues from here.`);
      break;
    }
    try {
      const pick = pickPerson(actor.name, actor.wikipedia_title, await searchPeople(actor.name));
      let result: string = pick.reason;
      if (pick.person) {
        result = DRY_RUN ? "match" : await linkToTvmaze(actor, pick.person);
        if (result === "linked" || result === "merged") counts[result]++;
        if (pick.person.image) counts.with_photo++;
      } else {
        counts[pick.reason === "ambiguous" ? "ambiguous" : "none"]++;
        if (!DRY_RUN) await markChecked(actor.id);
      }
      report.push([
        String(actor.id), actor.name, actor.wikipedia_title ?? "", result,
        pick.person ? String(pick.person.id) : "", pick.person?.name ?? "",
        pick.person?.birthday ?? "", pick.person?.image?.medium ?? "",
      ]);
    } catch (error) {
      counts.failed++;
      console.error(`  ✗ ${actor.name} (${actor.id}):`, error instanceof Error ? error.message : error);
      if (counts.failed >= 20) throw new Error("Too many failures in one run, stopping.");
    }
    if (report.length % 250 === 0) console.log(`  … ${report.length}/${actors.length}`);
  }

  writeFileSync(
    REPORT,
    [["actor_id", "name", "wikipedia_article", "result", "tvmaze_person_id", "tvmaze_name", "birthday", "photo"], ...report]
      .map((r) => r.map(csv).join(","))
      .join("\n") + "\n"
  );
  const summary =
    `Done: ${report.length} actors, ${DRY_RUN ? `${report.filter((r) => r[3] === "match").length} would match` : `${counts.linked} linked, ${counts.merged} merged`}` +
    ` (${counts.with_photo} with a photo), ${counts.none} not on TVmaze, ${counts.ambiguous} ambiguous, ${counts.failed} failed,` +
    ` ${apiCalls} TVmaze calls, ${Math.round((Date.now() - startedAt) / 1000)}s`;
  console.log(summary);

  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) {
    const shown = report.filter((r) => r[4]).slice(0, 40);
    appendFileSync(
      file,
      [
        `## Actor photos${DRY_RUN ? " (dry run)" : ""}`, "", summary, "",
        "| Wikipedia | TVmaze | Born | Photo |", "|---|---|---|---|",
        ...shown.map((r) => `| ${r[1]} | [${r[5]}](https://www.tvmaze.com/people/${r[4]}) | ${r[6]} | ${r[7] ? `<img src="${r[7]}" height="60">` : ""} |`),
        "", "Full list in the actor-photos-report artifact.", "",
      ].join("\n")
    );
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Actor photos sync failed:", err);
    process.exit(1);
  });
}
