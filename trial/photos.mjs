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

const byDate = new Map();
for (let i = 0; i < ACTORS.length; i += 6) {
  const rows = await sparql(`SELECT ?p ?d ?l ?cat (GROUP_CONCAT(DISTINCT ?a;separator="|") AS ?also) WHERE {
    VALUES ?d { ${ACTORS.slice(i, i + 6).map(([, , d]) => `"${d}T00:00:00Z"^^xsd:dateTime`).join(' ')} }
    VALUES ?job { wd:Q33999 wd:Q10800557 wd:Q10798782 wd:Q177220 wd:Q2259451 wd:Q4610556 }
    ?p wdt:P569 ?d; wdt:P106 ?job; rdfs:label ?l. FILTER(LANG(?l)="en")
    OPTIONAL { ?p wdt:P373 ?cat } OPTIONAL { ?p skos:altLabel ?a. FILTER(LANG(?a)="en") } } GROUP BY ?p ?d ?l ?cat`);
  for (const r of rows) { const d = r.d.value.slice(0, 10); if (!byDate.has(d)) byDate.set(d, []); byDate.get(d).push({ q: r.p.value.split('/').pop(), name: r.l.value, also: r.also.value.split('|'), cat: r.cat?.value }); }
}
let newer = 0;
for (const [id, name, born, photo] of ACTORS) {
  const out = { id, name };
  try {
    const best = (byDate.get(born) || []).map((p) => ({ ...p, score: Math.max(...[p.name, ...p.also].filter(Boolean).map((n) => like(name, n))) })).sort((a, b) => b.score - a.score)[0];
    // When TVmaze got the photo: it was taken that day or before, so anything later is surely newer.
    const head = await fetch(photo, { method: 'HEAD', headers: { 'User-Agent': UA } });
    const stamp = Date.parse(head.headers.get('last-modified') || '');
    out.now = Number.isFinite(stamp) ? new Date(stamp).toISOString().slice(0, 10) : '';
    if (!best || best.score < 0.5) { out.none = best ? `${best.name} ${best.score.toFixed(2)}` : 'nobody'; } else {
      Object.assign(out, { q: best.q, wiki: best.name, score: +best.score.toFixed(2), cat: best.cat });
      const all = new Map();
      for (const f of await search(`haswbstatement:P180=${best.q}`)) all.set(f.id, f);
      if (best.cat) for (const f of await search(`deepcat:"${best.cat}"`)) all.set(f.id, f);
      out.seen = all.size;
      let ok = [...all.values()].filter((f) => f.taken && out.now && f.taken > out.now && f.h > f.w && f.w >= 400 && !SEVERAL.test(f.file)).sort((a, b) => b.taken.localeCompare(a.taken)).slice(0, 20);
      if (ok.length) {
        const ent = (await commons({ action: 'wbgetentities', ids: ok.map((f) => f.id).join('|') })).entities;
        ok = ok.filter((f) => { const who = ent[f.id]?.statements?.P180 || []; return who.length <= 1 || who.every((s) => s.mainsnak?.datavalue?.value?.id === best.q || s.rank === 'deprecated'); });
      }
      out.newer = ok.slice(0, 4).map(({ id: _, up, ...f }) => f);
      if (out.newer.length) newer++;
    }
  } catch (error) { out.error = String(error.message).slice(0, 200); }
  console.log('@@' + JSON.stringify(out));
}
console.log(`@@TOTAL ${newer} of ${ACTORS.length} actors have a newer photo`);
