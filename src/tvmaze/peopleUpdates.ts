// src/tvmaze/peopleUpdates.ts
// Which of our actors to read again, given TVmaze's list of people updates.

export type KnownActor = {
  id: number;
  tvmaze_person_id: number;
  photo_url: string | null;
  tvmaze_url: string | null;
};
export type PersonUpdate = { actor: KnownActor; ts: number };

// `updates`: every TVmaze person with the time of the last change (unix seconds).
// People TVmaze no longer lists are left as they are.
export function peopleToRead(actors: KnownActor[], updates: Record<string, number>, since: number) {
  const listed = actors
    .map((actor) => ({ actor, ts: Number(updates[String(actor.tvmaze_person_id)] ?? 0) }))
    .filter((u) => u.ts > 0);
  return {
    // Rows from before we saved tvmaze_url: never read again since then, whatever their date.
    old: listed.filter((u) => !u.actor.tvmaze_url),
    // Oldest change first, so the saved point can move forward as we go.
    changed: listed
      .filter((u) => u.actor.tvmaze_url && u.ts > since)
      .sort((a, b) => a.ts - b.ts || a.actor.id - b.actor.id),
  };
}
