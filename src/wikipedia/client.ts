// src/wikipedia/client.ts
//
// Wikidata and English Wikipedia, both free to use with no key:
//   * Wikidata (CC0): which English article belongs to a TVmaze show (P8600),
//     and which Wikidata item each actor article is.
//   * Wikipedia (CC BY-SA, credit required): the article wikitext, read in
//     batches of 50 pages per call.
// Calls are spaced out (WIKI_MIN_INTERVAL_MS, default 1 s) and 429 / 5xx are
// retried, as Wikimedia asks of bots. maxlag makes us back off when their
// servers are busy.

const USER_AGENT =
  "gyul-drama-sync/2.0 (https://mygyul.com; +https://github.com/tommasofacchin/drama-sync-tvmaze)";
const WIKI_API = "https://en.wikipedia.org/w/api.php";
const SPARQL = "https://query.wikidata.org/sparql";
const MIN_INTERVAL_MS = Number(process.env.WIKI_MIN_INTERVAL_MS || 1000);
const MAX_ATTEMPTS = 6;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let lastCallAt = 0;
export let wikiCalls = 0;

async function request(url: string, init: RequestInit = {}): Promise<unknown> {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const wait = lastCallAt + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastCallAt = Date.now();
    wikiCalls++;
    let res: Response;
    try {
      res = await fetch(url, {
        ...init,
        headers: { "User-Agent": USER_AGENT, Accept: "application/json", ...(init.headers ?? {}) },
      });
    } catch (error) {
      if (attempt === MAX_ATTEMPTS) throw error;
      await sleep(2000 * attempt);
      continue;
    }
    if (res.ok) {
      const body = (await res.json()) as { error?: { code?: string; info?: string } };
      if (body?.error?.code === "maxlag") {
        await sleep(5000 * attempt);
        continue;
      }
      if (body?.error) throw new Error(`Wikipedia API: ${body.error.code} ${body.error.info ?? ""}`);
      return body;
    }
    if (res.status === 429 || res.status >= 500) {
      const retryAfter = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 3000 * 2 ** (attempt - 1));
      continue;
    }
    throw new Error(`${res.status} on ${url.slice(0, 120)}: ${(await res.text()).slice(0, 200)}`);
  }
  throw new Error(`Gave up on ${url.slice(0, 120)} after ${MAX_ATTEMPTS} attempts`);
}

function wikiUrl(params: Record<string, string>) {
  const q = new URLSearchParams({ format: "json", formatversion: "2", maxlag: "5", ...params });
  return `${WIKI_API}?${q}`;
}

// TVmaze show id -> English Wikipedia article title, from Wikidata (P8600).
export async function findArticlesByTvmazeId(tvmazeIds: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  for (let i = 0; i < tvmazeIds.length; i += 200) {
    const values = tvmazeIds.slice(i, i + 200).map((id) => `"${Number(id)}"`).join(" ");
    const query = `
      SELECT ?tv ?title WHERE {
        VALUES ?tv { ${values} }
        ?item wdt:P8600 ?tv.
        ?article schema:about ?item;
                 schema:isPartOf <https://en.wikipedia.org/>;
                 schema:name ?title.
      }`;
    const body = (await request(SPARQL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/sparql-results+json" },
      body: new URLSearchParams({ query }),
    })) as { results: { bindings: { tv: { value: string }; title: { value: string } }[] } };
    for (const b of body.results.bindings) {
      const tv = Number(b.tv.value);
      if (!out.has(tv)) out.set(tv, b.title.value);
    }
  }
  return out;
}

export type WikiPage = {
  requested: string; // title we asked for
  title: string; // final title after redirects
  revid: number;
  wikitext: string;
};

// Current wikitext of many articles, 50 per call. Missing pages are left out.
export async function fetchWikitexts(titles: string[]): Promise<Map<string, WikiPage>> {
  const out = new Map<string, WikiPage>();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const body = (await request(
      wikiUrl({
        action: "query",
        prop: "revisions",
        rvprop: "ids|content",
        rvslots: "main",
        redirects: "1",
        titles: batch.join("|"),
      })
    )) as {
      query?: {
        normalized?: { from: string; to: string }[];
        redirects?: { from: string; to: string }[];
        pages?: { title: string; missing?: boolean; revisions?: { revid: number; slots: { main: { content: string } } }[] }[];
      };
    };
    const q = body.query ?? {};
    const pages = new Map((q.pages ?? []).filter((p) => !p.missing && p.revisions?.length).map((p) => [p.title, p]));
    const norm = new Map((q.normalized ?? []).map((n) => [n.from, n.to]));
    const redir = new Map((q.redirects ?? []).map((r) => [r.from, r.to]));
    for (const requested of batch) {
      const n = norm.get(requested) ?? requested;
      const final = redir.get(n) ?? n;
      const page = pages.get(final);
      if (!page) continue;
      const rev = page.revisions![0];
      out.set(requested, { requested, title: page.title, revid: rev.revid, wikitext: rev.slots.main.content });
    }
  }
  return out;
}

// Article title -> Wikidata item (e.g. Q12345), 50 per call. Follows redirects.
export async function fetchWikidataIds(titles: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = Array.from(new Set(titles));
  for (let i = 0; i < unique.length; i += 50) {
    const batch = unique.slice(i, i + 50);
    const body = (await request(
      wikiUrl({ action: "query", prop: "pageprops", ppprop: "wikibase_item", redirects: "1", titles: batch.join("|") })
    )) as {
      query?: {
        normalized?: { from: string; to: string }[];
        redirects?: { from: string; to: string }[];
        pages?: { title: string; missing?: boolean; pageprops?: { wikibase_item?: string } }[];
      };
    };
    const q = body.query ?? {};
    const items = new Map((q.pages ?? []).filter((p) => p.pageprops?.wikibase_item).map((p) => [p.title, p.pageprops!.wikibase_item!]));
    const norm = new Map((q.normalized ?? []).map((n) => [n.from, n.to]));
    const redir = new Map((q.redirects ?? []).map((r) => [r.from, r.to]));
    for (const t of batch) {
      const n = norm.get(t) ?? t;
      const qid = items.get(redir.get(n) ?? n);
      if (qid) out.set(t, qid);
    }
  }
  return out;
}

// Full-text search, first results' titles.
export async function searchArticles(query: string, limit = 5): Promise<string[]> {
  const body = (await request(
    wikiUrl({ action: "query", list: "search", srsearch: query, srlimit: String(limit), srprop: "" })
  )) as { query?: { search?: { title: string }[] } };
  return (body.query?.search ?? []).map((s) => s.title);
}

// TVmaze show id -> Korean label on Wikidata, only when it is in Hangul.
export async function koreanLabelsByTvmazeId(tvmazeIds: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  for (let i = 0; i < tvmazeIds.length; i += 200) {
    const values = tvmazeIds.slice(i, i + 200).map((id) => `"${Number(id)}"`).join(" ");
    const query = `
      SELECT ?tv ?label WHERE {
        VALUES ?tv { ${values} }
        ?item wdt:P8600 ?tv; rdfs:label ?label.
        FILTER(LANG(?label) = "ko")
      }`;
    const body = (await request(SPARQL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/sparql-results+json" },
      body: new URLSearchParams({ query }),
    })) as { results: { bindings: { tv: { value: string }; label: { value: string } }[] } };
    for (const b of body.results.bindings) {
      if (/\p{Script=Hangul}/u.test(b.label.value)) out.set(Number(b.tv.value), b.label.value);
    }
  }
  return out;
}
