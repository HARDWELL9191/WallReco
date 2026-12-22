// Home: today's pick on top, then a shelf per interest. Explore: search and every category.

import { useEffect, useRef, useState } from "react";
import { CATEGORIES, categoryById, type Category } from "../core/categories";
import { type Tab, useStore } from "../core/store";
import { type Query, search, type Wallpaper } from "../core/wallhaven";
import { Wall } from "./browse";
import { Empty, ErrorNote, PageHeader, Progress, SearchField, Shelf, useLoad, WallCard } from "./components";
import { Icon } from "./icons";

const HOME_CATEGORIES = ["anime", "oled", "nature", "cars", "space", "games"].map((id) => categoryById(id)!);

export function HomePage() {
  const s = useStore();
  const base = { ratio: s.settings.ratio, min: s.settings.min };
  const top = useLoad(() => search({ ...base, sort: "toplist", range: "1M" }), [base.ratio, base.min, s.refresh]);
  if (top.error) return <div className="page"><ErrorNote text={top.error} retry={top.reload} /></div>;
  const items = top.data?.items;
  return (
    <div className="page home">
      {items && !items.length
        ? <Empty icon="image" title="Nothing this month at this size" text="Try another aspect ratio or a lower minimum size in Settings." />
        : <Hero pool={items} />}
      {!!items?.length && <Shelf title="Top this month" icon="star" action={{ label: "See all", run: () => s.push({ kind: "browse", title: "Top this month", sort: "toplist", range: "1M" }) }}>{items.map((w) => <WallCard key={w.id} w={w} width={s.settings.cardSize} />)}</Shelf>}
      <LazyShelf title="Trending" icon="flame" query={{ ...base, sort: "hot" }} seeAll={() => s.push({ kind: "browse", title: "Trending", sort: "hot" })} />
      {HOME_CATEGORIES.map((c) => <LazyShelf key={c.id} title={c.name} icon={c.icon} query={{ ...base, q: c.q, kind: c.kind, color: c.color, sort: "favorites" }} seeAll={() => s.select(`cat:${c.id}` as Tab)} />)}
      <LazyShelf title="Just added" icon="clock" query={{ ...base, sort: "date_added" }} seeAll={() => s.push({ kind: "browse", title: "Just added", sort: "date_added" })} />
    </div>
  );
}

/** One of this month's best, a different one each day, shown large. Keeps to files under 10 MB. */
function Hero({ pool }: { pool?: Wallpaper[] }) {
  const s = useStore();
  const [skip, setSkip] = useState(0);
  const [loaded, setLoaded] = useState("");
  const small = pool?.filter((w) => w.file_size < 10_000_000);
  const from = small?.length ? small : pool;
  const day = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60_000) / 86_400_000);
  const w = from?.[(day + skip) % from.length];
  if (!w) return <div className="hero" />;
  const busy = s.busy.get(w.id);
  return (
    <section className="hero">
      <button className="hero-art" onClick={() => s.open(w)} aria-label="Open today's pick">
        <img key={`t${w.id}`} className="hero-thumb" src={w.thumbs.original} alt="" />
        <img key={w.id} className={`hero-full ${loaded === w.id ? "loaded" : ""}`} src={w.path} alt="" onLoad={() => setLoaded(w.id)} />
      </button>
      <div className="hero-bar">
        <div className="hero-text"><h1>Today's pick</h1><span className="tabular">{w.dimension_x} × {w.dimension_y}</span></div>
        <button className="glass-button prominent big" disabled={busy !== undefined} onClick={() => void s.apply(w)}>{busy !== undefined ? <Progress value={busy} size={18} /> : <Icon name="desktop" size={18} />} Set as wallpaper</button>
        <button className="glass-button big icon-only" onClick={() => s.toggleFavorite(w)} title="Favorite" aria-label="Favorite" aria-pressed={s.isFavorite(w.id)}><Icon name={s.isFavorite(w.id) ? "heartFill" : "heart"} size={19} /></button>
        <button className="glass-button big icon-only" onClick={() => setSkip(skip + 1)} title="Show another" aria-label="Show another"><Icon name="shuffle" size={18} /></button>
      </div>
    </section>
  );
}

/** Asks Wallhaven only when it's about to be seen (there's a limit on calls per minute). */
function LazyShelf({ title, icon, query, seeAll }: { title: string; icon: string; query: Query; seeAll: () => void }) {
  const s = useStore();
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near || !ref.current) return;
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) setNear(true); }, { rootMargin: "300px" });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [near]);
  const { data, error, reload } = useLoad(async () => (near ? search(query) : undefined), [near, JSON.stringify(query), s.refresh]);
  if (data && !data.items.length) return null;
  const w = s.settings.cardSize;
  return (
    <div ref={ref}>
      <Shelf title={title} icon={icon} action={{ label: "See all", run: seeAll }}>
        {error ? <div className="shelf-error muted">{error} <button className="link-button" onClick={reload}>Try again</button></div>
          : data ? data.items.map((x) => <WallCard key={x.id} w={x} width={w} />)
          : Array.from({ length: 5 }, (_, i) => <div key={i} className="ghost" style={{ width: w, height: Math.round(w * 9 / 16) + 25 }}><div /></div>)}
      </Shelf>
    </div>
  );
}

export function ExplorePage() {
  const s = useStore();
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  // Searches when you stop typing.
  useEffect(() => { const t = setTimeout(() => setQ(text.trim().length > 1 ? text.trim() : ""), text ? 500 : 0); return () => clearTimeout(t); }, [text]);
  const open = (c: Category) => (c.pinned ? s.select(`cat:${c.id}` as Tab) : s.push({ kind: "category", id: c.id }));
  return (
    <div className="page">
      <PageHeader title="Explore" />
      <div className="explore-search"><SearchField value={text} onChange={setText} onEnter={() => setQ(text.trim())} placeholder="Search anything: porsche, tokyo night, aurora…" /></div>
      {q ? <Wall key={q} q={q} sort="relevance" /> : (
        <div className="cat-grid">
          {CATEGORIES.map((c) => (
            <button key={c.id} className="cat-tile" style={{ ["--a" as string]: c.tint[0], ["--b" as string]: c.tint[1] }} onClick={() => open(c)}>
              <Icon name={c.icon} size={92} strokeWidth={1.1} className="cat-art" /><span>{c.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
