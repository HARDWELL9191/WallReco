// The app's state: where you are, settings, favorites and downloads (saved in one file), toasts.

import { useSyncExternalStore } from "react";
import { native } from "./native";
import type { MinRes, Range, Ratio, Sort, Wallpaper } from "./wallhaven";

export type Tab = "home" | "explore" | "favorites" | "downloads" | "settings" | `cat:${string}`;
export type Route = { kind: "wallpaper"; w: Wallpaper } | { kind: "browse"; title: string; q?: string; sort?: Sort; range?: Range } | { kind: "category"; id: string };
export interface Settings { theme: "system" | "dark" | "light"; ratio: Ratio; min: MinRes; dir: string | null; cardSize: number }
export interface Download { w: Wallpaper; path: string; at: number }
interface Toast { id: number; text: string; tone: "info" | "success" | "error"; action?: { label: string; run: () => void } }
export interface MenuAt { x: number; y: number; w: Wallpaper }

const DEFAULTS: Settings = { theme: "dark", ratio: "16x9", min: "4K", dir: null, cardSize: 320 };

/** What's saved about a wallpaper: enough to draw its card without asking Wallhaven again. */
const slim = ({ tags: _t, uploader: _u, ...w }: Wallpaper): Wallpaper => w;

class Store {
  tab: Tab = "home";
  stacks: Record<string, Route[]> = {};
  settings: Settings = { ...DEFAULTS };
  favorites: Wallpaper[] = [];
  downloads: Download[] = [];
  /** The wallpaper on the desktop now (set from the app). */
  current: string | null = null;
  /** Downloads under way: how far, 0 to 1 (null: size unknown yet). */
  busy = new Map<string, number | null>();
  toasts: Toast[] = [];
  menu: MenuAt | null = null;
  viewer: Wallpaper | null = null;
  refresh = 0;
  version = 0;
  #subs = new Set<() => void>();
  #saving = 0;
  #loaded = false;

  subscribe = (f: () => void) => { this.#subs.add(f); return () => void this.#subs.delete(f); };
  notify() { this.version++; for (const f of this.#subs) f(); }

  async load() {
    try {
      const s = JSON.parse((await native.stateLoad()) ?? "{}");
      this.settings = { ...DEFAULTS, ...s.settings };
      this.favorites = s.favorites ?? [];
      this.downloads = s.downloads ?? [];
      this.current = s.current ?? null;
      this.#loaded = true;
    } catch (e) {
      // Never overwrite a file that couldn't be read.
      this.toast(`Your saved settings and favorites couldn't be read, so changes won't be saved this time. (${message(e)})`, "error");
    }
    // Files deleted outside the app drop off the list.
    const there = await native.filesExist(this.downloads.map((d) => d.path)).catch(() => null);
    if (there) this.downloads = this.downloads.filter((_, i) => there[i]);
    this.notify();
  }
  save() {
    this.notify();
    if (!this.#loaded) return;
    clearTimeout(this.#saving);
    this.#saving = window.setTimeout(() => {
      const { settings, favorites, downloads, current } = this;
      native.stateSave(JSON.stringify({ settings, favorites, downloads, current })).catch((e) => this.toast(`Couldn't save: ${message(e)}`, "error"));
    }, 150);
  }

  // Getting around
  stack = (tab: Tab = this.tab) => this.stacks[tab] ?? [];
  select(tab: Tab) { if (tab === this.tab) this.stacks[tab] = []; this.tab = tab; this.notify(); }
  push(r: Route) { this.stacks[this.tab] = [...this.stack(), r]; this.menu = null; this.notify(); }
  pop() { this.stacks[this.tab] = this.stack().slice(0, -1); this.notify(); }
  open(w: Wallpaper) { this.push({ kind: "wallpaper", w }); }
  set<K extends keyof Settings>(k: K, v: Settings[K]) { this.settings = { ...this.settings, [k]: v }; this.save(); }

  // Favorites, downloads, the desktop
  isFavorite = (id: string) => this.favorites.some((f) => f.id === id);
  toggleFavorite(w: Wallpaper) {
    this.favorites = this.isFavorite(w.id) ? this.favorites.filter((f) => f.id !== w.id) : [slim(w), ...this.favorites];
    this.save();
  }
  downloaded = (id: string) => this.downloads.find((d) => d.w.id === id);

  async #fetch(w: Wallpaper): Promise<string> {
    const have = this.downloaded(w.id);
    if (have && (await native.filesExist([have.path]))[0]) return have.path;
    this.busy.set(w.id, null);
    this.notify();
    try {
      const path = await native.download(w.id, w.path, this.settings.dir);
      this.downloads = [{ w: slim(w), path, at: Date.now() }, ...this.downloads.filter((d) => d.w.id !== w.id)];
      this.save();
      return path;
    } finally {
      this.busy.delete(w.id);
      this.notify();
    }
  }
  async download(w: Wallpaper) {
    if (this.busy.has(w.id)) return;
    try {
      await this.#fetch(w);
      this.toast("Saved", "success", { label: "Show folder", run: () => void this.openFolder() });
    } catch (e) { this.toast(message(e), "error"); }
  }
  async apply(w: Wallpaper) {
    if (this.busy.has(w.id)) return;
    try {
      await native.setWallpaper(await this.#fetch(w));
      this.current = w.id;
      this.save();
      this.toast("Wallpaper set", "success");
    } catch (e) { this.toast(message(e), "error"); }
  }
  progress(id: string, got: number, total: number) {
    if (this.busy.has(id)) { this.busy.set(id, total ? got / total : null); this.notify(); }
  }
  forget(id: string) { this.downloads = this.downloads.filter((d) => d.w.id !== id); this.save(); }
  async openFolder() { try { await native.openFolder(this.settings.dir); } catch (e) { this.toast(message(e), "error"); } }

  toast(text: string, tone: Toast["tone"] = "info", action?: Toast["action"]) {
    const id = Date.now() + Math.random();
    this.toasts = [...this.toasts.slice(-2), { id, text, tone, action }];
    this.notify();
    setTimeout(() => this.dismiss(id), tone === "error" ? 8000 : 4000);
  }
  dismiss(id: number) { this.toasts = this.toasts.filter((t) => t.id !== id); this.notify(); }
}

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const store = new Store();
export function useStore() { useSyncExternalStore(store.subscribe, () => store.version); return store; }
