// The match % on every wallpaper, and For You. The on-device AI looks at each preview picture (once;
// what it saw is kept) and compares it with your favorites and the categories you picked.
// Nothing about you leaves the PC.

import { CATEGORIES, categoryById, combine } from "./categories";
import packed from "./category-vectors.json" with { type: "json" };
import { native } from "./native";
import { center, type Look, match, mix, type Shade, shaded, type Taste, unpack, type Vec } from "./rank";
import { message, store } from "./store";
import { type Query, search, setShadeOnly, type Wallpaper } from "./wallhaven";

export interface Pick { w: Wallpaper; from: string }
interface Source { id: string; query: Omit<Query, "ratio" | "min">; page: number; last: number }

const SHOW = 24;
const words = new Map(Object.entries(packed as Record<string, string>).map(([id, t]) => [id, unpack(t)]));
/** The average of many real wallpapers (saved at unit length; this is how long it was). */
const average = words.get("_average")!.map((x) => x * 0.7155);
const allWords = CATEGORIES.flatMap((c) => words.get(c.id) ?? []) as unknown as Vec[];

class Reco {
  picks: Pick[] = [];
  busy = false;
  done = false;
  error: string | null = null;
  /** The AI can't run here: no matches, and For You in Wallhaven's own order. */
  blind = false;
  #key = "";
  #run = 0;
  #sources: Source[] = [];
  #pool: { w: Wallpaper; from: string }[] = [];
  #seen = new Set<string>();

  get ready() { return !!store.settings.interests?.length || store.favorites.length > 0; }

  // MARK: Looking

  #looks = new Map<string, Look>();
  /** Which categories' searches a wallpaper came up in. */
  #found = new Map<string, Set<string>>();

  async look(list: Wallpaper[]): Promise<void> {
    const todo = [...new Map(list.filter((w) => !this.#looks.has(w.id)).map((w) => [w.id, w])).values()];
    for (let i = 0; i < todo.length; i += SHOW) {
      const got = await native.aiLook(todo.slice(i, i + SHOW).map((w) => [w.id, w.thumbs.large]));
      const seen = Object.entries(got);
      for (const [id, l] of seen) this.#looks.set(id, l);
      if (seen.length) this.blind = seen.every(([, l]) => !l.v);
    }
  }
  /** Only the ones really that dark. One that can't be checked stays out. */
  async shadeOnly(list: Wallpaper[], s: Shade[]): Promise<Wallpaper[]> {
    await this.look(list);
    return list.filter((w) => { const l = this.#looks.get(w.id); return !!l && shaded(l, s); });
  }
  belong(list: Wallpaper[], categories: string[]) {
    for (const w of list) { const s = this.#found.get(w.id) ?? new Set(); for (const c of categories) s.add(c); this.#found.set(w.id, s); }
  }

  // MARK: The match %

  matches = new Map<string, number>();
  /** On screen now, and in how many places (the same one can be in two shelves). */
  #wanted = new Map<string, { w: Wallpaper; places: number }>();
  #timer = 0;
  #matching = false;
  #tasteKey = "";
  #taste: Taste | null = null;
  #failed = new Map<string, number>();

  /** A wallpaper came on screen / left it. */
  want(w: Wallpaper) {
    const places = (this.#wanted.get(w.id)?.places ?? 0) + 1;
    this.#wanted.delete(w.id); // (to the end: newest first)
    this.#wanted.set(w.id, { w, places });
    this.#soon();
  }
  leave(id: string) { const x = this.#wanted.get(id); if (x && --x.places <= 0) this.#wanted.delete(id); }
  #soon() { if (!this.#timer) this.#timer = window.setTimeout(() => { this.#timer = 0; void this.#match(); }, 80); }

  /** What you like, as the AI sees it. Built again when a favorite or category changes. */
  async #likes(): Promise<Taste> {
    const liked = [...new Map([...store.favorites, ...store.downloads.map((d) => d.w)].map((w) => [w.id, w])).values()].slice(0, 300), passed = store.disliked.slice(0, 200);
    const key = JSON.stringify([store.settings.interests, liked.map((w) => w.id), passed.map((w) => w.id)]);
    if (this.#taste && key === this.#tasteKey) return this.#taste;
    await this.look([...liked, ...passed]).catch(() => {});
    const seen = (l: Wallpaper[]) => l.map((w) => this.#looks.get(w.id)?.v).filter((v): v is Vec => !!v).map((v) => center(v, average));
    this.matches.clear();
    this.#tasteKey = key;
    return this.#taste = {
      average, favorites: seen(liked), passed: seen(passed), all: allWords,
      interests: (store.settings.interests ?? []).flatMap((id) => { const c = categoryById(id), v = words.get(id) ?? (c?.shade && allWords[0]); return c && v ? [{ id, v, kind: c.q ? undefined : c.kind, shade: c.shade }] : []; }),
    };
  }
  #percent(w: Wallpaper, t: Taste): number | null {
    const l = this.#looks.get(w.id);
    return l ? match(l, t, w.category, this.#found.get(w.id)) : null;
  }

  async #match() {
    if (this.#matching || !this.ready) return;
    this.#matching = true;
    try {
      const taste = await this.#likes(), now = Date.now();
      const open = [...this.#wanted.values()].reverse().map((x) => x.w).filter((w) => !this.matches.has(w.id) && now - (this.#failed.get(w.id) ?? 0) > 60_000).slice(0, SHOW);
      if (!open.length) return;
      await this.look(open).catch((e) => console.warn("look:", e));
      for (const w of open) { const p = this.#percent(w, taste); if (p === null) this.#failed.set(w.id, now); else this.matches.set(w.id, p); }
      store.notify();
      this.#soon(); // the rest of the screen
    } finally { this.#matching = false; }
  }

  // MARK: For You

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
    this.done = this.busy = false;
    this.error = null;
    // A different start each day and each time you refresh.
    const shuffled = [...(store.settings.interests ?? [])].sort(() => Math.random() - 0.5);
    this.#sources = [
      ...store.favorites.slice(0, 20).sort(() => Math.random() - 0.5).slice(0, 3).map((f): Source => ({ id: `like:${f.id}`, query: { q: `like:${f.id}`, sort: "relevance" }, page: 0, last: 9 })),
      ...shuffled.map((id, i): Source => ({ id, query: { ...combine([id]), sort: i % 2 ? "toplist" : "favorites", range: "1y" }, page: Math.floor(Math.random() * 2), last: 9 })),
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
      if (this.#pool.length < SHOW * 2) await this.#fill(here);
      if (!here()) return;
      if (!this.#pool.length) { this.done = true; return; }
      const taste = await this.#likes();
      await this.look(this.#pool.map((x) => x.w)).catch((e) => console.warn("look:", e));
      if (!here()) return;
      // Everything found so far, best first; what isn't shown yet competes again next time.
      const ranked = mix(this.#pool.map((x) => ({ ...x, score: this.#percent(x.w, taste) ?? 0 })));
      const have = store.hidden(), show = ranked.slice(0, SHOW);
      this.#pool = ranked.slice(SHOW).map(({ w, from }) => ({ w, from }));
      for (const x of show) if (x.score) this.matches.set(x.w.id, x.score);
      this.picks = [...this.picks, ...show.filter((x) => !have.has(x.w.id)).map(({ w, from }) => ({ w, from }))];
    } catch (e) {
      if (here()) this.error = message(e);
    } finally {
      if (here()) { this.busy = false; store.notify(); this.#soon(); }
    }
  }

  /** The next page of six sources. */
  async #fill(here: () => boolean) {
    const { ratio, min } = store.settings;
    const next = this.#sources.filter((s) => s.page < s.last).slice(0, 6);
    let failed: unknown;
    const lists = await Promise.all(next.map(async (s) => {
      try {
        let r = await search({ ...s.query, ratio, min }, s.page + 1, null, true);
        // Started past the end of a short category: take its first page.
        if (r.last < s.page + 1) r = await search({ ...s.query, ratio, min }, 1, null, true);
        s.page = Math.max(s.page + 1, r.page);
        s.last = r.last;
        if (!s.id.startsWith("like:")) this.belong(r.items, [s.id]);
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
}

export const reco = new Reco();
setShadeOnly((list, s) => reco.shadeOnly(list, s));
