// src/ost/match.test.ts — run with: npm run test:ost
// Album titles taken from a real Deezer search (Dec 2026).

import assert from "node:assert/strict";
import { matchAlbum, pickAlbums, inReleaseWindow } from "./match";
import type { DeezerAlbum } from "../deezer/client";

let id = 1;
const al = (title: string, artist: string, record_type = "single", nb_tracks = 2): DeezerAlbum => ({
  id: id++, title, artist: { id: 0, name: artist }, record_type, nb_tracks,
});

type Case = [DeezerAlbum, string, string | null, boolean];
const cases: Case[] = [
  // official
  [al("Crash Landing on You OST Part 11", "IU"), "Crash Landing on You", "사랑의 불시착", true],
  [al("Crash Landing on You (Original Television Soundtrack), Pt. 2", "Yoonmirae"), "Crash Landing on You", null, true],
  [al("Crash Landing on You OST", "Various Artists", "album", 28), "Crash Landing on You", null, true],
  [al("Queen of Tears (Original Television Soundtrack), Pt.10", "dori"), "Queen of Tears", null, true],
  [al("Queen of Tears (Original Television Soundtrack) Special Track", "Kim Soo Hyun"), "Queen of Tears", null, true],
  [al("Lovely Runner, Pt. 1 (Original Soundtrack)", "ECLIPSE", "ep", 8), "Lovely Runner", null, true],
  [al("Twenty-Five Twenty-One OST Part 4", "Wonstein"), "Twenty Five Twenty One", null, true],
  [al("HOSPITAL PLAYLIST OST Part 2", "JOY"), "Hospital Playlist", null, true],
  [al("HOSPITAL PLAYLIST Season2, Pt. 4 (Original Television Soundtrack)", "TWICE"), "Hospital Playlist", null, true],
  [al("ITAEWON CLASS (Original Television Soundtrack) Pt. 12", "V"), "Itaewon Class", null, true],
  [al("Reply 1988 (Original Television Soundtrack), Pt. 2", "Lee Juck", "single", 1), "Reply 1988", null, true],
  [al("Extraordinary Attorney Woo (Original Television SoundTrack) Pt. 1", "Kim Jong Wan of Nell"), "Extraordinary Attorney Woo", null, true],
  [al("Extraordinary Attorney Woo (Original Television Soundtrack) Pt. 7 - Flash", "MayTree", "single", 1), "Extraordinary Attorney Woo", null, true],
  [al("Melting (A Business Proposal OST Part.4)", "BamBam"), "Business Proposal", "사내맞선", true],
  [al("Love, Maybe (A Business Proposal OST Special Track)", "MeloMance"), "Business Proposal", null, true],
  [al("A Business Proposal OST", "Various Artists", "album", 35), "Business Proposal", null, true],
  [al("When The Phone Rings, Pt. 6 (Original Soundtrack)", "Yoo Yeon Seok"), "When the Phone Rings", null, true],
  [al("도깨비 OST Part 1", "찬열, 펀치"), "Goblin", "도깨비", true],
  // covers, fan albums, unrelated
  [al("Goblin Ost Album", "K-Drama Music", "album", 10), "Goblin", "도깨비", false],
  [al("Goblin OST Piano Collection", "Kairos Covers", "album", 16), "Goblin", null, false],
  [al("Goblin OST / 도깨비 OST (Piano Version)", "Relivka", "album", 8), "Goblin", "도깨비", false],
  [al("beautiful life (goblin ost)", "Jô Marcos", "single", 1), "Goblin", null, false],
  [al("Stay With Me (Goblin OST)", "Ragakov", "single", 1), "Goblin", null, false],
  [al("Stay with Me (Goblin OST, LIVE)", "SoundNJoy", "single", 1), "Goblin", null, false],
  [al("Goblin City (Holy Ghost! / Run Roc Remixes)", "Panthers"), "Goblin", null, false],
  [al("도깨비 Fan-Made Inspired Ost, Vol. 2", "3Min Echo", "ep", 5), "Goblin", "도깨비", false],
  [al("Moving Out 2 (Original Soundtrack)", "Brad Gentle", "album", 24), "Moving", "무빙", false],
  [al("Moving Picture - Producing Practising prior to first Music OST creating", "Yang", "album", 31), "Moving", "무빙", false],
  [al("When The Phone Rings OST", "Shin Giwon Piano", "album", 7), "When the Phone Rings", null, false],
  [al("Kpop OST Guitar Twenty Five Twenty One", "Vita", "album", 9), "Twenty Five Twenty One", null, false],
  [al("피아노로 다시 듣는 응답하라 1988 OST 베스트", "Five Sense", "album", 40), "Reply 1988", "응답하라 1988", false],
  [al("Reply 1988 10th Anniversary, Pt. 1 (Original Soundtrack)", "Park Bo Gum", "single", 1), "Reply 1988", null, false],
  [al("Queen Of Tears | Ost Album", "K-Drama Music", "album", 13), "Queen of Tears", null, false],
  // same name, another work (first full run, Dec 2026)
  [al("Glitch (Original Soundtrack from ACID Vynil)", "Various Artists", "album", 2), "Glitch", null, false],
  [al("Running Man (Original Soundtrack of Running Man Philippines)", "Various Artists"), "Running Man", null, false],
  [al("First Love Story (Original Soundtrack from the Webtoon Fight For My Way)", "Various Artists"), "A First Love Story", null, false],
  [al("LEVEL UP (FROM \"PIT BABE THE SERIES 2\" ORIGINAL SOUND TRACK)", "Various Artists"), "Level Up", null, false],
  [al("Traveler (旅行き者) [Opening Theme] [From \"Legend Of Glaive: Chapter 1 Prologue Original Soundtrack\"]", "X"), "Traveler", null, false],
  [al("The Glory, Pt. 1 (Original Soundtrack from the Netflix Series)", "Various Artists"), "The Glory", null, true],
  [al("Call It Love, Pt. 1 (Original Soundtrack from the Disney+ Original Series)", "A"), "Call It Love", null, true],
  [al("What Comes After Love (Original Soundtrack from the Coupang Play Series)", "A", "album", 12), "What Comes After Love", null, true],
  [al("Photo of My Mind (Crash Landing on You OST Part.6)", "Song Ga In"), "Crash Landing on You", null, true],
];

let failed = 0;
for (const [album, title, originalTitle, expected] of cases) {
  const got = matchAlbum(album, { title, originalTitle }) !== null;
  if (got !== expected) {
    failed++;
    console.error(`✗ "${album.title}" (${album.artist?.name}) for ${title}: expected ${expected}, got ${got}`);
  }
}

// Season and part, and parts preferred over the full album.
const hp = matchAlbum(al("HOSPITAL PLAYLIST Season2, Pt. 4 (Original Television Soundtrack)", "TWICE"), { title: "Hospital Playlist" });
assert.equal(hp?.season, 2);
assert.equal(hp?.part, 4);
const picked = pickAlbums(
  [
    al("Crash Landing on You OST", "Various Artists", "album", 28),
    al("Crash Landing on You OST Part 2", "A"),
    al("Crash Landing on You OST Part 1", "B"),
  ],
  { title: "Crash Landing on You" }
);
assert.deepEqual(picked.map((m) => m.part), [1, 2]);
const onlyFull = pickAlbums([al("A Business Proposal OST", "Various Artists", "album", 35)], { title: "Business Proposal" });
assert.equal(onlyFull.length, 1);

// Same part twice in one season: keep the oldest release.
const tb = pickAlbums(
  [{ ...al("True Beauty Season 1, Part.1 (Original Soundtrack)", "B"), id: 617295541 }, { ...al("True Beauty, Pt. 1 (Original Television Soundtrack)", "A"), id: 317518527 }],
  { title: "True Beauty" }
);
assert.deepEqual(tb.map((m) => m.album.id), [317518527]);

// Release window: "Lost" (2021) is not the 2006-2010 American "Lost".
assert.equal(inReleaseWindow("2007-05-01", { premiered_date: "2021-05-29", ended_date: "2021-07-18" }, null), false);
assert.equal(inReleaseWindow("2021-04-23", { premiered_date: "2022-06-24", ended_date: "2022-07-08" }, null), false);
assert.equal(inReleaseWindow("2021-06-10", { premiered_date: "2021-05-29", ended_date: "2021-07-18" }, null), true);
assert.equal(inReleaseWindow("2021-03-01", { premiered_date: "2021-05-29", ended_date: null }, null), true);
assert.equal(inReleaseWindow("2025-01-10", { premiered_date: "2020-03-17", ended_date: "2020-05-21" }, 2), true);
assert.equal(inReleaseWindow(null, { premiered_date: "2020-03-17" }, null), true);

if (failed) {
  console.error(`${failed} of ${cases.length} cases failed`);
  process.exit(1);
}
console.log(`OK: ${cases.length} album cases and the picking rules pass`);
