// Building blocks from JellyReco (covers, shelves, grids, menus), plus the wallpaper card.

import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from "react";
import { reco } from "../core/reco";
import { store, useStore } from "../core/store";
import { sizeLabel, type Wallpaper } from "../core/wallhaven";
import { Icon } from "./icons";

export function Cover({ url, width, height, radius = 12, icon, className, style }: { url?: string; width: number | string; height: number | string; radius?: number; icon?: string; className?: string; style?: CSSProperties }) {
  // Which URL has loaded / failed (no reset effect: a cached image that loads before an effect
  // runs would otherwise stay invisible).
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const failed = !!url && failedUrl === url;
  return (
    <div className={`cover ${className ?? ""}`} style={{ width, height, borderRadius: radius, ...style }}>
      {url && !failed ? (
        <img
          key={url}
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className={loadedUrl === url ? "loaded" : ""}
          // Already complete (memory cache) when it mounts: show it right away.
          ref={(img) => { if (img && img.complete && img.naturalWidth > 0 && loadedUrl !== url) setLoadedUrl(url); }}
          onLoad={() => setLoadedUrl(url)}
          onError={() => setFailedUrl(url)}
        />
      ) : (
        <div className="cover-placeholder"><Icon name={icon ?? "image"} size={28} strokeWidth={1.5} /></div>
      )}
    </div>
  );
}

// MARK: Wallpapers

export const compact = (n: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
export const kindName = (c: string) => c.charAt(0).toUpperCase() + c.slice(1);

export function openMenu(e: RMouseEvent, w: Wallpaper) {
  e.preventDefault();
  e.stopPropagation();
  store.menu = { x: e.clientX, y: e.clientY, w };
  store.notify();
}

/** A ring that fills while a wallpaper downloads. */
export function Progress({ value, size = 20 }: { value: number | null; size?: number }) {
  if (value === null) return <span className="spinner small" />;
  return <span className="ring" style={{ width: size, height: size, ["--p" as string]: `${value * 100}%` }} />;
}

/** Works out this wallpaper's match while it's on screen. */
export function useMatch(w?: Wallpaper) {
  const s = useStore();
  const ref = useRef<HTMLDivElement>(null);
  const taste = `${s.settings.interests?.join()}|${s.favorites.length}|${s.disliked.length}|${s.downloads.length}`;
  useEffect(() => {
    if (!w || !ref.current) return;
    let here = false;
    const move = (now: boolean) => { if (now !== here) { here = now; if (now) reco.want(w); else reco.leave(w.id); } };
    const io = new IntersectionObserver((e) => move(e.at(-1)!.isIntersecting), { root: ref.current.closest(".scroll"), rootMargin: "300px" });
    io.observe(ref.current);
    return () => { io.disconnect(); move(false); };
  }, [w?.id, taste]); // eslint-disable-line react-hooks/exhaustive-deps
  return ref;
}

/** How close it is to what you like (once the AI knows what's in it). */
export function Match({ w, long }: { w: Wallpaper; long?: boolean }) {
  const m = reco.matches.get(w.id);
  return m === undefined ? null : <span className="bubble bubble-match bubble-in" title="How close it is to what you like">{m}%{long && " match"}</span>;
}

/** Click opens it, the round button puts it on the desktop, right-click opens the menu. */
export function WallCard({ w, width, deletable, allowable }: { w: Wallpaper; width?: number; deletable?: boolean; allowable?: boolean }) {
  const s = useStore();
  const busy = s.busy.get(w.id);
  const ref = useMatch(w);
  const name = `${w.dimension_x} × ${w.dimension_y}`;
  return (
    <div ref={ref} className="card wall-card" style={{ width, ["--ar" as string]: "16 / 9" }} onContextMenu={(e) => openMenu(e, w)}>
      <div className="card-cover">
        <button className="card-open" onClick={() => s.open(w)} aria-label={`Open ${name}, ${kindName(w.category)}`}>
          <Cover url={w.thumbs.large} width={width ?? "100%"} height={width ? Math.round(width * 9 / 16) : "100%"} radius={14} />
        </button>
        <div className="card-badges">
          <span className="bubble bubble-age">{sizeLabel(w)}</span>
          <Match w={w} />
          {s.current === w.id && <span className="bubble bubble-current">On desktop</span>}
        </div>
        <button className={`card-status card-heart ${s.isFavorite(w.id) ? "on" : ""}`} onClick={() => s.toggleFavorite(w)} aria-pressed={s.isFavorite(w.id)} aria-label="Favorite" title="Favorite">
          <Icon name={s.isFavorite(w.id) ? "heartFill" : "heart"} size={14} />
        </button>
        {deletable && <button className="card-status card-delete" onClick={() => void s.remove(w.id)} aria-label="Delete" title="Delete"><Icon name="trash" size={15} /></button>}
        {allowable && <button className="card-status card-delete card-allow" onClick={() => s.allow(w)} aria-label="Allow again" title="Allow again"><Icon name="undo" size={15} /></button>}
        <button className={`card-play ${busy !== undefined ? "busy" : ""}`} onClick={() => void s.apply(w)} aria-label="Set as wallpaper" title="Set as wallpaper">
          {busy !== undefined ? <Progress value={busy} size={24} /> : <Icon name="desktop" size={18} />}
        </button>
        <button className="card-more" onClick={(e) => openMenu(e, w)} aria-label="More" title="More"><Icon name="more" size={18} /></button>
      </div>
      <div className="wall-line"><span className="tabular">{name}</span><span className="muted"><Icon name="heart" size={12} /> {compact(w.favorites)}</span></div>
    </div>
  );
}

/** A horizontal shelf of cards: a Liquid Glass scrollbar under the row (drag it, or click the
 *  track to page), arrow buttons, and the trackpad / Shift+wheel. */
export function Shelf({ title, action, children, icon, subtitle }: { title: ReactNode; action?: { label: string; run: () => void }; children: ReactNode; icon?: string; subtitle?: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false, overflow: false });
  const frame = useRef(0);
  // The thumb moves with a transform set straight on the element (once per frame), so scrolling
  // never re-renders the shelf; React only hears about the ends (arrow buttons) and overflow.
  const update = () => {
    const el = scroller.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const start = el.scrollLeft < 4;
    const end = el.scrollLeft >= max - 4;
    const overflow = max > 4;
    setEdges((e) => (e.start === start && e.end === end && e.overflow === overflow ? e : { start, end, overflow }));
    const t = thumb.current, tr = track.current;
    if (t && tr && overflow) {
      const w = Math.max(44, (el.clientWidth / el.scrollWidth) * tr.clientWidth);
      t.style.width = `${w}px`;
      t.style.transform = `translateX(${(el.scrollLeft / max) * (tr.clientWidth - w)}px)`;
    }
  };
  const schedule = () => { if (!frame.current) frame.current = requestAnimationFrame(() => { frame.current = 0; update(); }); };
  useLayoutEffect(update);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => { ro.disconnect(); cancelAnimationFrame(frame.current); frame.current = 0; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // The arrows page by most of a row and land on a card's left edge (the row has no scroll
  // snapping: snapping re-aligned the row after you let go of the scrollbar, so it jumped).
  const move = (dir: number) => {
    const el = scroller.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const target = Math.min(max, Math.max(0, el.scrollLeft + dir * el.clientWidth * 0.85));
    const pad = parseFloat(getComputedStyle(el).paddingLeft) || 0;
    const starts = [...el.children].map((c) => (c as HTMLElement).offsetLeft - el.offsetLeft - pad);
    // The last card start at or before the target (forward), or at or after it (back).
    const aligned = dir > 0
      ? Math.max(el.scrollLeft + 1, ...starts.filter((x) => x <= target))
      : Math.min(el.scrollLeft - 1, ...starts.filter((x) => x >= target));
    el.scrollTo({ left: target >= max ? max : Math.min(max, Math.max(0, aligned)), behavior: "smooth" });
  };
  // Dragging the thumb: the row follows the pointer 1:1 (no smooth scrolling or snapping meanwhile).
  const drag = (e: RPointerEvent<HTMLDivElement>) => {
    const el = scroller.current, tr = track.current, t = thumb.current;
    if (!el || !tr || !t || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX, startLeft = el.scrollLeft;
    const ratio = (el.scrollWidth - el.clientWidth) / Math.max(1, tr.clientWidth - t.offsetWidth);
    t.setPointerCapture(e.pointerId);
    el.classList.add("dragging");
    const onMove = (ev: PointerEvent) => { el.scrollLeft = startLeft + (ev.clientX - startX) * ratio; };
    const onUp = () => {
      el.classList.remove("dragging"); // (smooth scrolling back on; the row stays where you let go)
      t.removeEventListener("pointermove", onMove);
      t.removeEventListener("pointerup", onUp);
      t.removeEventListener("pointercancel", onUp);
    };
    t.addEventListener("pointermove", onMove);
    t.addEventListener("pointerup", onUp);
    t.addEventListener("pointercancel", onUp);
  };
  // Clicking the track (beside the thumb) pages that way, like a Mac scrollbar.
  const page = (e: RPointerEvent<HTMLDivElement>) => {
    const t = thumb.current;
    if (!t || e.target !== e.currentTarget) return;
    move(e.clientX < t.getBoundingClientRect().left ? -1 : 1);
  };
  return (
    <section className="shelf">
      <header className="shelf-head">
        <h2>{icon && <Icon name={icon} size={18} />} {title}</h2>
        {subtitle && <span className="muted small">{subtitle}</span>}
        <div className="shelf-actions">
          {action && <button className="link-button" onClick={action.run}>{action.label}</button>}
          {edges.overflow && <>
            <button className="round-button" disabled={edges.start} onClick={() => move(-1)} aria-label="Back"><Icon name="chevronLeft" size={16} /></button>
            <button className="round-button" disabled={edges.end} onClick={() => move(1)} aria-label="Next"><Icon name="chevronRight" size={16} /></button>
          </>}
        </div>
      </header>
      <div className="shelf-row" ref={scroller} onScroll={schedule}>{children}</div>
      <div className={`shelf-scrollbar ${edges.overflow ? "" : "off"}`} ref={track} onPointerDown={page} aria-hidden="true">
        <div className="shelf-thumb" ref={thumb} onPointerDown={drag} />
      </div>
    </section>
  );
}

export function Grid({ children, min = 160, compact }: { children: ReactNode; min?: number; compact?: boolean }) {
  return <div className={compact ? "grid compact" : "grid"} style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))` }}>{children}</div>;
}

// MARK: Small pieces

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="spinner-wrap">
      <span className="spinner" />
      {label && <span className="muted">{label}</span>}
    </div>
  );
}

export function Empty({ icon, title, text, children }: { icon: string; title: string; text?: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} size={40} strokeWidth={1.4} />
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {children}
    </div>
  );
}

export function Chip({ text, tone, onClick }: { text: string; tone?: "accent" | "muted" | "danger"; onClick?: () => void }) {
  if (onClick) return <button className={`chip chip-button chip-${tone ?? "accent"}`} onClick={onClick}>{text}</button>;
  return <span className={`chip chip-${tone ?? "accent"}`}>{text}</span>;
}

export type DropItem<T> = { value: T; label: string; detail?: string; icon?: string; selected?: boolean; danger?: boolean; disabled?: boolean } | { section: string } | "divider";

/** A glass dropdown button with a menu. */
export function Dropdown<T>({ label, icon, items, onPick, align = "right", compact, up, title, className }: {
  label: ReactNode; icon?: string; compact?: boolean; up?: boolean; title?: string; className?: string;
  items: DropItem<T>[]; onPick: (v: T) => void; align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc, true);
    return () => { window.removeEventListener("mousedown", close); window.removeEventListener("keydown", esc, true); };
  }, [open]);
  return (
    <div className={`dropdown ${className ?? ""}`} ref={ref}>
      <button className={`glass-button dropdown-button ${compact ? "icon-only" : ""}`} onClick={() => setOpen(!open)} aria-expanded={open} title={title}>
        {icon && <Icon name={icon} size={17} />}
        {label}
        {!compact && <Icon name="chevronDown" size={14} strokeWidth={2.4} />}
      </button>
      {open && (
        <div className={`menu dropdown-menu ${align} ${up ? "up" : ""}`}>
          {items.map((item, i) => {
            if (item === "divider") return <div key={i} className="menu-divider" />;
            if ("section" in item) return <div key={i} className="menu-section">{item.section}</div>;
            return (
              <button key={i} className={`menu-item ${item.danger ? "danger" : ""}`} disabled={item.disabled} onClick={() => { setOpen(false); onPick(item.value); }}>
                <span className="menu-icon">{item.selected ? <Icon name="check" size={16} /> : item.icon ? <Icon name={item.icon} size={16} /> : null}</span>
                <span className="menu-label">{item.label}{item.detail && <small>{item.detail}</small>}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function SearchField({ value, onChange, placeholder, autoFocus, onEnter }: { value: string; onChange: (v: string) => void; placeholder: string; autoFocus?: boolean; onEnter?: () => void }) {
  return (
    <label className="search-field">
      <Icon name="search" size={17} />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoFocus={autoFocus} spellCheck={false}
        onKeyDown={(e) => { if (e.key === "Enter") onEnter?.(); }} />
      {value && <button className="search-clear" onClick={() => onChange("")} aria-label="Clear"><Icon name="x" size={14} /></button>}
    </label>
  );
}

export function PageHeader({ title, children, back, subtitle }: { title: ReactNode; children?: ReactNode; back?: () => void; subtitle?: ReactNode }) {
  return (
    <header className="page-head">
      {back && <button className="round-button back" onClick={back} aria-label="Back"><Icon name="chevronLeft" size={18} /></button>}
      <div className="page-title">
        <h1>{title}</h1>
        {subtitle && <div className="muted small">{subtitle}</div>}
      </div>
      <div className="page-head-actions">{children}</div>
    </header>
  );
}

/** Loads more when the end of a list scrolls into view. */
export function LoadMore({ onVisible, active }: { onVisible: () => void; active: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !active) return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) onVisible(); }, { root: el.closest(".scroll"), rootMargin: "900px" });
    io.observe(el);
    return () => io.disconnect();
  }, [onVisible, active]);
  return <div ref={ref} className="load-more" />;
}

export function Segmented<T extends string | number>({ value, options, onChange }: { value: T; options: { value: T; label: string; icon?: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button key={String(o.value)} className={o.value === value ? "on" : ""} onClick={() => onChange(o.value)}>
          {o.icon && <Icon name={o.icon} size={14} />}{o.label}
        </button>
      ))}
    </div>
  );
}

export function Group({ title, children, actions }: { title?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="group panel">
      {(title || actions) && <div className="group-head">{title && <div className="group-title">{title}</div>}{actions}</div>}
      {children}
    </section>
  );
}

/** Loads data with cancellation; reloads when deps change. */
export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[]): { data: T | undefined; error: string | null; loading: boolean; reload: () => void; setData: (v: T) => void } {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    load(ctrl.signal)
      .then((v) => { if (!ctrl.signal.aborted) setData(v); })
      .catch((e) => { if (!ctrl.signal.aborted && e?.name !== "AbortError") setError(e?.message ?? String(e)); })
      .finally(() => { if (!ctrl.signal.aborted) setLoading(false); });
    return () => ctrl.abort();
  }, [...deps, nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, loading, reload: () => setNonce((n) => n + 1), setData };
}

export function ErrorNote({ text, retry }: { text: string; retry?: () => void }) {
  return (
    <div className="empty">
      <Icon name="info" size={36} strokeWidth={1.5} />
      <h3>Couldn't load this</h3>
      <p>{text}</p>
      {retry && <button className="glass-button" onClick={retry}><Icon name="refresh" size={15} /> Try again</button>}
    </div>
  );
}
