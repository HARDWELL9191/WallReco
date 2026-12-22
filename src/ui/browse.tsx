// Browse: search, the category menu, and the filters over a wall of wallpapers. The same wall also
// shows "See all", a tag, and "More like this".

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { CATEGORIES, categoryById, combine, GROUPS } from "../core/categories";
import type { Shade } from "../core/rank";
import { reco } from "../core/reco";
import { message, store, useStore } from "../core/store";
import { COLORS, type Kind, type MinRes, type Page, type Query, queryKey, type Range, RANGES, RATIOS, search, type Sort, SORTS, type Wallpaper } from "../core/wallhaven";
import { Dropdown, Empty, ErrorNote, Grid, LoadMore, PageHeader, SearchField, Segmented, Spinner, WallCard } from "./components";
import { Icon } from "./icons";

export function BrowsePage() {
  const s = useStore();
  const names = s.categories.map((id) => categoryById(id)!.name).join(" + ");
  const [q, setQ] = useState("");
  // Searches when you stop typing.
  useEffect(() => {
    const text = s.text.trim();
    const t = setTimeout(() => setQ(text.length > 1 ? text : ""), text ? 500 : 0);
    return () => clearTimeout(t);
  }, [s.text]);
  return (
    <div className="page">
      <PageHeader title={names || "Browse"} />
      <div className="browse-search"><SearchField value={s.text} onChange={(v) => { store.text = v; store.notify(); }} onEnter={() => setQ(s.text.trim())} placeholder={names ? `Search in ${names}` : "Search anything: porsche, tokyo night, aurora…"} /></div>
      <Wall {...combine(s.categories, q)} sort={q ? "relevance" : "favorites"} categories={s.categories} lead={<CategoryMenu />} />
    </div>
  );
}

/** A plain wall with a way back: "See all", a tag, "More like this". */
export function ListPage({ title, ...rest }: Omit<WallProps, "lead"> & { title: string }) {
  const s = useStore();
  return <div className="page"><PageHeader title={title} back={() => s.pop()} /><Wall {...rest} /></div>;
}

/** Pick one, or several to see wallpapers that are all of them. The wall behind follows along. */
function CategoryMenu() {
  const s = useStore();
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useClose(open, ref, () => setOpen(false));
  const on = s.categories.map((id) => categoryById(id)!);
  const hits = CATEGORIES.filter((x) => x.name.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <div className="dropdown" ref={ref}>
      <button className={`glass-button dropdown-button ${on.length ? "on" : ""}`} onClick={() => { setFind(""); setOpen(!open); }} aria-expanded={open}>
        <Icon name={on.length === 1 ? on[0].icon : on.length ? "layers" : "grid"} size={17} /> {on.length > 2 ? `${on.length} categories` : on.map((c) => c.name).join(" + ") || "All categories"} <Icon name="chevronDown" size={14} strokeWidth={2.4} />
      </button>
      {open && (
        <div className="menu dropdown-menu left category-menu">
          <div className="category-find"><SearchField value={find} onChange={setFind} placeholder="Find a category" autoFocus onEnter={() => { if (hits[0]) { s.toggleCategory(hits[0].id); setFind(""); } }} /></div>
          <div className="category-list">
            {GROUPS.map((g) => {
              const list = hits.filter((x) => x.group === g);
              return !!list.length && (
                <section key={g}>
                  <div className="menu-section">{g}</div>
                  <div className="category-items">
                    {list.map((x) => {
                      const picked = s.categories.includes(x.id);
                      return <button key={x.id} className={`menu-item ${picked ? "current" : ""}`} aria-pressed={picked} onClick={() => s.toggleCategory(x.id)}><span className="menu-icon"><Icon name={picked ? "check" : x.icon} size={16} strokeWidth={picked ? 2.6 : undefined} /></span><span className="menu-label">{x.name}</span></button>;
                    })}
                  </div>
                </section>
              );
            })}
            {!hits.length && <p className="muted center-text">No category called that. Search for it on the page instead.</p>}
          </div>
          <div className="category-foot">
            <span className="muted">{on.length > 1 ? on.map((c) => c.name).join(" + ") : "Pick several to combine them"}</span>
            <button className="glass-button" disabled={!on.length} onClick={() => { s.categories = []; s.notify(); }}>Clear</button>
            <button className="glass-button prominent" onClick={() => setOpen(false)}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Closes a menu on a click elsewhere or Esc. */
function useClose(open: boolean, ref: React.RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc, true);
    return () => { window.removeEventListener("mousedown", away); window.removeEventListener("keydown", esc, true); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
}

interface WallProps { categories?: string[]; shade?: Shade[]; q?: string; kinds?: Kind[]; color?: string; sort?: Sort; range?: Range; lead?: ReactNode }

export function Wall({ categories, shade, q, kinds, color: color0, sort: sort0 = "favorites", range: range0 = "1y", lead }: WallProps) {
  const s = useStore();
  const { ratio, min } = s.settings;
  const [sort, setSort] = useState<Sort>(sort0);
  const [range, setRange] = useState<Range>(range0);
  const [color, setColor] = useState<string | undefined>(color0);
  // Another category or search starts from its own order and color; the menus stay as they are.
  const what = JSON.stringify([q, kinds, sort0, range0, color0]);
  const [was, setWas] = useState(what);
  if (was !== what) { setWas(what); setSort(sort0); setRange(range0); setColor(color0); }
  const query: Query = { q, kinds, shade, sort, range, ratio, min, color };
  const sorts = sort0 === "relevance" ? [{ value: "relevance" as Sort, label: "Best match", icon: "search" }, ...SORTS] : SORTS;
  // Clearing a search takes "Best match" away while it's still picked: this render runs once more with the new one.
  const current = sorts.find((x) => x.value === sort) ?? sorts[0];
  const shape = RATIOS.find((r) => r.value === ratio)!;
  const changed = color !== color0 || ratio !== "16x9" || min !== "4K";

  return (
    <>
      <div className="toolbar-row wrap filters">
        {lead}
        <Dropdown align="left" label={current.label} icon={current.icon} title="Sort" items={sorts.map((x) => ({ value: x.value, label: x.label, icon: x.icon, selected: x.value === sort }))} onPick={setSort} />
        {sort === "toplist" && <Dropdown align="left" label={RANGES.find((r) => r.value === range)!.label} icon="calendar" title="Period" items={RANGES.map((r) => ({ ...r, selected: r.value === range }))} onPick={setRange} />}
        <Dropdown align="left" label={shape.label} icon="aspect" title="Aspect ratio" items={RATIOS.map((r) => ({ ...r, selected: r.value === ratio }))} onPick={(v) => s.set("ratio", v)} />
        <Segmented<MinRes> value={min} options={[{ value: "4K", label: "4K+" }, { value: "5K", label: "5K+" }, { value: "8K", label: "8K" }]} onChange={(v) => s.set("min", v)} />
        <ColorPick value={color} onChange={setColor} />
        {changed && <button className="link-button" onClick={() => { setColor(color0); s.set("ratio", "16x9"); s.set("min", "4K"); }}>Reset filters</button>}
      </div>
      <Results key={`${queryKey(query)}#${s.refresh}`} query={query} categories={categories} />
    </>
  );
}

function Results({ query, categories }: { query: Query; categories?: string[] }) {
  const s = useStore();
  const [items, setItems] = useState<Wallpaper[]>([]);
  const [last, setLast] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const alive = useRef(true);
  const more = useCallback(async () => {
    if (busy.current || (last && last.page >= last.last)) return;
    busy.current = true;
    setError(null);
    try {
      const p = await search(query, (last?.page ?? 0) + 1, last?.seed);
      if (!alive.current) return;
      if (categories?.length) reco.belong(p.items, categories);
      // Lists move while you scroll: the same wallpaper can come back on the next page.
      setItems((old) => { const have = new Set(old.map((w) => w.id)); return [...old, ...p.items.filter((w) => !have.has(w.id))]; });
      setLast(p);
    } catch (e) { if (alive.current) setError(message(e)); }
    finally { busy.current = false; }
  }, [last]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { alive.current = true; void more(); return () => { alive.current = false; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const end = !!last && last.page >= last.last;
  if (!items.length && error) return <ErrorNote text={error} retry={() => void more()} />;
  if (end && !items.length) return <Empty icon="image" title="Nothing this big here" text="No wallpapers match all of this. Try fewer categories, another aspect ratio, a lower minimum size, or any color." />;
  return (
    <>
      <Grid min={s.settings.cardSize}>{items.map((w) => <WallCard key={w.id} w={w} />)}</Grid>
      {/* A new key after each page, so the end is checked again even if it never left the view. */}
      <LoadMore key={last?.page ?? 0} active={!end && !error && !!last} onVisible={() => void more()} />
      {error ? <ErrorNote text={error} retry={() => void more()} /> : !end && <Spinner />}
    </>
  );
}

function ColorPick({ value, onChange }: { value?: string; onChange: (c?: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useClose(open, ref, () => setOpen(false));
  const pick = (c?: string) => { onChange(c); setOpen(false); };
  return (
    <div className="dropdown" ref={ref}>
      <button className="glass-button dropdown-button" onClick={() => setOpen(!open)} aria-expanded={open} title="Color">
        {value ? <span className="dot" style={{ background: `#${value}` }} /> : <Icon name="palette" size={17} />} Color <Icon name="chevronDown" size={14} strokeWidth={2.4} />
      </button>
      {open && (
        <div className="menu dropdown-menu left color-menu">
          <div className="swatches">{COLORS.map((c) => <button key={c} className={`swatch ${c === value ? "on" : ""}`} style={{ background: `#${c}` }} onClick={() => pick(c)} aria-label={`#${c}`} aria-pressed={c === value} />)}</div>
          <button className="menu-item" onClick={() => pick()}><span className="menu-icon">{!value && <Icon name="check" size={16} />}</span><span className="menu-label">Any color</span></button>
        </div>
      )}
    </div>
  );
}
