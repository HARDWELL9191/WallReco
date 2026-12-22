// Home: today's pick, For You, what's popular, then a shelf per category you like.

import { useEffect, useRef, useState } from "react";
import { categoryById, combine } from "../core/categories";
import { reco } from "../core/reco";
import { useStore } from "../core/store";
import { type Query, search, type Wallpaper } from "../core/wallhaven";
import { Empty, ErrorNote, Match, Progress, Shelf, useLoad, useMatch, WallCard } from "./components";
import { ForYouShelf } from "./foryou";
import { Icon } from "./icons";

const DEFAULTS = ["anime", "oled", "dark", "nature", "cars", "space", "games"];

export function HomePage() {
  const s = useStore();
  const base = { ratio: s.settings.ratio, min: s.settings.min };
  const top = useLoad(() => search({ ...base, sort: "toplist", range: "1M" }), [base.ratio, base.min, s.refresh]);
  if (top.error) return <div className="page"><ErrorNote text={top.error} retry={top.reload} /></div>;
  const gone = new Set(s.disliked.map((d) => d.id));
  const items = top.data?.items.filter((w) => !gone.has(w.id));
  const shelves = (s.settings.interests?.length ? s.settings.interests : DEFAULTS).slice(0, 8).flatMap((id) => categoryById(id) ?? []);
  return (
    <div className="page home">
      {items && !items.length
        ? <Empty icon="image" title="Nothing this month at this size" text="Try another aspect ratio or a lower minimum size in Settings." />
        : <Hero pool={items} />}
      <ForYouShelf />
      {!!items?.length && <Shelf title="Top this month" icon="star" action={{ label: "See all", run: () => s.push({ kind: "browse", title: "Top this month", sort: "toplist", range: "1M" }) }}>{items.map((w) => <WallCard key={w.id} w={w} width={s.settings.cardSize} />)}</Shelf>}
      <LazyShelf title="Trending" icon="flame" query={{ ...base, sort: "hot" }} seeAll={() => s.push({ kind: "browse", title: "Trending", sort: "hot" })} />
      {shelves.map((c) => <LazyShelf key={c.id} title={c.name} icon={c.icon} category={c.id} query={{ ...base, ...combine([c.id]), sort: "favorites" }} seeAll={() => s.browse(c.id)} />)}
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
  const ref = useMatch(w);
  if (!w) return <div className="hero" />;
  const busy = s.busy.get(w.id);
  return (
    <section className="hero" ref={ref}>
      <button className="hero-art" onClick={() => s.open(w)} aria-label="Open today's pick">
        <img key={`t${w.id}`} className="hero-thumb" src={w.thumbs.original} alt="" />
        <img key={w.id} className={`hero-full ${loaded === w.id ? "loaded" : ""}`} src={w.path} alt="" onLoad={() => setLoaded(w.id)} />
      </button>
      <div className="hero-bar">
        <div className="hero-text"><h1>Today's pick</h1><span className="tabular">{w.dimension_x} × {w.dimension_y} <Match w={w} long /></span></div>
        <button className="glass-button prominent big" disabled={busy !== undefined} onClick={() => void s.apply(w)}>{busy !== undefined ? <Progress value={busy} size={18} /> : <Icon name="desktop" size={18} />} Set as wallpaper</button>
        <button className="glass-button big icon-only" onClick={() => s.toggleFavorite(w)} title="Favorite" aria-label="Favorite" aria-pressed={s.isFavorite(w.id)}><Icon name={s.isFavorite(w.id) ? "heartFill" : "heart"} size={19} /></button>
        <button className="glass-button big icon-only" onClick={() => setSkip(skip + 1)} title="Show another" aria-label="Show another"><Icon name="shuffle" size={18} /></button>
      </div>
    </section>
  );
}

/** Asks Wallhaven only when it's about to be seen (there's a limit on calls per minute). */
function LazyShelf({ title, icon, query, seeAll, category }: { category?: string; title: string; icon: string; query: Query; seeAll: () => void }) {
  const s = useStore();
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near || !ref.current) return;
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) setNear(true); }, { root: ref.current.closest(".scroll"), rootMargin: "500px" });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [near]);
  const { data, error, reload } = useLoad(async () => { if (!near) return undefined; const p = await search(query); if (category) reco.belong(p.items, [category]); return p; }, [near, JSON.stringify(query), s.refresh]);
  if (data && !data.items.length) return null;
  const w = s.settings.cardSize;
  return (
    <div ref={ref}>
      <Shelf title={title} icon={icon} action={{ label: "See all", run: seeAll }}>
        {error ? <div className="shelf-error muted">{error} <button className="link-button" onClick={reload}>Try again</button></div>
          : data ? data.items.filter((x) => !s.disliked.some((d) => d.id === x.id)).map((x) => <WallCard key={x.id} w={x} width={w} />)
          : Array.from({ length: 5 }, (_, i) => <div key={i} className="ghost" style={{ width: w, height: Math.round(w * 9 / 16) + 25 }}><div /></div>)}
      </Shelf>
    </div>
  );
}

