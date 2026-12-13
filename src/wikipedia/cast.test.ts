// src/wikipedia/cast.test.ts — run with: npm run test:cast
// Wikitext written in the layouts K-drama articles use on English Wikipedia.

import assert from "node:assert/strict";
import { normalizeName, parseArticleCast } from "./cast";

const article = `
{{Infobox television
| name = Love Next Door
| starring = {{Plainlist|
* [[Jung Hae-in]]
* [[Jung So-min]]
}}
}}
'''''Love Next Door''''' ({{Korean|hangul=엄마친구아들}}) is a 2024 South Korean television series.

== Synopsis ==
* This list is not cast.

== Cast ==
=== Main ===
* [[Jung Hae-in]] as Choi Seung-hyo<ref>{{cite web |title=x}}</ref>
*: An architect who is the "perfect son" of his mother's friend.
** Moon Woo-jin as young Choi Seung-hyo
* [[Jung So-min]] as Bae Seok-ryu: a woman who comes back home.
=== Supporting ===
==== People around Seung-hyo ====
* [[Kim Ji-eun (actress, born 1993)|Kim Ji-eun]] as Jung Mo-eum, a firefighter
* [[Yun Ji-on]] as Kang Dan-ho – a reporter
* [[Jang Young-nam]] as Seo Hye-suk
==== Others ====
* {{ill|Han Ye-ju|ko|한예주}} as Na Mi-sook (Seok-ryu's friend)
* [[Some Actor]] and [[Other Actor]] as Twins
* Unknown person as
* Jung Hae In as Choi Seung-hyo
=== Special appearances ===
* [[Guest Star]] as a famous chef (Ep. 3)

== Production ==
* [[Not An Actor]] as director
`;

const res = parseArticleCast(article);
assert.equal(res.hasSection, true);
assert.equal(res.parsed, true);

const byName = new Map(res.entries.map((e) => [e.actorName, e]));
assert.deepEqual(byName.get("Jung Hae-in"), { actorName: "Jung Hae-in", actorTitle: "Jung Hae-in", character: "Choi Seung-hyo", role: "main" });
assert.equal(byName.get("Moon Woo-jin")?.character, "young Choi Seung-hyo");
assert.equal(byName.get("Moon Woo-jin")?.actorTitle, null);
assert.equal(byName.get("Jung So-min")?.character, "Bae Seok-ryu");
assert.deepEqual(byName.get("Kim Ji-eun"), {
  actorName: "Kim Ji-eun", actorTitle: "Kim Ji-eun (actress, born 1993)", character: "Jung Mo-eum", role: "supporting",
});
assert.equal(byName.get("Yun Ji-on")?.character, "Kang Dan-ho");
assert.equal(byName.get("Han Ye-ju")?.character, "Na Mi-sook");
assert.equal(byName.get("Guest Star")?.role, "guest");
assert.equal(byName.get("Guest Star")?.character, "a famous chef");
assert.ok(!byName.has("Not An Actor"), "Production section is not cast");
assert.ok(!res.entries.some((e) => e.actorName.includes("Some Actor")), "two actors on one line are skipped");
assert.ok(!byName.has("Jung Hae In"), "same person written twice is kept once");
assert.equal(res.entries.length, 8);

// No cast section.
assert.deepEqual(parseArticleCast("== Plot ==\nSomething."), { hasSection: false, parsed: false, entries: [] });

// Cast as a table: section found, nothing parsed.
const table = parseArticleCast(`== Cast ==\n{| class="wikitable"\n! Actor !! Role\n|-\n| [[A]] || B\n|}\n== Ratings ==`);
assert.equal(table.hasSection, true);
assert.equal(table.parsed, false);

// "Cast and characters" heading and a flat list without sub-headings.
const flat = parseArticleCast(`== Cast and characters ==\n* [[Lee Min-ho]] as Jung Tae-eul\n* Kim Go-eun as Lee Gon's friend\n== Ratings ==`);
assert.equal(flat.entries.length, 2);
assert.equal(flat.entries[0].role, "supporting");
assert.equal(flat.entries[1].character, "Lee Gon's friend");

assert.equal(normalizeName("Jung Hae-in"), normalizeName("Jung Hae In"));
assert.equal(normalizeName("Jung Hae-in"), "junghaein");

console.log("cast parser: all checks passed");
