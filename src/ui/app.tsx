// App shell, as in JellyReco: a floating glass sidebar, a page stack per tab, the right-click menu,
// the full-screen viewer and toasts.

import { Component, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import icon from "../assets/icon.png";
import { native } from "../core/native";
import { type Route, store, type Tab, useStore } from "../core/store";
import { updater } from "../core/updater";
import { clearCache } from "../core/wallhaven";
import { BrowsePage, ListPage } from "./browse";
import { ErrorNote, Progress } from "./components";
import { DetailPage } from "./detail";
import { ForYouPage, Interests } from "./foryou";
import { HomePage } from "./home";
import { Icon } from "./icons";
import { DownloadsPage, FavoritesPage } from "./library";
import { SettingsPage } from "./settings";

export function App() {
  const s = useStore();
  const [seen, setSeen] = useState<Set<Tab>>(new Set(["home"]));
  if (!seen.has(s.tab)) setSeen(new Set(seen).add(s.tab));

  // F5 / Ctrl+R refreshes, Ctrl+F searches, Alt+← and the mouse back button go back.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      if (e.key === "F5" || (ctrl && k === "r")) { e.preventDefault(); clearCache(); store.refresh++; store.notify(); }
      else if (ctrl && k === "f") {
        e.preventDefault();
        store.stacks.browse = [];
        store.tab = "browse";
        store.viewer = null;
        store.notify();
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".browse-search input")?.focus());
      } else if ((e.altKey && e.key === "ArrowLeft") || (e.key === "Escape" && !store.viewer && !store.menu)) { if (store.stack().length) store.pop(); }
    };
    const onMouse = (e: MouseEvent) => { if (e.button === 3 && !store.viewer && store.stack().length) store.pop(); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mouseup", onMouse);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("mouseup", onMouse); };
  }, []);

  const Nav = ({ tab, name, ic, count }: { tab: Tab; name: string; ic: string; count?: number }) => (
    <button className={`nav-item ${s.tab === tab ? "on" : ""}`} aria-current={s.tab === tab ? "page" : undefined} onClick={() => s.select(tab)}>
      <Icon name={ic} size={20} /> <span className="nav-label">{name}</span>{!!count && <span className="nav-count">{count}</span>}
    </button>
  );

  return (
    <>
      <div className="shell">
        <nav className="sidebar">
          <div className="brand"><img src={icon} alt="" /> WallReco</div>
          {Nav({ tab: "home", name: "Home", ic: "home" })}
          {Nav({ tab: "forYou", name: "For You", ic: "wand" })}
          {Nav({ tab: "browse", name: "Browse", ic: "grid" })}
          {Nav({ tab: "favorites", name: "Favorites", ic: "heart", count: s.favorites.length })}
          {Nav({ tab: "downloads", name: "Downloads", ic: "download", count: s.downloads.length })}
          <div className="nav-gap" />
          <div className="nav-bottom">
            {(updater.state === "found" || updater.state === "installing") && (
              <button className="nav-item nav-update" disabled={updater.state === "installing"} onClick={() => void updater.install()}>
                {updater.state === "installing" ? <Progress value={updater.progress} size={18} /> : <Icon name="download" size={20} />}
                <span className="nav-label">{updater.state === "installing" ? "Updating" : `Update to ${updater.version}`}</span>
              </button>
            )}
            {Nav({ tab: "settings", name: "Settings", ic: "settings" })}
          </div>
        </nav>
        <main className="content">
          {[...seen].map((t) => {
            const stack = s.stack(t), top = stack.at(-1);
            return (
              <div key={t} className="tab" hidden={s.tab !== t}>
                {/* The tab's first page stays mounted under opened pages, keeping its place. */}
                <Scroll hidden={!!top}><Guard><Root tab={t} /></Guard></Scroll>
                {stack.map((r, i) => <Scroll key={`${i}-${r.kind === "wallpaper" ? r.w.id : r.title}`} hidden={i !== stack.length - 1}><Guard><Page route={r} /></Guard></Scroll>)}
              </div>
            );
          })}
        </main>
      </div>
      {(s.settings.interests === null || s.choosing) && <Interests />}
      {s.viewer && <Viewer />}
      <CardMenu />
      <Toasts />
    </>
  );
}

/** Keeps its scroll position while hidden (display: none forgets it). */
function Scroll({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const at = useRef(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (hidden || !el) return;
    el.style.scrollBehavior = "auto";
    el.scrollTop = at.current;
    el.style.scrollBehavior = "";
  }, [hidden]);
  return <div className="scroll" ref={ref} hidden={hidden} onScroll={(e) => { if (!hidden && e.target === ref.current) at.current = ref.current!.scrollTop; }}>{children}</div>;
}

function Root({ tab }: { tab: Tab }) {
  switch (tab) {
    case "home": return <HomePage />;
    case "forYou": return <ForYouPage />;
    case "browse": return <BrowsePage />;
    case "favorites": return <FavoritesPage />;
    case "downloads": return <DownloadsPage />;
    case "settings": return <SettingsPage />;
  }
}

function Page({ route }: { route: Route }) {
  return route.kind === "wallpaper" ? <DetailPage hint={route.w} /> : <ListPage title={route.title} q={route.q} sort={route.sort} range={route.range} />;
}

function CardMenu() {
  const s = useStore();
  const ref = useRef<HTMLDivElement>(null);
  const m = s.menu;
  useEffect(() => {
    if (!m) return;
    const close = () => { store.menu = null; store.notify(); };
    const away = (e: Event) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    window.addEventListener("mousedown", away, true);
    window.addEventListener("scroll", away, true);
    window.addEventListener("keydown", esc, true);
    return () => { window.removeEventListener("mousedown", away, true); window.removeEventListener("scroll", away, true); window.removeEventListener("keydown", esc, true); };
  }, [m]);
  if (!m) return null;
  const { w } = m;
  const item = (ic: string, label: string, run: () => void) => (
    <button className="menu-item" onClick={() => { store.menu = null; store.notify(); run(); }}><span className="menu-icon"><Icon name={ic} size={16} /></span><span className="menu-label">{label}</span></button>
  );
  return (
    <div ref={ref} className="menu context-menu" style={{ left: Math.min(m.x, innerWidth - 250), top: Math.min(m.y, innerHeight - 330) }}>
      {item("desktop", "Set as wallpaper", () => void s.apply(w))}
      {!s.downloaded(w.id) && item("download", "Download", () => void s.download(w))}
      {s.downloaded(w.id) && item("trash", "Delete download", () => void s.remove(w.id))}
      {item(s.isFavorite(w.id) ? "heartFill" : "heart", s.isFavorite(w.id) ? "Remove from favorites" : "Add to favorites", () => s.toggleFavorite(w))}
      {item("thumbsDown", "Not for me", () => s.notForMe(w))}
      <div className="menu-divider" />
      {item("fullscreen", "View full screen", () => { store.viewer = w; store.notify(); })}
      {item("collection", "More like this", () => s.push({ kind: "browse", title: "More like this", q: `like:${w.id}`, sort: "relevance" }))}
      {item("external", "Open on Wallhaven", () => void native.openUrl(w.url))}
    </div>
  );
}

/** The wallpaper as it would look on the desktop: the whole screen, nothing on top but a small bar. */
/** The picture on the page, if it's in view: where full screen grows out of and shrinks back into. */
const stageRect = () => [...document.querySelectorAll(".stage")].map((e) => e.getBoundingClientRect()).find((r) => r.width > 0);
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Switches the window's full screen and waits until the page has its new size (or that takes too long). */
const fullscreen = (on: boolean) => new Promise<void>((done) => {
  const go = () => { clearTimeout(t); window.removeEventListener("resize", go); requestAnimationFrame(() => done()); };
  const t = setTimeout(go, 180);
  window.addEventListener("resize", go);
  void native.fullscreen(on).catch(go);
});

function Viewer() {
  const s = useStore();
  const w = s.viewer!;
  const [loaded, setLoaded] = useState(false);
  const back = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null), bar = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  // The pointer and the buttons go away when the mouse rests.
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let t = 0;
    const moved = () => { clearTimeout(t); setIdle(false); t = window.setTimeout(() => setIdle(true), 2200); };
    moved();
    window.addEventListener("pointermove", moved);
    window.addEventListener("keydown", moved);
    return () => { clearTimeout(t); window.removeEventListener("pointermove", moved); window.removeEventListener("keydown", moved); };
  }, []);

  // With two screens, Windows can leave a frozen copy of the pointer on a full-screen picture, which
  // never draws again by itself. A second of new frames (too faint to see) has it cleared.
  const redraw = useRef<HTMLDivElement>(null);
  const nudge = () => { redraw.current?.animate([{ opacity: 0.004 }, { opacity: 0.012 }, { opacity: 0.004 }], { duration: 250, iterations: 4 }); };
  useEffect(() => {
    const root = document.documentElement;
    // Coming back: hidden for a moment, so Windows draws the pointer anew.
    const enter = () => { setIdle(true); setTimeout(() => setIdle(false), 60); nudge(); };
    root.addEventListener("pointerleave", nudge);
    root.addEventListener("pointerenter", enter);
    window.addEventListener("blur", nudge);
    return () => { root.removeEventListener("pointerleave", nudge); root.removeEventListener("pointerenter", enter); window.removeEventListener("blur", nudge); };
  }, []);

  /** The frame moved and shrunk to lie exactly over `r`. */
  const over = (r: DOMRect) => {
    const f = frame.current!, k = r.width / f.offsetWidth;
    return { transform: `translate(${r.left + r.width / 2 - innerWidth / 2}px, ${r.top + r.height / 2 - innerHeight / 2}px) scale(${k})`, borderRadius: `${24 / k}px` };
  };
  const FULL = { transform: "none", borderRadius: "0px" };
  const ease = { easing: "cubic-bezier(0.22, 0.9, 0.24, 1)", fill: "both" as const };

  const close = async () => {
    if (closing.current) return;
    closing.current = true;
    bar.current?.animate([{ opacity: 0 }], { duration: 120, fill: "both" });
    await fullscreen(false);
    const r = stageRect();
    if (frame.current && !still()) {
      back.current?.animate([{ opacity: 0 }], { duration: 280, fill: "both" });
      await frame.current.animate(r ? [FULL, over(r)] : [{ opacity: 1 }, { opacity: 0 }], { duration: 300, ...ease }).finished.catch(() => {});
    }
    store.viewer = null;
    store.notify();
  };
  useLayoutEffect(() => {
    const r = stageRect();
    // Lies over the picture on the page first, then grows from there.
    const wait = r && !still() ? [frame.current!.animate([over(r), over(r)], { duration: 1, fill: "both" }), back.current!.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 1, fill: "both" })] : [];
    void fullscreen(true).then(() => {
      setTimeout(nudge, 500);
      if (!r || !wait.length || !frame.current) return;
      frame.current.animate([over(r), FULL], { duration: 420, ...ease });
      back.current!.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, fill: "both" });
      wait.forEach((a) => a.cancel());
    });
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); void close(); } };
    window.addEventListener("keydown", esc, true);
    return () => { window.removeEventListener("keydown", esc, true); if (!closing.current) void native.fullscreen(false).catch(() => {}); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const busy = s.busy.get(w.id);
  const ratio = w.dimension_x / w.dimension_y;
  return (
    <div className={`viewer ${idle ? "idle" : ""}`} onClick={() => void close()}>
      <div className="viewer-back" ref={back} />
      <div className="viewer-frame" ref={frame} style={{ width: `min(100vw, ${100 * ratio}vh)`, aspectRatio: ratio }}>
        <img src={w.thumbs.original} alt="" />
        <img className={`viewer-full ${loaded ? "loaded" : ""}`} src={w.path} alt="" onLoad={() => setLoaded(true)} />
      </div>
      {!loaded && <span className="viewer-wait"><span className="spinner" /></span>}
      <div className="viewer-redraw" ref={redraw} />
      <div className="viewer-bar lg" ref={bar} onClick={(e) => e.stopPropagation()}>
        <button className="glass-button prominent" disabled={busy !== undefined} onClick={() => void s.apply(w)}>{busy !== undefined ? <Progress value={busy} size={16} /> : <Icon name="desktop" size={17} />} Set as wallpaper</button>
        <button className="glass-button icon-only" onClick={() => s.toggleFavorite(w)} aria-label="Favorite" title="Favorite"><Icon name={s.isFavorite(w.id) ? "heartFill" : "heart"} size={18} /></button>
        <button className="glass-button icon-only" onClick={() => void close()} aria-label="Close" title="Close (Esc)"><Icon name="x" size={17} /></button>
      </div>
    </div>
  );
}

function Toasts() {
  const s = useStore();
  return (
    <div className="toasts" role="status">
      {s.toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.tone}`}>
          <Icon name={t.tone === "success" ? "checkCircle" : "info"} size={16} />
          <span>{t.text}</span>
          {t.action && <button className="link-button" onClick={() => { t.action!.run(); s.dismiss(t.id); }}>{t.action.label}</button>}
          <button className="toast-close" onClick={() => s.dismiss(t.id)} aria-label="Dismiss"><Icon name="x" size={13} /></button>
        </div>
      ))}
    </div>
  );
}

class Guard extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return <div className="page"><ErrorNote text={this.state.error.message} retry={() => this.setState({ error: null })} /></div>;
  }
}
