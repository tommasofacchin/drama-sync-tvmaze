// src/wikipedia/personMatch.ts
// Picks the TVmaze person that is the same as an actor found on Wikipedia,
// or nobody when it is not clear. Being wrong puts someone else's face on an
// actor, so the rules are strict:
//   * the name must be the same (spelling aside: "Jung Hae-in" = "Jung Hae In");
//   * among those, South Korean people (or with no country) only;
//   * if the Wikipedia article says the birth year ("Kim Ji-eun (actress,
//     born 1993)"), a TVmaze birthday from another year rules the person out;
//   * exactly one person must be left. Two "Kim Ji-eun": nobody.
import type { TvmazePerson } from "../tvmaze/client";
import { normalizeName } from "./cast";

export type PersonPick = { person: TvmazePerson | null; reason: "match" | "none" | "ambiguous" };

export function bornYearFromTitle(title: string | null): string | null {
  const m = title?.match(/\bborn (\d{4})\b/i);
  return m ? m[1] : null;
}

export function pickPerson(name: string, wikipediaTitle: string | null, candidates: TvmazePerson[]): PersonPick {
  const key = normalizeName(name);
  const year = bornYearFromTitle(wikipediaTitle);
  const same = candidates.filter((p) => normalizeName(p.name) === key);
  const eligible = same.filter((p) => {
    const country = p.country?.code ?? null;
    if (country && country !== "KR") return false;
    if (year && p.birthday && !p.birthday.startsWith(year)) return false;
    return true;
  });
  if (eligible.length === 0) return { person: null, reason: same.length ? "none" : "none" };
  if (eligible.length === 1) return { person: eligible[0], reason: "match" };
  // Several: a South Korean one with the right birth year wins only if it is the only one.
  const sure = eligible.filter((p) => p.country?.code === "KR" && (!year || p.birthday?.startsWith(year)));
  if (year && sure.length === 1) return { person: sure[0], reason: "match" };
  return { person: null, reason: "ambiguous" };
}
