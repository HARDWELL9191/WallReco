import assert from "node:assert/strict";
import { test } from "node:test";
import { CATEGORIES, combine } from "../src/core/categories.ts";
import { mix, percent, score, textKey, wallpaperKey, words } from "../src/core/rank.ts";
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
test("closer to what you like ranks higher, passed ones lower", () => {
  const likes = [words("mountains lake forest")], none = { likes, interests: [], dislikes: [] };
  assert.ok(score(words("lake forest snow"), none) > score(words("car road city"), none));
  const v = words("mountains lake forest");
  assert.ok(score(v, { ...none, dislikes: [v] }) < score(v, none));
  assert.ok(percent(0.95) === 99 && percent(0.2) === 1);
});
test("picks don't come ten of a kind in a row", () => {
  const out = mix([...Array(6)].map((_, i) => ({ from: "a", score: 0.9 - i * 0.001 })).concat([{ from: "b", score: 0.86 }]));
  assert.ok(out.findIndex((x) => x.from === "b") < 4);
  assert.equal(out.length, 7);
});
test("keys never collide", () => { assert.ok(wallpaperKey("94x38z") > 0 && Number.isSafeInteger(wallpaperKey("zzzzzz"))); assert.ok(textKey("a") < 0); });
test("categories combine", () => {
  assert.deepEqual(combine(["anime", "oled"]), { q: "black background", kinds: ["anime"], color: "000000" });
  assert.deepEqual(combine(["nature", "cars"], "red"), { q: "red nature car", kinds: ["general"], color: undefined });
  assert.equal(combine(["cars", "oled"]).kinds, undefined);
  assert.deepEqual(combine(["anime", "nature"]).kinds, ["anime"]);
  assert.deepEqual(combine([]), { q: undefined, kinds: undefined, color: undefined });
  assert.equal(Object.fromEntries(params({ ...combine(["anime", "people"]), sort: "hot", ratio: "any", min: "4K" })).categories, "011");
});
