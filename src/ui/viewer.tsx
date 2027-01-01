// The wallpaper as it would look on the desktop: the whole screen, nothing on top but a small bar.
// That's a window of its own over the app (LayerViewer here, its page in layer.tsx): the app's window
// never changes its size, so there's nothing to flicker. On the Linux desktops that can't do that
// (GNOME, X11) the app's window goes full screen itself (Viewer).

import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { native } from "../core/native";
import { store, useStore } from "../core/store";
import type { Wallpaper } from "../core/wallhaven";
import { Progress } from "./components";
import { Icon } from "./icons";

export const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** This many frames drawn (a page that isn't shown draws none: then a moment has to do). */
export const frames = (n: number) => Promise.race([new Promise<void>((done) => { const next = () => (n-- > 0 ? requestAnimationFrame(next) : done()); next(); }), wait(120 + n * 60)]);
/** Sets off softly and settles slowly, like windows on an iPad. */
export const EASE = "cubic-bezier(0.32, 0.72, 0, 1)";

/** What the bar shows. */
export interface Bar { favorite: boolean; busy: number | null | undefined; toasts: { id: number; text: string; tone: string; action?: string }[] }
/** From the app to the window over it. Places are in the monitor's own pixels. */
export type ToLayer =
  | { t: "load"; w: Wallpaper }
  | { t: "open"; w: Wallpaper; had: boolean; bar: Bar; screen: [number, number]; from: Spot | null; home: Spot | null }
  | { t: "bar"; bar: Bar }
  | { t: "close" };
export type ToMain = { t: "covered" } | { t: "closed" } | { t: "apply" } | { t: "favorite" } | { t: "toast"; id: number; act: boolean };
/** The picture's place: x, y, width, height, its corners, and how far the picture is zoomed inside. */
export interface Spot { x: number; y: number; w: number; h: number; radius: number; zoom: number }

const stage = (id: string) => [...document.querySelectorAll<HTMLElement>(`.stage[data-id="${id}"]`)].find((e) => e.offsetWidth > 0);
/** Shown sharp on the page already: then the full-screen one can be as well, from the first moment. */
const sharp = (id: string) => !!stage(id)?.querySelector(".stage-full.loaded");

/** The pointer's near the picture: its window is made (once) and fetches it too, so a click finds it ready. */
export function prepare(w: Wallpaper) {
  if (store.layered) void native.layerPrepare().then((ok) => { if (ok) return native.tell("layer", { t: "load", w } satisfies ToLayer); store.layered = false; }).catch(() => {});
}

/** The pointer and the buttons go away when the mouse rests. */
export function useIdle() {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let t = 0;
    const moved = () => { clearTimeout(t); setIdle(false); t = window.setTimeout(() => setIdle(true), 2200); };
    moved();
    window.addEventListener("pointermove", moved);
    window.addEventListener("keydown", moved);
    return () => { clearTimeout(t); window.removeEventListener("pointermove", moved); window.removeEventListener("keydown", moved); };
  }, []);
  return idle;
}

export function ViewerBar({ bar, favorite, busy, onApply, onFavorite, onClose }: { bar: RefObject<HTMLDivElement | null>; favorite: boolean; busy: number | null | undefined; onApply: () => void; onFavorite: () => void; onClose: () => void }) {
  return (
    <div className="viewer-bar lg" ref={bar} onClick={(e) => e.stopPropagation()}>
      <button className="glass-button prominent" disabled={busy !== undefined} onClick={onApply}>{busy !== undefined ? <Progress value={busy} size={16} /> : <Icon name="desktop" size={17} />} Set as wallpaper</button>
      <button className="glass-button icon-only" onClick={onFavorite} aria-label="Favorite" title="Favorite"><Icon name={favorite ? "heartFill" : "heart"} size={18} /></button>
      <button className="glass-button icon-only" onClick={onClose} aria-label="Close" title="Close (Esc)"><Icon name="x" size={17} /></button>
    </div>
  );
}

/** Clicked, not reached with the keyboard: coming back shouldn't show an outline around the picture. */
function unfocus() {
  const at = document.activeElement as HTMLElement | null;
  if (at && !at.matches(":focus-visible")) at.blur();
}

/** The app's side of the window over it: tells it what to show and where the picture is, and does what its buttons ask. */
export function LayerViewer() {
  const s = useStore();
  const [w] = useState(s.viewer!);
  const opened = useRef(false), ended = useRef(false);
  // (`busy` sends null for "no idea how far", and nothing at all when there's nothing going on.)
  const bar: Bar = { favorite: s.isFavorite(w.id), busy: s.busy.get(w.id), toasts: s.toasts.map((t) => ({ id: t.id, text: t.text, tone: t.tone, action: t.action?.label })) };
  const now = JSON.stringify(bar);

  useEffect(() => {
    let gone = false, stop = () => {};
    unfocus();
    const el = stage(w.id), d = devicePixelRatio;
    const spots = { from: null as DOMRect | null, home: null as DOMRect | null, pressed: 1, zoomed: 1 };
    if (el) {
      const r = el.getBoundingClientRect(), own = getComputedStyle(el), width = parseFloat(own.width), height = parseFloat(own.height);
      const full = el.querySelector(".stage-full");
      spots.from = r;
      spots.home = new DOMRect(r.left + (r.width - width) / 2, r.top + (r.height - height) / 2, width, height);
      spots.pressed = r.width / width;
      spots.zoomed = full ? new DOMMatrix(getComputedStyle(full).transform).a : 1;
      el.style.setProperty("--pressed", String(spots.pressed));
      el.style.setProperty("--zoomed", String(spots.zoomed));
      el.classList.add("frozen");
    }
    const done = () => {
      if (gone) return;
      ended.current = true;
      if (store.viewer?.id === w.id) store.viewer = null;
      store.notify();
    };
    void (async () => {
      const heard = await native.hear("main", (m: ToMain) => {
        if (m.t === "covered") { el?.classList.replace("frozen", "held"); }
        else if (m.t === "closed") done();
        else if (m.t === "apply") void store.apply(w);
        else if (m.t === "favorite") store.toggleFavorite(w);
        else if (m.t === "toast") { if (m.act) store.toasts.find((t) => t.id === m.id)?.action?.run(); store.dismiss(m.id); }
      });
      if (gone) return heard();
      stop = heard;
      const [place] = await Promise.all([native.layerOpen(), wait(el ? 60 : 0)]);
      if (gone) return void native.layerClose();
      if (!place) throw new Error("no window");
      opened.current = true;
      const at = (r: DOMRect | null, scale: number, zoom: number): Spot | null => r && place[0] !== null && place[1] !== null ? { x: place[0] + r.left * d, y: place[1] + r.top * d, w: r.width * d, h: r.height * d, radius: 24 * scale * d, zoom } : null;
      await native.tell("layer", { t: "open", w, had: sharp(w.id), bar: JSON.parse(now), screen: [place[2], place[3]], from: at(spots.from, spots.pressed, spots.zoomed), home: at(spots.home, 1, 1) } satisfies ToLayer);
    })().catch(() => {
      // It can't have its own window: then the app's goes full screen.
      if (gone) return;
      void native.layerClose().catch(() => {});
      store.layered = false;
      store.notify();
    });
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); void native.tell("layer", { t: "close" } satisfies ToLayer); } };
    window.addEventListener("keydown", esc, true);
    return () => {
      gone = true;
      stop();
      window.removeEventListener("keydown", esc, true);
      // Left some other way: the picture goes at once.
      if (opened.current && !ended.current) void native.tell("layer", { t: "close" } satisfies ToLayer);
      el?.classList.remove("frozen", "held");
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (opened.current) void native.tell("layer", { t: "bar", bar: JSON.parse(now) } satisfies ToLayer).catch(() => {}); }, [now]);
  return null;
}

/** In the app's own window (Linux), or when it can't have another one. */
export function Viewer() {
  const s = useStore();
  const w = s.viewer!;
  const [had] = useState(() => sharp(w.id));
  const [loaded, setLoaded] = useState(false);
  const [settled, setSettled] = useState(false);
  const full = useRef<HTMLImageElement>(null);
  const back = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null), bar = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const idle = useIdle();
  const before = useRef<{ rect: DOMRect | null; width: number; height: number; scrolled: [Element, number][]; opening: Promise<void> }>(null!);

  /** Waits until the page is the size it was again, or isn't any more (or that takes too long). */
  const resized = async (back: boolean) => {
    const { width, height } = before.current, same = () => Math.abs(innerWidth - width) <= 1 && Math.abs(innerHeight - height) <= 1;
    for (const until = performance.now() + (back ? 900 : 400); same() !== back && performance.now() < until;) await frames(1);
  };
  const move = (open: boolean, duration: number) => {
    const r = before.current.rect!, k = r.width / frame.current!.offsetWidth;
    const o = { duration, easing: EASE, fill: "both" as const };
    const go = (from: Keyframe, to: Keyframe) => frame.current!.animate(open ? [from, to] : [to, from], o);
    go({ borderRadius: `${24 / k}px` }, { borderRadius: "0px" });
    return go({ transform: `translate(${r.left + r.width / 2 - innerWidth / 2}px, ${r.top + r.height / 2 - innerHeight / 2}px) scale(${k})` }, { transform: "none" }).finished.catch(() => {});
  };
  const fade = (el: HTMLElement | null, open: boolean, duration: number) => el?.animate([{ opacity: open ? 0 : 1 }, { opacity: open ? 1 : 0 }], { duration, fill: "both" }).finished
    // Faded in, it's the page's own styles' again (the buttons hide when the mouse rests).
    .then((a) => { if (open) a.cancel(); }).catch(() => {});

  const open = async () => {
    await native.fullscreen(true).catch(() => {});
    await Promise.all([resized(false), Promise.race([full.current?.decode().catch(() => {}), wait(400)])]);
    const el = frame.current;
    if (!el) return;
    el.style.visibility = back.current!.style.visibility = bar.current!.style.visibility = "visible";
    if (still()) return;
    void fade(back.current, true, 300);
    void fade(bar.current, true, 300);
    if (before.current.rect) await move(true, 520); else await fade(el, true, 240);
  };
  const close = async () => {
    if (closing.current) return;
    closing.current = true;
    const { rect, scrolled, opening } = before.current;
    await opening;
    void fade(bar.current, false, 120);
    if (!still() && frame.current) await (rect ? move(false, 440) : fade(frame.current, false, 220));
    await native.fullscreen(false).catch(() => {});
    await resized(true);
    store.viewer = null;
    store.notify();
    await frames(1);
    scrolled.forEach(([el, top]) => { el.scrollTop = top; });
  };
  useLayoutEffect(() => {
    const el = stage(w.id), scrolled: [Element, number][] = [];
    for (let p = el?.parentElement; p; p = p.parentElement) if (p.scrollTop) scrolled.push([p, p.scrollTop]);
    const r = el?.getBoundingClientRect();
    unfocus();
    before.current = { rect: el && r ? new DOMRect(r.left + (r.width - el.offsetWidth) / 2, r.top + (r.height - el.offsetHeight) / 2, el.offsetWidth, el.offsetHeight) : null, width: innerWidth, height: innerHeight, scrolled, opening: Promise.resolve() };
    before.current.opening = open().then(() => setSettled(true));
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); void close(); } };
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("keydown", esc, true);
      if (!closing.current) void native.fullscreen(false).catch(() => {});
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const ratio = w.dimension_x / w.dimension_y;
  return (
    <div className={`viewer ${idle ? "idle" : ""}`} onClick={() => void close()}>
      <div className="viewer-back" ref={back} />
      <div className="viewer-frame" ref={frame} style={{ width: `min(100vw, ${100 * ratio}vh)`, aspectRatio: ratio }}>
        <img src={w.thumbs.original} alt="" />
        <img ref={full} className={`viewer-full ${had || (loaded && settled) ? "loaded" : ""}`} src={w.path} alt="" onLoad={() => setLoaded(true)} />
      </div>
      {!loaded && !had && settled && <span className="viewer-wait"><span className="spinner" /></span>}
      <ViewerBar bar={bar} favorite={s.isFavorite(w.id)} busy={s.busy.get(w.id)} onApply={() => void s.apply(w)} onFavorite={() => s.toggleFavorite(w)} onClose={() => void close()} />
    </div>
  );
}
