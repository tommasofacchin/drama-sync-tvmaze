// src/jobs/importShow.ts
//
// Everything we store for one K-drama: the drama row, genres, episodes and
// cast (main cast first, then guest cast flagged as such).

import { fetchSeasonEpisodesWithGuestCast, fetchShowWithDetails, TvmazeCastItem } from "../tvmaze/client";
import { isKDrama, mapTvmazeShowToDramaRow, upsertDrama } from "../db/drama";
import { replaceDramaGenres } from "../db/genre";
import { replaceTvmazeAliases } from "../db/alias";
import { aliasNames } from "../tvmaze/aliases";
import { mapTvmazeEpisodeToEpisodeRow, replaceEpisodes } from "../db/episode";
import { mapCastItemToDramaActorRow, mapTvmazePersonToActorRow, replaceDramaActors, upsertActors } from "../db/actor";

const INCLUDE_GUEST_CAST = process.env.INCLUDE_GUEST_CAST !== "false";

export type ImportResult = "imported" | "skipped" | "missing";

export async function importShow(showId: number): Promise<ImportResult> {
  const show = await fetchShowWithDetails(showId);
  if (!show) return "missing";
  if (!isKDrama(show)) return "skipped";

  const row = mapTvmazeShowToDramaRow(show);
  const dramaId = await upsertDrama(row);

  await replaceDramaGenres(dramaId, show.genres ?? []);

  const akas = show._embedded?.akas;
  if (akas) await replaceTvmazeAliases(dramaId, aliasNames(akas, [row.title, row.original_title]));

  const episodes = show._embedded?.episodes ?? [];
  await replaceEpisodes(
    dramaId,
    episodes.map((e) => mapTvmazeEpisodeToEpisodeRow(dramaId, e)).filter((r): r is NonNullable<typeof r> => r !== null)
  );

  const mainCast = show._embedded?.cast ?? [];
  const guestCast: TvmazeCastItem[] = [];
  if (INCLUDE_GUEST_CAST) {
    for (const season of show._embedded?.seasons ?? []) {
      const seasonEpisodes = await fetchSeasonEpisodesWithGuestCast(season.id);
      seasonEpisodes.forEach((e) => guestCast.push(...(e._embedded?.guestcast ?? [])));
    }
  }

  // One row per person: main cast wins over guest appearances.
  const byPerson = new Map<number, { item: TvmazeCastItem; isGuest: boolean }>();
  mainCast.forEach((item) => {
    if (item?.person?.id && !byPerson.has(item.person.id)) byPerson.set(item.person.id, { item, isGuest: false });
  });
  guestCast.forEach((item) => {
    if (item?.person?.id && !byPerson.has(item.person.id)) byPerson.set(item.person.id, { item, isGuest: true });
  });

  const people = Array.from(byPerson.values());
  const actorIds = await upsertActors(people.map(({ item }) => mapTvmazePersonToActorRow(item.person)));
  const castRows = people
    .map(({ item, isGuest }, order) => {
      const actorId = actorIds.get(item.person.id);
      return actorId ? mapCastItemToDramaActorRow(dramaId, actorId, item, order, isGuest) : null;
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);
  await replaceDramaActors(dramaId, castRows, people.map(({ item }) => item.person.name));

  console.log(
    `  ✓ ${row.title}${row.original_title ? ` (${row.original_title})` : ""}: ` +
      `${episodes.length} episodes, ${mainCast.length} cast, ${people.length - mainCast.length} guests`
  );
  return "imported";
}
