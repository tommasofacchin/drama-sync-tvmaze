// src/jobs/syncCastWiki.ts
//
// Completes the cast of dramas that TVmaze knows little about, using the
// "Cast" section of their English Wikipedia article. No AI: the wikitext is
// read by src/wikipedia/cast.ts.
//
//   1. Dramas whose TVmaze cast has fewer than CAST_BELOW people (default 10).
//   2. Their article: Wikidata link from the TVmaze id (P8600), otherwise a
//      Wikipedia search accepted only if the title matches and the article
//      says "South Korean" and the premiere year.
//   3. Actors TVmaze already has (same name, spelling aside) are skipped;
//      the others are written with drama_actor.source = 'wikipedia'.
//
// Due: never checked; airing or recent dramas again every 7 days; older ones
// every 90. Saves as it goes; a stopped run carries on next time.
//
//   npm run cast                                   # due dramas, within MAX_MINUTES
//   CAST_DRY_RUN=true CAST_LIMIT=50 npm run cast   # trial: write nothing, only the report
//   CAST_DRAMA_IDS=12,34 npm run cast              # only these dramas, due or not
//
// Every run writes a CSV report (CAST_REPORT, default cast-wiki-report.csv).

import { appendFileSync, writeFileSync } from "node:fs";
import { fetchWikidataIds, fetchWikitexts, findArticlesByTvmazeId, searchArticles, wikiCalls } from "../wikipedia/client";
import { normalizeName, parseArticleCast, type WikiCastEntry } from "../wikipedia/cast";
import {
  readCastStates, readDramasForCast, readExistingCast, removeWikiCast, saveCastState, saveWikiCast,
  type CastDrama, type CastState, type ExistingCast, type WikiActorInput, type WikiCastRowInput,
} from "../db/castWiki";

const MAX_MINUTES = Number(process.env.MAX_MINUTES || 50);
const DRY_RUN = process.env.CAST_DRY_RUN === "true";
const LIMIT = Number(process.env.CAST_LIMIT || 0);
const BELOW = Number(process.env.CAST_BELOW || 10);
const MAX_ADD = Number(process.env.CAST_MAX_ADD || 40);
const REPORT = process.env.CAST_REPORT || "cast-wiki-report.csv";
const ONLY_IDS = (process.env.CAST_DRAMA_IDS || "")
  .split(",")
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isInteger(n) && n > 0);
const CHUNK = 50;
const DAY = 24 * 3600 * 1000;

function isRecent(d: CastDrama, now: number) {
  if (d.status === "Running" || d.status === "In Development" || d.status === "To Be Determined") return true;
  const premiered = d.premiered_date ? Date.parse(d.premiered_date) : NaN;
  return Number.isFinite(premiered) && now - premiered < 548 * DAY;
}

function isDue(d: CastDrama, state: CastState | undefined, now: number) {
  if (!state?.checked_at) return true;
  return now - Date.parse(state.checked_at) > (isRecent(d, now) ? 7 : 90) * DAY;
}

// "Love Next Door (TV series)" -> "lovenextdoor"
function baseTitle(title: string) {
  return normalizeName(title.replace(/\s*\([^)]*\)\s*$/, ""));
}

// A search result is the drama's article only if the title matches and the
// article is about a South Korean series from the right year.
export function acceptsArticle(drama: CastDrama, title: string, wikitext: string): boolean {
  const names = [drama.title, drama.original_title].filter(Boolean).map((t) => normalizeName(t!));
  if (!names.includes(baseTitle(title))) return false;
  const head = wikitext.slice(0, 6000);
  if (!/South Korean/i.test(head)) return false;
  const year = drama.premiered_date?.slice(0, 4);
  return !year || head.includes(year);
}

async function searchArticle(drama: CastDrama): Promise<string[]> {
  const hits = await searchArticles(`${drama.title} South Korean television series`, 4);
  const names = [drama.title, drama.original_title].filter(Boolean).map((t) => normalizeName(t!));
  return hits.filter((h) => names.includes(baseTitle(h)));
}

type ReportRow = {
  drama: CastDrama;
  status: string;
  wikiTitle: string | null;
  tvmazeCast: number;
  found: number;
  added: WikiCastEntry[];
};

const csv = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

async function main() {
  const startedAt = Date.now();
  const deadline = startedAt + MAX_MINUTES * 60_000;
  const now = Date.now();

  const [dramas, states, existing] = await Promise.all([readDramasForCast(), readCastStates(), readExistingCast()]);
  const castOf = (id: number): ExistingCast => existing.get(id) ?? { tvmazeNames: [], wikiCount: 0 };

  // Hidden by hand: remove what we added and leave the drama alone.
  for (const [id, s] of states) {
    if (s.hidden && castOf(id).wikiCount > 0 && !DRY_RUN) await removeWikiCast(id);
  }

  let due = dramas.filter((d) => {
    const id = Number(d.id);
    if (states.get(id)?.hidden) return false;
    if (ONLY_IDS.length) return ONLY_IDS.includes(id);
    return castOf(id).tvmazeNames.length < BELOW && isDue(d, states.get(id), now);
  });
  due.sort((a, b) => {
    const sa = states.get(Number(a.id))?.checked_at ? 1 : 0;
    const sb = states.get(Number(b.id))?.checked_at ? 1 : 0;
    if (sa !== sb) return sa - sb;
    const ra = isRecent(a, now) ? 0 : 1;
    const rb = isRecent(b, now) ? 0 : 1;
    if (ra !== rb) return ra - rb;
    return String(b.premiered_date || "").localeCompare(String(a.premiered_date || ""));
  });
  if (LIMIT > 0) due = due.slice(0, LIMIT);

  console.log(`Wikipedia cast: ${due.length} dramas due of ${dramas.length}${DRY_RUN ? " (dry run, nothing is written)" : ""}`);

  const report: ReportRow[] = [];
  let failed = 0;

  for (let i = 0; i < due.length; i += CHUNK) {
    if (Date.now() > deadline) {
      console.log(`Time budget of ${MAX_MINUTES} min reached; the next run continues from here.`);
      break;
    }
    const chunk = due.slice(i, i + CHUNK);
    try {
      // 1. Articles: Wikidata first, then search for the rest.
      const linked = await findArticlesByTvmazeId(chunk.map((d) => Number(d.tvmaze_id)));
      const candidates = new Map<number, string[]>();
      for (const d of chunk) {
        const t = linked.get(Number(d.tvmaze_id));
        candidates.set(Number(d.id), t ? [t] : await searchArticle(d));
      }
      const pages = await fetchWikitexts(Array.from(new Set(Array.from(candidates.values()).flat())));

      // 2. Parse and keep the people TVmaze does not have.
      const plans: { drama: CastDrama; page: { title: string; revid: number } | null; status: string; found: number; added: WikiCastEntry[] }[] = [];
      for (const d of chunk) {
        const id = Number(d.id);
        const fromWikidata = linked.has(Number(d.tvmaze_id));
        const page = (candidates.get(id) ?? [])
          .map((t) => pages.get(t))
          .find((p) => p && (fromWikidata || acceptsArticle(d, p.title, p.wikitext)));
        if (!page) {
          plans.push({ drama: d, page: null, status: "no_article", found: 0, added: [] });
          continue;
        }
        const cast = parseArticleCast(page.wikitext);
        const have = new Set(castOf(id).tvmazeNames.map(normalizeName));
        const added = cast.entries.filter((e) => !have.has(normalizeName(e.actorName))).slice(0, MAX_ADD);
        const status = !cast.hasSection ? "no_cast" : !cast.parsed ? "unparsed" : added.length ? "added" : "nothing_new";
        plans.push({ drama: d, page, status, found: cast.entries.length, added });
      }

      // 3. Wikidata items of the linked actors, so one actor is one row across dramas.
      const qids = await fetchWikidataIds(plans.flatMap((p) => p.added.map((e) => e.actorTitle).filter((t): t is string => !!t)));

      // 4. Write.
      for (const p of plans) {
        const id = Number(p.drama.id);
        const tvmazeCast = castOf(id).tvmazeNames.length;
        if (!DRY_RUN) {
          const actors = new Map<string, WikiActorInput>();
          const rows: WikiCastRowInput[] = [];
          // Main cast first, then supporting, then special appearances.
          const rank = { main: 0, supporting: 1, guest: 2 } as const;
          const ordered = [...p.added].sort((a, b) => rank[a.role] - rank[b.role]);
          ordered.forEach((e, n) => {
            const qid = e.actorTitle ? qids.get(e.actorTitle) ?? null : null;
            const key = qid ? `wd:${qid}` : `name:${id}:${normalizeName(e.actorName)}`;
            if (!actors.has(key)) {
              actors.set(key, { wiki_key: key, name: e.actorName, wikidata_id: qid, wikipedia_title: e.actorTitle });
              rows.push({ wiki_key: key, character_name: e.character, billing_order: tvmazeCast + n, is_guest: e.role === "guest" });
            }
          });
          if (p.page) await saveWikiCast(id, Array.from(actors.values()), rows);
          await saveCastState({
            drama_id: id,
            status: p.status,
            wiki_title: p.page?.title ?? null,
            revid: p.page?.revid ?? null,
            found: p.found,
            added: rows.length,
          });
        }
        report.push({ drama: p.drama, status: p.status, wikiTitle: p.page?.title ?? null, tvmazeCast, found: p.found, added: p.added });
      }
      console.log(`  … ${Math.min(i + CHUNK, due.length)}/${due.length}`);
    } catch (error) {
      failed++;
      console.error(`  ✗ dramas ${chunk[0].id}…${chunk[chunk.length - 1].id}:`, error instanceof Error ? error.message : error);
      if (failed >= 5) throw new Error("Too many failures in one run, stopping.");
    }
  }

  writeReport(report);
  const count = (s: string) => report.filter((r) => r.status === s).length;
  const addedTotal = report.reduce((n, r) => n + r.added.length, 0);
  const summary =
    `Done: ${report.length} dramas, ${count("added")} with new cast (${addedTotal} actors), ` +
    `${count("nothing_new")} nothing new, ${count("no_article")} no article, ${count("no_cast")} no cast section, ` +
    `${count("unparsed")} cast not readable, ${wikiCalls} Wikipedia/Wikidata calls, ${Math.round((Date.now() - startedAt) / 1000)}s`;
  console.log(summary);
  writeSummary(report, summary);
}

function writeReport(rows: ReportRow[]) {
  const lines = [
    ["drama_id", "title", "status", "wikipedia_article", "tvmaze_cast", "found", "added", "added_people"].map(csv).join(","),
    ...rows.map((r) =>
      [
        r.drama.id,
        r.drama.title,
        r.status,
        r.wikiTitle ?? "",
        r.tvmazeCast,
        r.found,
        r.added.length,
        r.added.map((e) => `${e.actorName}${e.character ? ` as ${e.character}` : ""}${e.role === "guest" ? " (guest)" : ""}`).join("; "),
      ].map(csv).join(",")
    ),
  ];
  writeFileSync(REPORT, lines.join("\n") + "\n");
  console.log(`Report: ${REPORT}`);
}

// Readable table on the GitHub Actions run page.
function writeSummary(rows: ReportRow[], summary: string) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  const shown = rows.filter((r) => r.status === "added").slice(0, 60);
  const md = [
    `## Wikipedia cast${DRY_RUN ? " (dry run)" : ""}`,
    "",
    summary,
    "",
    "| Drama | TVmaze | New | People |",
    "|---|---|---|---|",
    ...shown.map((r) => {
      const people = r.added.slice(0, 8).map((e) => e.actorName + (e.character ? ` as ${e.character}` : "")).join(", ");
      return `| ${r.drama.title} | ${r.tvmazeCast} | ${r.added.length} | ${people.replace(/\|/g, "/")}${r.added.length > 8 ? ", …" : ""} |`;
    }),
    "",
    "Full list in the cast-wiki-report artifact.",
  ];
  appendFileSync(file, md.join("\n") + "\n");
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Wikipedia cast sync failed:", err);
    process.exit(1);
  });
}
