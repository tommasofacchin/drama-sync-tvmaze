// src/wikipedia/personMatch.test.ts — run with: npm run test:photos
import assert from "node:assert/strict";
import { bornYearFromTitle, pickPerson } from "./personMatch";
import type { TvmazePerson } from "../tvmaze/client";

const p = (id: number, name: string, country: string | null, birthday: string | null = null): TvmazePerson => ({
  id, name, country: country ? { code: country } : null, birthday,
});

assert.equal(bornYearFromTitle("Kim Ji-eun (actress, born 1993)"), "1993");
assert.equal(bornYearFromTitle("Jung Hae-in"), null);

// One South Korean person with the same name, other spelling.
assert.equal(pickPerson("Jung Hae-in", "Jung Hae-in", [p(1, "Jung Hae In", "KR"), p(2, "Jung Hae-won", "KR")]).person?.id, 1);
// Same name but American: nobody.
assert.equal(pickPerson("John Park", null, [p(3, "John Park", "US")]).person, null);
// No country on TVmaze is allowed.
assert.equal(pickPerson("Moon Woo-jin", null, [p(4, "Moon Woo Jin", null)]).person?.id, 4);
// Two Korean people with the same name and no birth year: nobody.
assert.deepEqual(pickPerson("Kim Ji-eun", null, [p(5, "Kim Ji Eun", "KR"), p(6, "Kim Ji-eun", "KR")]), { person: null, reason: "ambiguous" });
// The birth year in the Wikipedia title picks the right one.
assert.equal(
  pickPerson("Kim Ji-eun", "Kim Ji-eun (actress, born 1993)", [p(5, "Kim Ji Eun", "KR", "1993-10-09"), p(6, "Kim Ji-eun", "KR", "1981-05-01")]).person?.id,
  5
);
// Birth year rules out the only candidate.
assert.equal(pickPerson("Lee Joon", "Lee Joon (actor, born 1988)", [p(7, "Lee Joon", "KR", "1970-01-01")]).person, null);
// Different name: nobody.
assert.equal(pickPerson("Yun Ji-on", null, [p(8, "Yoon Ji On", "KR")]).person, null);

console.log("person match: all checks passed");
