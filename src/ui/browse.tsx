// A wall of wallpapers with its filters: used by every category, search results, "See all" and
// "More like this". Shape and minimum size are the app-wide choice; the rest belongs to the page.

import { useCallback, useEffect, useRef, useState } from "react";
import type { Category } from "../core/categories";
import { message, useStore } from "../core/store";
import { COLORS, type Kind, type MinRes, type Page, type Query, queryKey, type Range, RANGES, RATIOS, search, type Sort, SORTS, type Wallpaper } from "../core/wallhaven";
import { Dropdown, Empty, ErrorNote, Grid, LoadMore, PageHeader, Segmented, Spinner, WallCard } from "./components";
import { Icon } from "./icons";

export function CategoryPage({ category: c, back }: { category: Category; back?: boolean }) {
  return <BrowsePage title={c.name} q={c.q} kind={c.kind} color={c.color} fixedKind={!!c.kind} back={back} />;
}

export function BrowsePage({ title, back, ...rest }: WallProps & { title: string; back?: boolean }) {
  const s = useStore();
  return (
    <div className="page">
      <PageHeader title={title} back={back ? () => s.pop() : undefined} />
      <Wall {...rest} />
    </div>
  );
}

interface WallProps { q?: string; kind?: Kind; color?: string; sort?: Sort; range?: Range; fixedKind?: boolean }

export function Wall({ q, kind: kind0 = "all", color: color0, sort: sort0 = "favorites", range: range0 = "1y", fixedKind }: WallProps) {
  const s = useStore();
  const { ratio, min } = s.settings;
  const [sort, setSort] = useState<Sort>(sort0);
  const [range, setRange] = useState<Range>(range0);
  const [kind, setKind] = useState<Kind>(kind0);
  const [color, setColor] = useState<string | undefined>(color0);
  const query: Query = { q, kind, sort, range, ratio, min, color };
  const sorts = sort0 === "relevance" ? [{ value: "relevance" as Sort, label: "Best match", icon: "search" }, ...SORTS] : SORTS;
  const current = sorts.find((x) => x.value === sort)!;
  const shape = RATIOS.find((r) => r.value === ratio)!;
  const changed = kind !== kind0 || color !== color0 || ratio !== "16x9" || min !== "4K";

  return (
    <>
      <div className="toolbar-row wrap filters">
        <Dropdown align="left" label={current.label} icon={current.icon} title="Sort" items={sorts.map((x) => ({ value: x.value, label: x.label, icon: x.icon, selected: x.value === sort }))} onPick={setSort} />
        {sort === "toplist" && <Dropdown align="left" label={RANGES.find((r) => r.value === range)!.label} icon="calendar" title="Period" items={RANGES.map((r) => ({ ...r, selected: r.value === range }))} onPick={setRange} />}
        <Dropdown align="left" label={shape.label} icon="aspect" title="Aspect ratio" items={RATIOS.map((r) => ({ ...r, selected: r.value === ratio }))} onPick={(v) => s.set("ratio", v)} />
        <Segmented<MinRes> value={min} options={[{ value: "4K", label: "4K+" }, { value: "5K", label: "5K+" }, { value: "8K", label: "8K" }]} onChange={(v) => s.set("min", v)} />
        {!fixedKind && <Segmented<Kind> value={kind} options={[{ value: "all", label: "All" }, { value: "general", label: "General" }, { value: "anime", label: "Anime" }, { value: "people", label: "People" }]} onChange={setKind} />}
        <ColorPick value={color} onChange={setColor} />
        {changed && <button className="link-button" onClick={() => { setKind(kind0); setColor(color0); s.set("ratio", "16x9"); s.set("min", "4K"); }}>Reset filters</button>}
      </div>
      <Results key={`${queryKey(query)}#${s.refresh}`} query={query} />
    </>
  );
}

function Results({ query }: { query: Query }) {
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
      // Lists move while you scroll: the same wallpaper can come back on the next page.
      setItems((old) => { const have = new Set(old.map((w) => w.id)); return [...old, ...p.items.filter((w) => !have.has(w.id))]; });
      setLast(p);
    } catch (e) { if (alive.current) setError(message(e)); }
    finally { busy.current = false; }
  }, [last]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { alive.current = true; void more(); return () => { alive.current = false; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const end = !!last && last.page >= last.last;
  if (!items.length && error) return <ErrorNote text={error} retry={() => void more()} />;
  if (end && !items.length) return <Empty icon="image" title="Nothing this big here" text="No wallpapers match these filters. Try another aspect ratio, a lower minimum size, or clear the color." />;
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
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc, true);
    return () => { window.removeEventListener("mousedown", away); window.removeEventListener("keydown", esc, true); };
  }, [open]);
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
