// Which TVmaze alternative titles become other names of a drama, so that the
// search finds "Family Matters" for "Family Planning". TVmaze lists titles in
// every language: we keep the international ones (no country, KR, US, GB),
// written in Latin letters or Hangul.

import type { TvmazeAka } from "./client";

const COUNTRIES = new Set(["KR", "US", "GB"]);
// Any letter that is neither Latin nor Hangul (Cyrillic, Thai, kana, Han...).
const OTHER_SCRIPT = /(?![\p{Script=Latin}\p{Script=Hangul}])\p{L}/u;
const SEASON_TAG = /\(S\d+\)/i;
const MAX_LENGTH = 255;

const key = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export function aliasNames(akas: TvmazeAka[], titles: (string | null)[]): string[] {
  const seen = new Set(titles.map((t) => key(t ?? "")));
  const names: string[] = [];
  for (const aka of akas) {
    const name = aka.name?.trim() ?? "";
    const code = aka.country?.code;
    if (code && !COUNTRIES.has(code)) continue;
    if (OTHER_SCRIPT.test(name) || SEASON_TAG.test(name) || name.length > MAX_LENGTH) continue;
    const k = key(name);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    names.push(name);
  }
  return names;
}
