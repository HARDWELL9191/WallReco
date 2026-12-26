// The app's state: where you are, settings, favorites and downloads (saved in one file), toasts.

import { useSyncExternalStore } from "react";
import { type AiHardware, native, type SwitchStatus } from "./native";
import type { SideTab } from "./tabs";
import { type Mark, merge, type Shared } from "./merge";
import type { MinRes, Range, Ratio, Sort, Wallpaper } from "./wallhaven";

export type Tab = "home" | "forYou" | "browse" | "favorites" | "downloads" | "notForMe" | "settings";
export type Route = { kind: "wallpaper"; w: Wallpaper } | { kind: "browse"; title: string; q?: string; sort?: Sort; range?: Range };
export interface Settings { ratio: Ratio; min: MinRes; dir: string | null; cardSize: number; interests: string[] | null; aiHardware: AiHardware; autoSwitch: AutoSwitch; closeToTray: boolean; tabs: SideTab[] | null }
export type Unit = "minutes" | "hours" | "days" | "weeks";
export interface AutoSwitch { on: boolean; n: number; unit: Unit }
export interface Download { w: Wallpaper; path: string; at: number }
interface Toast { id: number; text: string; tone: "info" | "success" | "error"; action?: { label: string; run: () => void } }
export interface MenuAt { x: number; y: number; w: Wallpaper }

const DEFAULTS: Settings = { ratio: "16x9", min: "4K", dir: null, cardSize: 320, interests: null, aiHardware: "auto", autoSwitch: { on: false, n: 1, unit: "days" }, closeToTray: true, tabs: null };

/** What's saved about a wallpaper: enough to draw its card without asking Wallhaven again. */
const slim = ({ tags: _t, uploader: _u, ...w }: Wallpaper): Wallpaper => w;

export class Store {
  tab: Tab = "home";
  stacks: Record<string, Route[]> = {};
  settings: Settings = { ...DEFAULTS };
  favorites: Wallpaper[] = [];
  downloads: Download[] = [];
  /** Passed on with "Not for me": never shown in For You or on Home again. */
  disliked: Wallpaper[] = [];
  /** Every favorite and Not for me with when it changed (also ones taken off), for syncing between PCs. */
  marks: Record<string, Mark> = {};
  interestsAt = 0;
  onChange = () => {};
  /** The categories open in Browse (none: everything; several: all at once) and what's typed there. */
  categories: string[] = [];
  text = "";
  choosing = false;
  /** The wallpaper on the desktop now (set from the app). */
  current: string | null = null;
  /** Changing by itself: when next, and what went wrong. */
  switching: SwitchStatus | null = null;
  /** Downloads under way: how far, 0 to 1 (null: size unknown yet). */
  busy = new Map<string, number | null>();
  toasts: Toast[] = [];
  menu: MenuAt | null = null;
  viewer: Wallpaper | null = null;
  /** Full screen gets a window of its own over the app (Windows). */
  layered = false;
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
      this.downloads = s.downloads ?? [];
      // Saved before syncing existed: lists without times.
      const now = Date.now(), old: Record<string, Mark> = {};
      (s.disliked ?? []).forEach((w: Wallpaper, i: number) => { old[w.id] = { s: "n", at: now - i, w: slim(w) }; });
      (s.favorites ?? []).forEach((w: Wallpaper, i: number) => { old[w.id] = { s: "f", at: now - i, w: slim(w) }; });
      this.marks = s.marks ?? old;
      this.interestsAt = s.interestsAt ?? (s.settings?.interests?.length ? 1 : 0);
      this.#lists();
      this.current = s.current ?? null;
      this.#loaded = true;
    } catch (e) {
      // Never overwrite a file that couldn't be read.
      this.toast(`Your saved settings and favorites couldn't be read, so changes won't be saved this time. (${message(e)})`, "error");
    }
    await native.switchStatus().then((s) => this.switched(s)).catch(() => {});
    // Files deleted outside the app drop off the list.
    const there = await native.filesExist(this.downloads.map((d) => d.path)).catch(() => null);
    if (there) this.downloads = this.downloads.filter((_, i) => there[i]);
    this.notify();
  }
  save() {
    this.notify();
    if (!this.#loaded) return;
    clearTimeout(this.#saving);
    this.#saving = window.setTimeout(() => void this.flush(), 150);
  }
  /** Saves right now. */
  async flush() {
    clearTimeout(this.#saving);
    if (!this.#loaded) return;
    const { settings, marks, interestsAt, downloads, current } = this;
    try { await native.stateSave(JSON.stringify({ settings, marks, interestsAt, downloads, current })); }
    catch (e) { this.toast(`Couldn't save: ${message(e)}`, "error"); }
  }
  /** The desktop's wallpaper changed, or when it will. */
  switched(s: SwitchStatus) { this.switching = s; if (s.current) this.current = s.current; this.notify(); }

  // Getting around
  stack = (tab: Tab = this.tab) => this.stacks[tab] ?? [];
  select(tab: Tab) { if (tab === this.tab) this.stacks[tab] = []; this.tab = tab; this.notify(); }
  push(r: Route) { this.stacks[this.tab] = [...this.stack(), r]; this.menu = null; this.notify(); }
  pop() { this.stacks[this.tab] = this.stack().slice(0, -1); this.notify(); }
  browse(...categories: string[]) { this.categories = categories; this.text = ""; this.stacks.browse = []; this.tab = "browse"; this.notify(); }
  toggleCategory(id: string) { this.categories = this.categories.includes(id) ? this.categories.filter((c) => c !== id) : [...this.categories, id]; this.notify(); }
  open(w: Wallpaper) { this.push({ kind: "wallpaper", w }); }
  set<K extends keyof Settings>(k: K, v: Settings[K]) {
    this.settings = { ...this.settings, [k]: v };
    if (k === "interests") { this.interestsAt = Date.now(); this.onChange(); }
    this.save();
  }

  // Favorites, downloads, the desktop
  isFavorite = (id: string) => this.favorites.some((f) => f.id === id);
  /** The lists, newest first, from the marks. */
  #lists() {
    const list = (s: Mark["s"]) => Object.values(this.marks).filter((m) => m.s === s && m.w).sort((a, b) => b.at - a.at).map((m) => m.w!);
    this.favorites = list("f");
    this.disliked = list("n");
  }
  #mark(w: Wallpaper, s: Mark["s"]) {
    this.marks = { ...this.marks, [w.id]: { s, at: Date.now(), ...(s ? { w: slim(w) } : {}) } };
    this.#lists();
    this.save();
    this.onChange();
  }
  toggleFavorite(w: Wallpaper) { this.#mark(w, this.isFavorite(w.id) ? "" : "f"); }
  notForMe(w: Wallpaper) {
    const before = this.marks[w.id]?.s ?? "";
    this.#mark(w, "n");
    this.toast("Won't show this one again", "info", { label: "Undo", run: () => this.#mark(w, before === "n" ? "" : before) });
  }
  /** Off the Not for me list: it can show up again. */
  allow(w: Wallpaper) { this.#mark(w, ""); this.toast("It can show up again", "success", { label: "Undo", run: () => this.#mark(w, "n") }); }
  forgive() { for (const w of this.disliked) this.#mark(w, ""); }

  // Syncing
  shared = (): Shared => ({ marks: this.marks, interests: this.settings.interests ? { list: this.settings.interests, at: this.interestsAt } : null });
  /** Takes in what other PCs changed (and keeps what changed here in the meantime). */
  take(from: Shared) {
    const all = merge(from, this.shared());
    this.marks = all.marks;
    if (all.interests && (all.interests.at > this.interestsAt || !this.settings.interests?.length)) { this.settings = { ...this.settings, interests: all.interests.list }; this.interestsAt = all.interests.at; }
    this.#lists();
    this.save();
  }
  /** Signing in: categories the account has already win over the ones picked on this PC before. */
  joining() { this.interestsAt = Math.min(this.interestsAt, 1); this.save(); }
  /** Nothing For You should pick: what you have, and what you passed on. */
  hidden = () => new Set([...this.favorites, ...this.disliked, ...this.downloads.map((d) => d.w)].map((w) => w.id));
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
      await native.setWallpaper(w.id, await this.#fetch(w));
      this.current = w.id;
      this.save();
      this.toast("Wallpaper set", "success");
    } catch (e) { this.toast(message(e), "error"); }
  }
  progress(id: string, got: number, total: number) {
    if (this.busy.has(id)) { this.busy.set(id, total ? got / total : null); this.notify(); }
  }
  /** Moves the file to the trash and takes it off Downloads. */
  async remove(id: string, sure = false) {
    const d = this.downloaded(id);
    if (!d) return;
    if (this.current === id && !sure) {
      this.toast("This one's on your desktop right now", "info", { label: "Delete anyway", run: () => void this.remove(id, true) }, 8000);
      return;
    }
    try {
      await native.deleteFile(d.path);
      this.downloads = this.downloads.filter((x) => x.w.id !== id);
      if (this.current === id) this.current = null;
      this.save();
      this.toast("Moved to the trash", "success");
    } catch (e) { this.toast(message(e), "error"); }
  }
  async openPage(url: string) { try { await native.openUrl(url); } catch (e) { this.toast(message(e), "error"); } }
  async openFolder() { try { await native.openFolder(this.settings.dir); } catch (e) { this.toast(message(e), "error"); } }

  toast(text: string, tone: Toast["tone"] = "info", action?: Toast["action"], ms = tone === "error" ? 8000 : 4000) {
    const id = Date.now() + Math.random();
    this.toasts = [...this.toasts.slice(-2), { id, text, tone, action }];
    this.notify();
    setTimeout(() => this.dismiss(id), ms);
  }
  dismiss(id: number) { this.toasts = this.toasts.filter((t) => t.id !== id); this.notify(); }
}

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const store = new Store();
export function useStore() { useSyncExternalStore(store.subscribe, () => store.version); return store; }
