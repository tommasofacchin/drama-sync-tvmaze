// src/jobs/syncImages.ts
//
// Photo gallery of each drama from TVmaze (/shows/:id/images): backgrounds,
// posters and banners, written to drama_image. Picks the dramas that are due:
//   * never synced;
//   * airing or recent dramas (last 18 months): again every 14 days;
//   * older dramas: again every 180 days.
// One TVmaze call per drama, through the same rate-limited queue as the sync.
// Hide a bad image by hand with drama_image.hidden = true: the job keeps it hidden.
//
//   npm run images                       # due dramas, within MAX_MINUTES
//   IMAGES_DRAMA_IDS=12,34 npm run images  # only these dramas, due or not

import { fetchShowImages, apiCalls, type TvmazeShowImage } from "../tvmaze/client";
import { readDramasForImages, readImageStates, saveImages, type DramaImageRow, type ImageDrama, type ImageState } from "../db/images";

const MAX_MINUTES = Number(process.env.MAX_MINUTES || 50);
const MAX_PER_DRAMA = Number(process.env.IMAGES_MAX_PER_DRAMA || 24);
const ONLY_IDS = (process.env.IMAGES_DRAMA_IDS || "")
  .split(",")
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isInteger(n) && n > 0);
const DAY = 24 * 3600 * 1000;

// Gallery order: backgrounds (stills) first, then posters, then banners.
// Typography images (title logos) and unclassified legacy ones are skipped.
const TYPE_ORDER: Record<string, number> = { background: 0, poster: 1, banner: 2 };

function isRecent(drama: ImageDrama, now: number) {
  if (drama.status === "Running" || drama.status === "In Development" || drama.status === "To Be Determined") return true;
  const premiered = drama.premiered_date ? Date.parse(drama.premiered_date) : NaN;
  return Number.isFinite(premiered) && now - premiered < 548 * DAY;
}

function isDue(drama: ImageDrama, state: ImageState | undefined, now: number) {
  if (!state?.synced_at) return true;
  return now - Date.parse(state.synced_at) > (isRecent(drama, now) ? 14 : 180) * DAY;
}

export function toRows(dramaId: number, images: TvmazeShowImage[]): DramaImageRow[] {
  return images
    .filter((img) => img.type && img.type in TYPE_ORDER && img.resolutions?.original?.url)
    .sort((a, b) => {
      const t = TYPE_ORDER[a.type!] - TYPE_ORDER[b.type!];
      if (t !== 0) return t;
      if (a.main !== b.main) return a.main ? -1 : 1;
      return a.id - b.id;
    })
    .slice(0, MAX_PER_DRAMA)
    .map((img, i) => ({
      drama_id: dramaId,
      tvmaze_id: img.id,
      type: img.type!,
      is_main: Boolean(img.main),
      url: img.resolutions.original!.url,
      medium_url: img.resolutions.medium?.url ?? null,
      width: img.resolutions.original!.width ?? null,
      height: img.resolutions.original!.height ?? null,
      sort_order: i,
    }));
}

async function main() {
  const startedAt = Date.now();
  const deadline = startedAt + MAX_MINUTES * 60_000;
  const now = Date.now();

  const [dramas, states] = await Promise.all([readDramasForImages(), readImageStates()]);
  const due = dramas
    .filter((d) => (ONLY_IDS.length ? ONLY_IDS.includes(Number(d.id)) : isDue(d, states.get(Number(d.id)), now)))
    .sort((a, b) => {
      // Never synced first, then recent dramas, then newest premiere.
      const sa = states.get(Number(a.id))?.synced_at ? 1 : 0;
      const sb = states.get(Number(b.id))?.synced_at ? 1 : 0;
      if (sa !== sb) return sa - sb;
      const ra = isRecent(a, now) ? 0 : 1;
      const rb = isRecent(b, now) ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return String(b.premiered_date || "").localeCompare(String(a.premiered_date || ""));
    });

  console.log(`Images sync: ${due.length} of ${dramas.length} dramas due`);

  let done = 0, withImages = 0, imagesTotal = 0, failed = 0;
  for (const drama of due) {
    if (Date.now() > deadline) {
      console.log(`Time budget of ${MAX_MINUTES} min reached; the next run continues from here.`);
      break;
    }
    try {
      const images = await fetchShowImages(Number(drama.tvmaze_id));
      const rows = toRows(Number(drama.id), images ?? []);
      // A show TVmaze no longer has (404): keep what we stored, just record the visit.
      await saveImages(Number(drama.id), rows, images === null);
      done++;
      if (rows.length) withImages++;
      imagesTotal += rows.length;
      if (done % 100 === 0) console.log(`  … ${done}/${due.length}`);
    } catch (error) {
      failed++;
      console.error(`  ✗ ${drama.title} (#${drama.id}):`, error instanceof Error ? error.message : error);
      if (failed >= 20) throw new Error("Too many failures in one run, stopping.");
    }
  }

  console.log(
    `Done: ${done}/${due.length} synced, ${withImages} with images, ${imagesTotal} images, ${failed} failed, ` +
      `${apiCalls} TVmaze calls, ${Math.round((Date.now() - startedAt) / 1000)}s`
  );
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Images sync failed:", err);
    process.exit(1);
  });
}
