// src/tvmaze/peopleUpdates.test.ts: run with npm run test:people
import assert from "node:assert/strict";
import { peopleToRead, type KnownActor } from "./peopleUpdates";

const a = (id: number, person: number, url: string | null = "u"): KnownActor => ({ id, tvmaze_person_id: person, photo_url: null, tvmaze_url: url });
const ids = (list: { actor: KnownActor }[]) => list.map((u) => u.actor.id);

const { old, changed } = peopleToRead(
  [a(1, 10), a(2, 20), a(3, 30), a(4, 40, null), a(5, 50, null), a(6, 60)],
  { "10": 300, "20": 100, "30": 200, "40": 50, "999": 900 },
  100
);
// Only ours, only after the saved point (100 itself is done), oldest first.
assert.deepEqual(ids(changed), [3, 1]);
// Never read again: always, even with an old date. Gone from TVmaze (5, 6): left alone.
assert.deepEqual(ids(old), [4]);

console.log("people updates: ok");
