// Development only: a pretend Wallhaven (made-up pictures, the documented answer format) so the app
// can be looked at in a browser. Never part of a build.

import type { Native } from "../core/native";
import { COLORS, type Wallpaper } from "../core/wallhaven";

const SIZES = [[3840, 2160], [3840, 2160], [5120, 2880], [7680, 4320], [3840, 2160], [6000, 3375]];
const NAMES = ["mountains", "lake", "night", "forest", "sunset", "clouds", "city lights", "car", "stars", "minimalism", "snow", "ocean"];

function picture(seed: number, w: number, h: number): string {
  const r = (n: number) => { const x = Math.sin(seed * 127.1 + n * 311.7) * 43758.5453; return x - Math.floor(x); };
  const hue = Math.floor(r(1) * 360), h2 = (hue + 40 + r(2) * 80) % 360;
  const ridge = (base: number, amp: number, k: number) => {
    let d = `M0 90`;
    for (let x = 0; x <= 160; x += 8) d += `L${x} ${(base - amp * Math.abs(Math.sin(x / (14 + k * 5) + r(k) * 9)) - r(k * 31 + x) * 3).toFixed(1)}`;
    return `${d}L160 90Z`;
  };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 160 90" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="hsl(${hue} 60% 16%)"/><stop offset=".7" stop-color="hsl(${h2} 75% 58%)"/></linearGradient></defs><rect width="160" height="90" fill="url(#s)"/><circle cx="${30 + r(3) * 100}" cy="${22 + r(4) * 24}" r="${5 + r(5) * 9}" fill="hsl(${h2} 95% 82%)"/><path d="${ridge(62, 22, 1)}" fill="hsl(${hue} 42% 34%)"/><path d="${ridge(74, 16, 2)}" fill="hsl(${hue} 46% 22%)"/><path d="${ridge(86, 10, 3)}" fill="hsl(${hue} 52% 11%)"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function make(n: number): Wallpaper {
  const [x, y] = SIZES[n % SIZES.length];
  const id = n.toString(36).padStart(6, "x");
  const thumb = picture(n, 300, 200);
  return {
    id, url: `https://wallhaven.cc/w/${id}`, views: 1200 + (n * 977) % 90000, favorites: 20 + (n * 53) % 4000, source: "", purity: "sfw",
    category: ["general", "anime", "general", "people"][n % 4], dimension_x: x, dimension_y: y, resolution: `${x}x${y}`, ratio: "1.78",
    file_size: 2_400_000 + (n * 733_331) % 14_000_000, file_type: n % 2 ? "image/jpeg" : "image/png", created_at: "2026-11-03 10:20:30",
    colors: [0, 5, 9, 14, 24].map((k) => `#${COLORS[(n + k) % COLORS.length]}`), path: picture(n, 1920, 1080), thumbs: { large: thumb, original: thumb, small: thumb },
  };
}
const hash = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 9973, 7);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const files = new Set<string>();

export const calls: string[] = [];
export const mock: Native = {
  async get(path, query) {
    calls.push(`${path}?${query.map((q) => q.join("=")).join("&")}`);
    (window as any).__calls = calls;
    await wait(120);
    if (new URLSearchParams(location.search).has("offline")) throw "Couldn't reach Wallhaven. Check your internet connection.";
    if (path.startsWith("/w/")) {
      const n = parseInt(path.slice(3).replace(/^x+/, "") || "0", 36);
      return { data: { ...make(n), uploader: { username: "mockuser" }, tags: [0, 3, 5, 8].map((k, i) => ({ id: k, name: NAMES[(n + k) % NAMES.length], category: "", purity: i === 9 ? "" : "sfw" })) } };
    }
    const q = Object.fromEntries(query);
    const page = Number(q.page ?? 1), base = hash(JSON.stringify({ ...q, page: 0 }));
    if (q.q === "nothing") return { data: [], meta: { current_page: 1, last_page: 1, per_page: 24, total: 0, seed: null } };
    return { data: Array.from({ length: 24 }, (_, i) => make(base + (page - 1) * 24 + i)), meta: { current_page: page, last_page: 5, per_page: 24, total: 120, seed: q.sorting === "random" ? "abc123" : null } };
  },
  async aiLook(items) {
    await wait(150);
    const no = new URLSearchParams(location.search).has("noai");
    return Object.fromEntries(items.map(([id]) => {
      const n = parseInt(id.replace(/^x+/, "") || "0", 36), v = Float32Array.from({ length: 512 }, (_, i) => 1 + Math.sin(n * 12.9 + i * (1 + (n % 7)))), len = Math.hypot(...v);
      return [id, { black: (n % 10) / 10, white: n % 4 ? 0 : 0.6, light: n % 3 ? 30 : 160, v: no ? null : v.map((x) => x / len) }];
    }));
  },
  async syncWho() { return sessionStorage.getItem("who"); },
  async syncStart() { await wait(300); return { code: "WDJB-MJHT", url: "https://github.com/login/device", device: "d", interval: 1 }; },
  async syncFinish() { sessionStorage.setItem("who", "HARDWELL9191"); return "HARDWELL9191"; },
  async syncPull() { await wait(200); return localStorage.getItem("gist") ?? "{}"; },
  async syncPush(d) { localStorage.setItem("gist", d); },
  async syncOut() { sessionStorage.removeItem("who"); },
  async aiAvailable() { return { npu: null, gpu: "AMD Radeon", error: null }; },
  async aiSetHardware() {}, async aiStart() { await wait(300); return { backend: "gpu", detail: "GPU: AMD Radeon (WebGPU over Vulkan)" }; },
  async download(id) { await wait(500); const p = `/home/tim/Pictures/WallReco/wallhaven-${id}.jpg`; files.add(p); return p; },
  async deleteFile(p) { files.delete(p); },
  async setWallpaper(id) { await wait(100); sessionStorage.setItem("current", id); },
  async switchStatus() {
    const a = JSON.parse(localStorage.getItem("wallreco") ?? "{}").settings?.autoSwitch, ms = { minutes: 6e4, hours: 36e5, days: 864e5, weeks: 6048e5 }[(a?.unit ?? "days") as "days"];
    return { current: sessionStorage.getItem("current"), next_at: a?.on ? Date.now() + a.n * ms : null, error: null };
  },
  async switchNow() { await wait(300); return true; },
  async startupGet() { return sessionStorage.getItem("startup") !== "off"; },
  async startupSet(on) { sessionStorage.setItem("startup", on ? "on" : "off"); }, async closed() {},
  async defaultDir() { return "/home/tim/Pictures/WallReco"; },
  async filesExist(p) { return p.map((x) => files.has(x)); },
  async openFolder() {}, async pickFolder() { return "/home/tim/Walls"; }, async openUrl() {}, async fullscreen() {},
  // `?windows`: the full-screen window as a frame over the page, `?layer` inside it.
  async layerPrepare() {
    if (location.search !== "?windows") return false;
    if (!document.querySelector("#layer")) {
      const f = Object.assign(document.createElement("iframe"), { id: "layer", src: "/?layer" });
      f.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0;z-index:999;visibility:hidden;color-scheme:dark";
      const up = new Promise<void>((r) => addEventListener("message", (e) => { if (e.data === "ready") r(); }));
      document.body.append(f);
      await up;
    }
    return true;
  },
  async layerOpen() {
    if (!(await mock.layerPrepare!())) return null;
    const f = document.querySelector<HTMLIFrameElement>("#layer")!;
    f.style.visibility = "visible"; f.focus();
    return [0, 0, innerWidth * devicePixelRatio, innerHeight * devicePixelRatio];
  },
  async layerClose() { (parent.document.querySelector("#layer") as HTMLElement).style.visibility = "hidden"; },
  async layerReady() { parent.postMessage("ready"); },
  async tell(to, m) { (to === "main" ? parent : document.querySelector<HTMLIFrameElement>("#layer")!.contentWindow!).postMessage({ to, m }); },
  async hear(me, f) { const on = (e: MessageEvent) => { if (e.data.to === me) f(e.data.m); }; addEventListener("message", on); return () => removeEventListener("message", on); },
  async updateCheck() { await wait(400); return new URLSearchParams(location.search).has("update") ? { version: "1.0.99" } : null; },
  async updateInstall() { for (let i = 0; i < 10; i++) { await wait(150); (await import("../core/updater")).updater.moved(i, 10); } throw "The mock can't update"; },
  async stateLoad() { return localStorage.getItem("wallreco"); },
  async stateSave(d) { localStorage.setItem("wallreco", d); },
};
