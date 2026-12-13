// src/wikipedia/cast.ts
//
// Reads the "Cast" section of an English Wikipedia article (raw wikitext)
// into a list of actors and characters, without any AI. K-drama articles
// almost always use the same layout:
//
//   == Cast ==
//   === Main ===
//   * [[Jung Hae-in]] as Choi Seung-hyo
//   *: An architect who ...            <- description, skipped
//   === Supporting ===
//   ==== People around Seung-hyo ====
//   * [[Some Actor|Name]] as Character
//   ** Child Actor as young Character  <- kept
//   === Special appearances ===
//   * Actor as Character (Ep. 1)       <- kept as a guest
//
// Lines that do not look like "<actor> as <character>" are ignored, and
// articles whose cast is a table come back with parsed = false so the job
// can report them.

export type CastRole = "main" | "supporting" | "guest";

export type WikiCastEntry = {
  actorName: string; // display name, e.g. "Jung Hae-in"
  actorTitle: string | null; // linked article, e.g. "Jung Hae-in"; null if not linked
  character: string | null;
  role: CastRole;
};

export type WikiCastResult = {
  hasSection: boolean; // the article has a Cast section
  parsed: boolean; // at least one entry was read from it
  entries: WikiCastEntry[];
};

const CAST_HEADING = /^cast( and characters)?$|^characters$|^main cast$/i;

// Strips the wiki markup that never matters for names.
function stripNoise(text: string): string {
  let s = text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<ref[^>/]*\/>/gi, "")
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/?(small|span|sup|sub|abbr|nowiki)[^>]*>/gi, "");
  // Templates: keep the shown text of the few that wrap names, drop the rest.
  for (let i = 0; i < 5 && s.includes("{{"); i++) {
    s = s.replace(/\{\{([^{}]*)\}\}/g, (_m, inner: string) => {
      const parts = inner.split("|").map((p) => p.trim());
      const name = parts[0].toLowerCase();
      if (["nowrap", "nobold", "small", "noitalic"].includes(name)) return parts[1] ?? "";
      if (name === "ill" || name === "interlanguage link") return parts[1] ?? "";
      if (name === "lang") return parts[2] ?? "";
      if (name === "korean" || name === "koreanname") {
        const hangul = parts.find((p) => /^hangul\s*=/.test(p));
        if (hangul) return "";
      }
      return "";
    });
  }
  return s.replace(/'''?/g, "").replace(/&nbsp;/g, " ");
}

// [[Title|Shown]] -> Shown, [[Title]] -> Title.
function unlink(text: string): string {
  return text.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2").replace(/\[\[([^\]]+)\]\]/g, "$1");
}

function clean(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function roleFor(headings: string[]): CastRole {
  const h = headings.join(" / ").toLowerCase();
  if (/special|cameo|guest|appearance/.test(h)) return "guest";
  if (/\bmain\b|\blead/.test(h)) return "main";
  return "supporting";
}

// Takes the text of a cast section: one entry per "<actor> as <character>" line.
export function parseCastLines(section: string, startHeadings: string[] = []): WikiCastEntry[] {
  const entries: WikiCastEntry[] = [];
  const headings: string[] = [...startHeadings];
  for (const raw of section.split("\n")) {
    const line = raw.trim();
    const heading = line.match(/^(={2,6})\s*(.*?)\s*\1\s*$/);
    if (heading) {
      const level = heading[1].length; // 3 = Main/Supporting, 4 = groups inside
      headings.length = Math.max(0, level - 3);
      headings.push(clean(unlink(stripNoise(heading[2]))));
      continue;
    }
    // List items only (* or **), not descriptions (*: or :).
    const item = line.match(/^\*{1,3}(?![:*])\s*(.+)$/);
    if (!item) continue;
    const entry = parseItem(item[1], roleFor(headings));
    if (entry) entries.push(entry);
  }
  return entries;
}

function parseItem(text: string, role: CastRole): WikiCastEntry | null {
  const s = stripNoise(text);
  const asAt = s.search(/\s+as\s+/);
  if (asAt <= 0) return null;
  const actorPart = s.slice(0, asAt).trim();
  let characterPart = s.slice(asAt).replace(/^\s+as\s+/, "");

  // Actor: one link or plain name. Several actors on one line ("A and B as X")
  // or a description instead of a name: skip the line.
  let actorTitle: string | null = null;
  let actorName: string;
  const link = actorPart.match(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/);
  if (link) {
    actorTitle = clean(link[1]);
    actorName = clean(link[2] ?? link[1]);
  } else {
    if (actorPart.includes("[[")) return null;
    actorName = clean(actorPart);
  }
  actorName = actorName.replace(/\s*\((actor|actress|singer|rapper)[^)]*\)\s*$/i, "").trim();
  if (!actorName || actorName.length > 40 || /\band\b|,|&|\//.test(actorName)) return null;
  if (actorName.split(" ").length > 4) return null;
  if (actorTitle && /^(file|image|category):/i.test(actorTitle)) return null;

  // Character: up to the first description separator.
  characterPart = unlink(characterPart);
  characterPart = characterPart.split(/\s*[:;]\s+|\s+[–—-]\s+|\s*\(|,\s+(?:a|an|the|who|his|her)\b/i)[0];
  let character: string | null = clean(characterPart.replace(/[.,:;]+$/, ""));
  if (!character || character.length > 80) character = null;

  return { actorName, actorTitle, character, role };
}

// Finds the Cast section (level 2) in a whole article and parses it.
export function parseArticleCast(wikitext: string): WikiCastResult {
  const lines = wikitext.split("\n");
  let start = -1;
  let level = 2;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].trim().match(/^(={2,3})\s*(.*?)\s*\1\s*$/);
    if (m && CAST_HEADING.test(clean(stripNoise(m[2])))) {
      start = i + 1;
      level = m[1].length;
      break;
    }
  }
  if (start < 0) return { hasSection: false, parsed: false, entries: [] };

  const body: string[] = [];
  for (let i = start; i < lines.length; i++) {
    const m = lines[i].trim().match(/^(={2,6})[^=].*\1\s*$/);
    if (m && m[1].length <= level) break;
    body.push(lines[i]);
  }
  // A cast section one level deeper than usual ("=== Cast ===" inside
  // "Production"): shift its sub-headings so Main/Supporting still work.
  const text = level === 3 ? body.map((l) => l.replace(/^=(=+)(.*?)=(=+)\s*$/, "$1$2$3")).join("\n") : body.join("\n");
  const entries = dedupe(parseCastLines(text));
  return { hasSection: true, parsed: entries.length > 0, entries };
}

function dedupe(entries: WikiCastEntry[]): WikiCastEntry[] {
  const seen = new Set<string>();
  return entries.filter((e) => {
    const key = normalizeName(e.actorName);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// "Jung Hae-in", "Jung Hae In" and "jung haein" are the same person.
export function normalizeName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}
