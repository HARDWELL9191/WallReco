// For You. Finds wallpapers from the categories you picked and ones like your favorites, reads their
// tags, and lets the on-device AI put the closest to your taste first. Nothing about you leaves the PC.

import { categoryById } from "./categories";
import { native } from "./native";
import { message, store } from "./store";
import { details, type Query, search, type Wallpaper } from "./wallhaven";
import { mix, percent, score, type Taste, textKey, type Vec, wallpaperKey, words } from "./rank";

export interface Pick { w: Wallpaper; match: number | null; from: string }
interface Source { id: string; query: Omit<Query, "ratio" | "min">; page: number; last: number }

const BATCH = 16;
const describe = (w: Wallpaper, tags: string[]) => `${w.category} wallpaper. ${tags.slice(0, 20).join(", ")}`;

class Reco {
  picks: Pick[] = [];
  busy = false;
  done = false;
  error: string | null = null;
  /** The AI couldn't run: ranked by matching tags instead. */
  plain = false;
  #key = "";
  #run = 0;
  #sources: Source[] = [];
  #pool: { w: Wallpaper; from: string }[] = [];
  #seen = new Set<string>();

  get ready() { return !!store.settings.interests?.length || store.favorites.length > 0; }

  /** Builds the first picks, once per choice of interests, aspect ratio and size. */
  ensure() {
    const { interests, ratio, min } = store.settings;
    const key = JSON.stringify([interests, ratio, min]);
    if (!this.ready || key === this.#key) return;
    this.#key = key;
    this.rebuild();
  }

  rebuild() {
    this.#run++;
    this.picks = [];
    this.#pool = [];
    this.#seen = new Set();
    this.done = false;
    this.busy = false;
    this.error = null;
    // A different start each day and each time you refresh.
    const shuffled = [...(store.settings.interests ?? [])].sort(() => Math.random() - 0.5);
    this.#sources = [
      ...store.favorites.slice(0, 12).sort(() => Math.random() - 0.5).slice(0, 2).map((f): Source => ({ id: `like:${f.id}`, query: { q: `like:${f.id}`, sort: "relevance" }, page: 0, last: 9 })),
      ...shuffled.map((id, i): Source => {
        const c = categoryById(id);
        return { id, query: { q: c?.q, kind: c?.kind, color: c?.color, sort: i % 2 ? "toplist" : "favorites", range: "1y" }, page: Math.floor(Math.random() * 2), last: 9 };
      }),
    ];
    void this.more();
  }

  async more() {
    if (this.busy || this.done) return;
    const run = this.#run;
    const here = () => run === this.#run;
    this.busy = true;
    this.error = null;
    store.notify();
    try {
      if (this.#pool.length < BATCH) await this.#fill(here);
      if (!here()) return;
      const batch = this.#pool.splice(0, BATCH);
      if (!batch.length) { this.done = true; return; }
      const tagged = (await each(batch, 4, async (x) => ({ ...x, tags: await tagsOf(x.w) }))).filter((x) => !!x);
      if (!tagged.length) throw new Error("Couldn't read about these wallpapers. Try again in a bit.");
      const { vectors, taste } = await this.#think(tagged);
      if (!here()) return;
      const scored = tagged.map((x) => ({ ...x, score: score(vectors.get(wallpaperKey(x.w.id))!, taste) }));
      const have = store.hidden();
      this.picks = [...this.picks, ...mix(scored).filter((x) => !have.has(x.w.id)).map((x): Pick => ({ w: x.w, from: x.from, match: this.plain ? null : percent(x.score) }))];
    } catch (e) {
      if (here()) this.error = message(e);
    } finally {
      if (here()) { this.busy = false; store.notify(); }
    }
  }

  /** The next page of six sources, dealt out one from each in turn. */
  async #fill(here: () => boolean) {
    const { ratio, min } = store.settings;
    const next = this.#sources.filter((s) => s.page < s.last).slice(0, 6);
    let failed: unknown;
    const lists = await Promise.all(next.map(async (s) => {
      try {
        let r = await search({ ...s.query, ratio, min }, s.page + 1, null, true);
        // Started past the end of a short category: take its first page.
        if (!r.items.length && s.page > 0) r = await search({ ...s.query, ratio, min }, 1, null, true);
        s.page++;
        s.last = r.last;
        return r.items.map((w) => ({ w, from: s.id }));
      } catch (e) { failed = e; return []; }
    }));
    if (!here()) return;
    // Sources just used go to the back of the line.
    this.#sources = [...this.#sources.filter((s) => !next.includes(s)), ...next];
    const skip = store.hidden();
    for (let i = 0; i < 24; i++) for (const l of lists) {
      const x = l[i];
      if (x && !this.#seen.has(x.w.id) && !skip.has(x.w.id)) { this.#seen.add(x.w.id); this.#pool.push(x); }
    }
    if (!this.#pool.length && failed) throw failed;
  }

  async #think(items: { w: Wallpaper; tags: string[] }[]): Promise<{ vectors: Map<number, Vec>; taste: Taste }> {
    const about = (list: Wallpaper[]) => list.filter((w) => store.tags[w.id]).slice(0, 60).map((w): [number, string] => [wallpaperKey(w.id), describe(w, store.tags[w.id])]);
    // Learn about a few liked and passed wallpapers whose tags aren't known yet.
    const unknown = [...store.favorites, ...store.disliked].filter((w) => !store.tags[w.id]).slice(0, 4);
    await each(unknown, 4, tagsOf);
    const likes = about([...store.favorites, ...store.downloads.map((d) => d.w)]), dislikes = about(store.disliked);
    const interests = (store.settings.interests ?? []).flatMap((id): [number, string][] => {
      const c = categoryById(id);
      if (!c) return [];
      const text = `${c.kind ?? "general"} wallpaper. ${c.name}${c.q && c.q.toLowerCase() !== c.name.toLowerCase() ? `, ${c.q}` : ""}`;
      return [[textKey(text), text]];
    });
    const all = [...items.map((x): [number, string] => [wallpaperKey(x.w.id), describe(x.w, x.tags)]), ...likes, ...dislikes, ...interests];
    let vectors: Map<number, Vec>;
    try {
      vectors = await native.aiVectors(all);
      this.plain = false;
    } catch (e) {
      console.warn("For You without the AI:", e);
      vectors = new Map(all.map(([k, t]) => [k, words(t)]));
      this.plain = true;
    }
    const pick = (l: [number, string][]) => l.map(([k]) => vectors.get(k)).filter((v): v is Vec => !!v);
    return { vectors, taste: { likes: pick(likes), interests: pick(interests), dislikes: pick(dislikes) } };
  }
}

async function tagsOf(w: Wallpaper): Promise<string[]> {
  const known = store.tags[w.id];
  if (known) return known;
  const d = await details(w.id, true);
  return store.learn(d);
}

/** Runs a few at a time; ones that fail come back undefined. */
async function each<A, B>(items: A[], width: number, f: (a: A) => Promise<B>): Promise<(B | undefined)[]> {
  const out: (B | undefined)[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: width }, async () => { while (i < items.length) { const n = i++; try { out[n] = await f(items[n]); } catch { /* left out */ } } }));
  return out;
}

export const reco = new Reco();
