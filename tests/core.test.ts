import { moved, ordered } from "../src/core/tabs.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { CATEGORIES, combine } from "../src/core/categories.ts";
import packed from "../src/core/category-vectors.json" with { type: "json" };
import { merge, read, type Shared } from "../src/core/merge.ts";
import { dot, forOled, match, mix, shaded, type Taste, unpack } from "../src/core/rank.ts";
import { is4K, params, sizeLabel } from "../src/core/wallhaven.ts";

test("every search asks for 4K and up, safe for work", () => {
  const p = Object.fromEntries(params({ q: " cars ", sort: "toplist", ratio: "16x9", min: "4K", kinds: ["general"] }, 2));
  assert.deepEqual(p, { categories: "100", purity: "100", sorting: "toplist", order: "desc", atleast: "3840x2160", q: "cars", topRange: "1M", ratios: "16x9", page: "2" });
  assert.ok(!("ratios" in Object.fromEntries(params({ sort: "hot", ratio: "any", min: "8K" }))));
});
test("sizes", () => {
  assert.equal(sizeLabel({ dimension_x: 7680, dimension_y: 4320 }), "8K");
  assert.equal(sizeLabel({ dimension_x: 5120, dimension_y: 2160 }), "4K");
  assert.equal(is4K({ dimension_x: 3840, dimension_y: 1600 } as never), false);
});
test("categories have their own names", () => {
  assert.equal(new Set(CATEGORIES.map((c) => c.id)).size, CATEGORIES.length);
  assert.ok(CATEGORIES.length > 90);
});
const unit = (...v: number[]) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
const look = (v: number[], black = 0.1, light = 90) => ({ v, black, light, white: 0 });
const taste = (t: Partial<Taste>): Taste => ({ average: [0, 0, 0], favorites: [], passed: [], interests: [], all: [unit(1, 1, 1)], ...t });
test("closer to a favorite is a bigger match, close to a passed one a smaller one", () => {
  const t = taste({ favorites: [unit(1, 0, 0)] });
  const at = [unit(1, 0.1, 0), unit(1, 0.9, 0), unit(1, 2, 0), unit(0, 1, 0)].map((v) => match(look(v), t)!);
  assert.ok(at[0] > at[1] && at[1] > at[2] && at[2] > at[3], String(at));
  assert.equal(at[0], 99);
  assert.equal(match(look(unit(1, 0, 0)), t), 99);
  assert.ok(match(look(unit(1, 0.9, 0)), { ...t, passed: [unit(1, 0.9, 0)] })! < at[1] - 20);
  assert.equal(match(look(unit(1, 0, 0)), taste({})), null);
});
test("a wallpaper in a picked category matches; OLED goes by pixels", () => {
  const t = taste({ interests: [{ id: "anime", v: unit(1, 1, 0.9), kind: "anime" }] });
  assert.ok(match(look(unit(1, 1, 1)), t, "anime")! > match(look(unit(1, 1, 1)), t, "general")!);
  const o = taste({ interests: [{ id: "oled", v: unit(1, 1, 1), shade: "oled" }] });
  assert.ok(match(look(unit(1, 0, 0), 0.8, 20), o)! > 80 && match(look(unit(1, 0, 0), 0.02, 220), o)! < 10);
  assert.ok(!forOled({ white: 0, black: 0.5, light: 120, v: null }) && !forOled({ white: 1, black: 0, light: 250, v: null }) && forOled({ white: 0, black: 0.7, light: 25, v: null }));
});
test("every category has its vector", () => {
  for (const c of CATEGORIES.filter((c) => !c.shade)) { const v = unpack((packed as Record<string, string>)[c.id]); assert.equal(v.length, 512, c.id); assert.ok(Math.abs(dot(v, v) - 1) < 1e-4); }
});
test("two PCs become one: the newest change wins, also taking one off", () => {
  const w = (id: string) => ({ id, path: "p", thumbs: { large: "t" } }) as never;
  const a: Shared = { marks: { a: { s: "f", at: 10, w: w("a") }, b: { s: "", at: 30 } }, interests: { list: ["anime"], at: 5 } };
  const b: Shared = { marks: { a: { s: "n", at: 20, w: w("a") }, b: { s: "f", at: 10, w: w("b") }, c: { s: "f", at: 1, w: w("c") } }, interests: { list: ["cars"], at: 9 } };
  const m = merge(a, b, 100);
  assert.deepEqual([m.marks.a.s, m.marks.b.s, m.marks.c.s, m.interests!.list[0]], ["n", "", "f", "cars"]);
  assert.deepEqual(merge(b, a, 100), { ...m, marks: merge(b, a, 100).marks });
  assert.deepEqual(read(JSON.stringify(m)), m);
  assert.deepEqual(read(""), { marks: {}, interests: null });
  assert.deepEqual(read('{"marks":{"../x":{"s":"f","at":1},"ok":{"s":"f","at":1}}}').marks, {});
});
test("skipping the categories never replaces picked ones", () => {
  const picked: Shared = { marks: {}, interests: { list: ["anime", "cars", "oled"], at: 5 } }, skipped: Shared = { marks: {}, interests: { list: [], at: 90 } };
  assert.deepEqual(merge(picked, skipped, 100).interests, picked.interests);
  assert.deepEqual(merge(skipped, picked, 100).interests, picked.interests);
  assert.equal(merge(skipped, skipped, 100).interests, null);
});
test("picks don't come ten of a kind in a row", () => {
  const out = mix([...Array(6)].map((_, i) => ({ from: "a", score: 90 - i * 0.1 })).concat([{ from: "b", score: 86 }]));
  assert.ok(out.findIndex((x) => x.from === "b") < 4);
  assert.equal(out.length, 7);
});
test("categories combine", () => {
  assert.deepEqual(combine(["anime", "oled"]), { q: "black background", kinds: ["anime"], color: "000000", shade: ["oled"] });
  assert.deepEqual(combine(["nature", "cars"], "red"), { q: "red nature car", kinds: ["general"], color: undefined, shade: undefined });
  assert.equal(combine(["cars", "oled"]).kinds, undefined);
  assert.deepEqual(combine(["anime", "nature"]).kinds, ["anime"]);
  assert.deepEqual(combine([]), { q: undefined, kinds: undefined, color: undefined, shade: undefined });
  assert.equal(Object.fromEntries(params({ ...combine(["anime", "people"]), sort: "hot", ratio: "any", min: "4K" })).categories, "011");
});
test("OLED, Dark and Light", () => {
  const l = (black: number, light: number, white = 0) => ({ black, light, white, v: null });
  const night = l(0.01, 72), pink = l(0, 141, 0.05), black = l(0.8, 20), plain = l(0, 217, 0.58);
  const is = (x: ReturnType<typeof l>) => (["oled", "dark", "light"] as const).filter((s) => shaded(x, [s]));
  const storm = l(0.1, 92, 0.03);
  assert.deepEqual([night, storm, pink, black, plain].map(is), [["dark"], ["dark"], ["light"], ["oled"], []]);
  assert.ok(shaded(night, ["oled", "dark"]) && shaded(black, ["oled", "dark"]) && !shaded(pink, ["oled", "dark"]));
  assert.deepEqual(combine(["anime", "dark"]), { q: undefined, kinds: ["anime"], color: undefined, shade: ["dark"] });
  assert.deepEqual(combine(["anime", "dark", "oled"]), { q: undefined, kinds: ["anime"], color: undefined, shade: ["dark", "oled"] });
});

test("the sidebar's order", () => {
  assert.deepEqual(ordered(null), ["home", "forYou", "browse", "favorites", "notForMe", "downloads"]);
  assert.deepEqual(ordered(["downloads", "home", "gone", "home"]), ["downloads", "home", "forYou", "browse", "favorites", "notForMe"]);
  assert.deepEqual(moved(["a", "b", "c", "d"], 0, 2), ["b", "c", "a", "d"]);
  assert.deepEqual(moved(["a", "b", "c", "d"], 3, 1), ["a", "d", "b", "c"]);
});
