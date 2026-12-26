// One-off trial: for some actors, the photos on Wikimedia Commons that are newer than the one
// from TVmaze. Reads public pages only: no database, no secrets. One JSON line per actor.
import { readFileSync } from 'node:fs';
const UA = 'gyul-drama-sync/2.0 (https://mygyul.com; +https://github.com/tommasofacchin/drama-sync-tvmaze)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, init = {}) {
  for (let i = 1; i <= 5; i++) {
    await sleep(1000);
    const res = await fetch(url, { ...init, headers: { 'User-Agent': UA, Accept: 'application/json', ...(init.headers || {}) } });
    if (res.ok) { const body = await res.json(); if (body.error) throw new Error(JSON.stringify(body.error).slice(0, 200)); return body; }
    if (res.status !== 429 && res.status < 500) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
    await sleep((Number(res.headers.get('retry-after')) || 3 * i) * 1000);
  }
  throw new Error('gave up');
}
const sparql = async (query) => (await get('https://query.wikidata.org/sparql', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/sparql-results+json' }, body: new URLSearchParams({ query }) })).results.bindings;
const commons = (p) => get(`https://commons.wikimedia.org/w/api.php?${new URLSearchParams({ format: 'json', formatversion: '2', ...p })}`);

const ACTORS = readFileSync(new URL('./actors.txt', import.meta.url), 'utf8').trim().split('\n').map((l) => l.split('|'));
const text = (html) => String(html || '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');
const grams = (s) => { const p = `_${plain(s)}_`; return new Set([...p].slice(1).map((c, i) => p[i] + c)); };
const like = (a, b) => { const x = grams(a), y = grams(b); let n = 0; x.forEach((g) => { if (y.has(g)) n++; }); return (2 * n) / (x.size + y.size); };

const MONTHS = 'january february march april may june july august september october november december'.split(' ');
// The day it was taken, as text: "15 April 2024", "2025-06-04 10:00", "April 2024". '' when unclear.
function day(value) {
  const s = text(value).toLowerCase();
  let m = s.match(/\b(20\d\d)-(\d\d)-(\d\d)\b/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/\b(\d{1,2}) ([a-z]+) (20\d\d)\b/); if (m && MONTHS.includes(m[2])) return `${m[3]}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/\b([a-z]+) (20\d\d)\b/); if (m && MONTHS.includes(m[1])) return `${m[2]}-${String(MONTHS.indexOf(m[1]) + 1).padStart(2, '0')}-01`;
  return '';
}
const SEVERAL = /\band\b|&|\bwith\b|,.*,| x |signature|logo|autograph|group|cast|poster|handprint/i;
const II = { prop: 'imageinfo', iiprop: 'size|timestamp|extmetadata', iiextmetadatafilter: 'DateTimeOriginal|Artist|LicenseShortName' };
const info = (f) => { const m = f.imageinfo?.[0]; if (!m) return null; const e = m.extmetadata || {}; return { id: `M${f.pageid}`, file: f.title.replace(/^File:/, ''), w: m.width, h: m.height, taken: day(e.DateTimeOriginal?.value), up: m.timestamp.slice(0, 10), by: text(e.Artist?.value).slice(0, 50), lic: text(e.LicenseShortName?.value) }; };
const search = async (q) => ((await commons({ action: 'query', generator: 'search', gsrsearch: `${q} filetype:bitmap`, gsrnamespace: '6', gsrsort: 'create_timestamp_desc', gsrlimit: '40', ...II })).query?.pages || []).map(info).filter(Boolean);

const found = [...await search('deepcat:"Park Bo-gum"')].filter((f) => f.taken > '2016-10-23' && f.h > f.w && f.w >= 400 && !SEVERAL.test(f.file)).sort((a, b) => b.taken.localeCompare(a.taken)).slice(0, 8);
const who = found.length ? (await commons({ action: 'wbgetentities', ids: found.map((f) => f.id).join('|') })).entities : {};
for (const f of found) console.log('@@' + JSON.stringify({ bogum: f, depicts: (who[f.id]?.statements?.P180 || []).map((x) => x.mainsnak?.datavalue?.value?.id) }));
const picks = JSON.parse(readFileSync(new URL('./picks.json', import.meta.url), 'utf8'));
for (const [id, file] of Object.entries(picks)) {
  try {
    const p = (await commons({ action: 'query', titles: `File:${file}`, prop: 'imageinfo|categories', cllimit: '30', iiprop: 'url|size|extmetadata', iiurlwidth: '330', iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl|ImageDescription|Restrictions' })).query.pages[0];
    const m = p.imageinfo?.[0]; const e = m?.extmetadata || {};
    const r = m ? await fetch(m.thumburl, { headers: { 'User-Agent': UA } }) : null;
    console.log('@@' + JSON.stringify({ id, file, ok: r?.status, bytes: r && (await r.arrayBuffer()).byteLength, thumb: m?.thumburl, by: text(e.Artist?.value).slice(0, 60), lic: text(e.LicenseShortName?.value), licUrl: e.LicenseUrl?.value, about: text(e.ImageDescription?.value).slice(0, 110), watch: (p.categories || []).map((c) => c.title.replace('Category:', '')).filter((c) => /delet|review|license|licence/i.test(c)) }));
  } catch (error) { console.log('@@' + JSON.stringify({ id, file, error: error.message })); }
}
