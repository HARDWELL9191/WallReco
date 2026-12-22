// App shell, as in JellyReco: a floating glass sidebar, a page stack per tab, the right-click menu,
// the full-screen viewer and toasts.

import { Component, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import icon from "../assets/icon.png";
import { native, type Place } from "../core/native";
import { type Route, store, type Tab, useStore } from "../core/store";
import { updater } from "../core/updater";
import { clearCache } from "../core/wallhaven";
import { BrowsePage, ListPage } from "./browse";
import { ErrorNote, Progress } from "./components";
import { DetailPage } from "./detail";
import { ForYouPage, Interests } from "./foryou";
import { HomePage } from "./home";
import { Icon } from "./icons";
import { DownloadsPage, FavoritesPage, NotForMePage } from "./library";
import { SettingsPage } from "./settings";
import { Tabs } from "./tabs";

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

  return (
    <>
      <div className="shell">
        <nav className="sidebar">
          <div className="brand"><img src={icon} alt="" /> WallReco</div>
          <Tabs />
          <div className="nav-gap" />
          <div className="nav-bottom">
            {(updater.state === "found" || updater.state === "installing") && (
              <button className="nav-item nav-update" disabled={updater.state === "installing"} onClick={() => void updater.install()}>
                {updater.state === "installing" ? <Progress value={updater.progress} size={18} /> : <Icon name="download" size={20} />}
                <span className="nav-label">{updater.state === "installing" ? "Updating" : `Update to ${updater.version}`}</span>
              </button>
            )}
            <button className={`nav-item ${s.tab === "settings" ? "on" : ""}`} aria-current={s.tab === "settings" ? "page" : undefined} onClick={() => s.select("settings")}><Icon name="settings" size={20} /> <span className="nav-label">Settings</span></button>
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
    case "notForMe": return <NotForMePage />;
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
      {s.disliked.some((d) => d.id === w.id) ? item("undo", "Allow again", () => s.allow(w)) : item("thumbsDown", "Not for me", () => s.notForMe(w))}
      <div className="menu-divider" />
      {item("fullscreen", "View full screen", () => { store.viewer = w; store.notify(); })}
      {item("collection", "More like this", () => s.push({ kind: "browse", title: "More like this", q: `like:${w.id}`, sort: "relevance" }))}
      {item("external", "Open on Wallhaven", () => void native.openUrl(w.url))}
    </div>
  );
}

/** The wallpaper as it would look on the desktop: the whole screen, nothing on top but a small bar. */
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const frames = (n: number) => new Promise<void>((done) => { const next = () => (n-- > 0 ? requestAnimationFrame(next) : done()); next(); });

/** The picture's place on the page, as it is when nothing hovers or presses it, and how far everything around it is scrolled. */
function spot(id: string) {
  const el = [...document.querySelectorAll<HTMLElement>(`.stage[data-id="${id}"]`)].find((e) => e.offsetWidth > 0);
  if (!el) return null;
  const r = el.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
  const scrolled: [Element, number][] = [];
  for (let p = el.parentElement; p; p = p.parentElement) if (p.scrollTop) scrolled.push([p, p.scrollTop]);
  return { rect: new DOMRect(r.left + (r.width - w) / 2, r.top + (r.height - h) / 2, w, h), scrolled };
}

/** What the page looks like now is also what's on the screen: a few frames, and a moment for Windows. */
const drawn = async () => { await frames(3); await new Promise((r) => setTimeout(r, 50)); await frames(1); };

/** Waits until the page is `width` x `height` again, or isn't any more (or that takes too long). */
async function resized(width: number, height: number, back: boolean) {
  const same = () => Math.abs(innerWidth - width) <= 1 && Math.abs(innerHeight - height) <= 1;
  for (const until = performance.now() + (back ? 900 : 400); same() !== back && performance.now() < until;) await frames(1);
}

/** Behind the full-screen picture the page stays exactly as and where it was on the screen, with the desktop around it. */
function pin(place: Place, was: { width: number; height: number }) {
  const shell = document.querySelector<HTMLElement>(".shell")!, d = devicePixelRatio;
  shell.classList.toggle("narrow", innerWidth <= 1100);
  Object.assign(shell.style, { position: "fixed", left: `${(place[0] - place[4]) / d}px`, top: `${(place[1] - place[5]) / d}px`, width: `${was.width}px`, height: `${was.height}px`, background: getComputedStyle(document.body).backgroundColor });
  shell.style.setProperty("--vh", `${was.height / 100}px`);
  document.documentElement.classList.add("see-through");
}
function unpin() {
  const shell = document.querySelector<HTMLElement>(".shell");
  shell?.removeAttribute("style");
  shell?.classList.remove("narrow");
  document.documentElement.classList.remove("see-through");
}

function Viewer() {
  const s = useStore();
  const w = s.viewer!;
  // The page's own picture is there already: then this one is as well, from the first moment.
  const [had] = useState(() => !!document.querySelector(`.stage[data-id="${w.id}"] .stage-full.loaded`));
  const [loaded, setLoaded] = useState(false);
  const [settled, setSettled] = useState(false);
  const full = useRef<HTMLImageElement>(null);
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

  // How the page was before full screen: closing goes back to that. `opening` ends when it's fully open.
  const before = useRef<{ spot: ReturnType<typeof spot>; place: Place | null; width: number; height: number; opening: Promise<void> }>(null!);

  /** The frame's place when it lies exactly over the picture on the page. */
  const onPage = () => {
    const { spot, place } = before.current, r = spot!.rect, k = r.width / frame.current!.offsetWidth;
    const [x, y] = place ? [(place[0] - place[4]) / devicePixelRatio, (place[1] - place[5]) / devicePixelRatio] : [0, 0];
    return { transform: `translate(${x + r.left + r.width / 2 - innerWidth / 2}px, ${y + r.top + r.height / 2 - innerHeight / 2}px) scale(${k})`, radius: `${24 / k}px` };
  };
  /** Between the page and full screen. The corners go on their own: in one animation with them, the move would wait for the page's thread. */
  const move = (open: boolean, duration: number) => {
    const p = onPage(), o = { duration, easing: "cubic-bezier(0.22, 0.9, 0.24, 1)", fill: "both" as const };
    const go = (from: Keyframe, to: Keyframe) => frame.current!.animate(open ? [from, to] : [to, from], o);
    go({ borderRadius: p.radius }, { borderRadius: "0px" });
    return go({ transform: p.transform }, { transform: "none" }).finished.catch(() => {});
  };
  const fade = (el: HTMLElement | null, open: boolean, duration: number) => el?.animate([{ opacity: open ? 0 : 1 }, { opacity: open ? 1 : 0 }], { duration, fill: "both" }).finished
    // Faded in, it's the page's own styles' again (the buttons hide when the mouse rests).
    .then((a) => { if (open) a.cancel(); }).catch(() => {});

  const open = async (was: Omit<typeof before.current, "opening" | "place">) => {
    const place = await native.curtainUp().catch(() => null);
    before.current.place = place;
    if (place) pin(place, was);
    await native.fullscreen(true).catch(() => {});
    // The page has its new size, and the sharp picture is ready to draw, before anything moves.
    await Promise.all([resized(was.width, was.height, false), Promise.race([full.current?.decode().catch(() => {}), new Promise((r) => setTimeout(r, 400))])]);
    const el = frame.current;
    if (!el) return;
    const quick = still();
    if (was.spot && !quick) { const p = onPage(); el.style.transform = p.transform; el.style.borderRadius = p.radius; el.style.visibility = "visible"; }
    await drawn();
    void native.curtainDown().catch(() => {});
    el.style.visibility = back.current!.style.visibility = bar.current!.style.visibility = "visible";
    if (quick) return;
    void fade(back.current, true, 300);
    void fade(bar.current, true, 300);
    if (was.spot) await move(true, 440); else await fade(el, true, 240);
    el.style.transform = el.style.borderRadius = "";
  };

  const close = async () => {
    if (closing.current) return;
    closing.current = true;
    const { spot, place, width, height, opening } = before.current;
    await opening;
    void fade(bar.current, false, 120);
    if (!still() && frame.current) {
      // What's around it comes back while it shrinks. Without a see-through window that's only the page, in the wrong size: then it stays black.
      if (place) void fade(back.current, false, 300);
      if (spot) await move(false, 340); else await fade(frame.current, false, 220);
      await frames(1);
    }
    if (place) await native.curtainUp(place).catch(() => null);
    await native.fullscreen(false).catch(() => {});
    await resized(width, height, true);
    flushSync(() => { store.viewer = null; store.notify(); });
    unpin();
    spot?.scrolled.forEach(([el, top]) => { el.scrollTop = top; });
    await drawn();
    void native.curtainDown().catch(() => {});
  };
  useLayoutEffect(() => {
    const was = { width: innerWidth, height: innerHeight, spot: spot(w.id) };
    // Clicked, not reached with the keyboard: Esc shouldn't come back to an outline around the picture.
    const at = document.activeElement as HTMLElement | null;
    if (at && !at.matches(":focus-visible")) at.blur();
    before.current = { ...was, place: null, opening: Promise.resolve() };
    before.current.opening = open(was).then(() => setSettled(true));
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); void close(); } };
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("keydown", esc, true);
      if (!closing.current) { unpin(); void native.fullscreen(false).then(() => native.curtainDown()).catch(() => {}); }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const busy = s.busy.get(w.id);
  const ratio = w.dimension_x / w.dimension_y;
  return (
    <div className={`viewer ${idle ? "idle" : ""}`} onClick={() => void close()}>
      <div className="viewer-back" ref={back} />
      <div className="viewer-frame" ref={frame} style={{ width: `min(100vw, ${100 * ratio}vh)`, aspectRatio: ratio }}>
        <img src={w.thumbs.original} alt="" />
        <img ref={full} className={`viewer-full ${had || (loaded && settled) ? "loaded" : ""}`} src={w.path} alt="" onLoad={() => setLoaded(true)} />
      </div>
      {!loaded && !had && settled && <span className="viewer-wait"><span className="spinner" /></span>}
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

export class Guard extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return <div className="page"><ErrorNote text={this.state.error.message} retry={() => this.setState({ error: null })} /></div>;
  }
}
