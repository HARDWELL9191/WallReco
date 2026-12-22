// The maths behind For You: what you like as points in the AI's space, and how close each wallpaper is.

export type Vec = ArrayLike<number>;
export const dot = (a: Vec, b: Vec) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

export interface Taste { likes: Vec[]; interests: Vec[]; dislikes: Vec[] }

/** Closest to one thing you like, helped by being near several; pushed down when it's near what you passed on. */
export function score(v: Vec, t: Taste): number {
  const near = [...t.likes.map((l) => dot(v, l)), ...t.interests.map((i) => dot(v, i) * 0.96)].sort((a, b) => b - a);
  if (!near.length) return 0;
  const top = near.slice(0, 4);
  const liked = 0.7 * top[0] + 0.3 * (top.reduce((a, b) => a + b, 0) / top.length);
  const passed = Math.max(0, ...t.dislikes.map((d) => dot(v, d)));
  return liked - 0.6 * Math.max(0, passed - 0.75);
}

/** The score as a match %: bge puts unrelated tags around 0.55 and near-identical ones above 0.9. */
export const percent = (s: number) => Math.round(Math.max(1, Math.min(99, 50 + ((s - 0.55) / 0.35) * 49)));

/** Best first, but not ten of the same thing in a row. */
export function mix<T extends { score: number; from: string }>(items: T[]): T[] {
  const left = [...items].sort((a, b) => b.score - a.score), out: T[] = [];
  while (left.length) {
    const recent = out.slice(-5).map((x) => x.from);
    let best = 0, bestScore = -Infinity;
    left.forEach((x, i) => { const s = x.score - 0.03 * recent.filter((f) => f === x.from).length; if (s > bestScore) { best = i; bestScore = s; } });
    out.push(...left.splice(best, 1));
  }
  return out;
}

const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.codePointAt(0)!, 16777619); return h >>> 0; };
/** Wallhaven's ids are base-36 numbers; words and categories get negative ids, so they never collide. */
export const wallpaperKey = (id: string) => parseInt(id, 36);
export const textKey = (s: string) => -1 - hash(s);

/** Without the AI: plain word overlap, in the same shape. */
export function words(text: string): Float32Array {
  const v = new Float32Array(512);
  for (const w of new Set(text.toLowerCase().match(/[a-z0-9]{2,}/g))) if (w !== "wallpaper") v[hash(w) % 512] += 1;
  const n = Math.sqrt(dot(v, v)) || 1;
  return v.map((x) => x / n);
}
