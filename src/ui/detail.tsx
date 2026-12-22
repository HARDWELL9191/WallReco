// One wallpaper: the picture large, what to do with it, its tags and colors, and more like it.

import { useState } from "react";
import { native } from "../core/native";
import { useStore } from "../core/store";
import { details, search, sizeLabel, type Wallpaper } from "../core/wallhaven";
import { Chip, compact, kindName, Match, Progress, Shelf, useLoad, useMatch, WallCard } from "./components";
import { Icon } from "./icons";
import { prepare } from "./viewer";

const mb = (n: number) => `${(n / 1_000_000).toFixed(1)} MB`;

export function DetailPage({ hint }: { hint: Wallpaper }) {
  const s = useStore();
  const { data, error } = useLoad(() => details(hint.id), [hint.id]);
  const like = useLoad(() => search({ q: `like:${hint.id}`, sort: "relevance", ratio: s.settings.ratio, min: s.settings.min }), [hint.id, s.settings.ratio, s.settings.min]);
  const [loaded, setLoaded] = useState(false);
  const w = data ?? hint;
  const ref = useMatch(w);
  const busy = s.busy.get(w.id);
  const tags = (w.tags ?? []).filter((t) => t.purity === "sfw");
  const title = tags.length ? tags.slice(0, 3).map((t) => t.name).join(", ") : `${kindName(w.category)} wallpaper`;
  const similar = like.data?.items.filter((x) => x.id !== w.id) ?? [];
  const view = () => { s.viewer = w; s.notify(); };
  return (
    <div className="page">
      <button className="glass-button back-top" onClick={() => s.pop()}><Icon name="chevronLeft" size={16} /> Back</button>
      <button className="stage" data-id={w.id} style={{ aspectRatio: `${w.dimension_x} / ${w.dimension_y}`, background: w.colors[0] }} onClick={view} onPointerEnter={() => prepare(w)} onFocus={() => prepare(w)} aria-label="View full screen">
        <img className="stage-thumb" src={w.thumbs.original} alt="" />
        <img className={`stage-full ${loaded ? "loaded" : ""}`} src={w.path} alt="" onLoad={() => setLoaded(true)} />
        <span className="stage-hint"><Icon name="expand" size={17} /> Full screen</span>
      </button>
      <div className="wall-head" ref={ref}>
        <div className="wall-title">
          <h1>{title}</h1>
          <div className="detail-badges muted">
            <Match w={w} long />
            <span className="tabular">{w.dimension_x} × {w.dimension_y}</span>
            <span><Icon name="heart" size={14} /> {compact(w.favorites)}</span>
            <span><Icon name="eye" size={14} /> {compact(w.views)}</span>
          </div>
        </div>
        <div className="detail-actions">
          <button className="glass-button prominent big" disabled={busy !== undefined} onClick={() => void s.apply(w)}>
            {busy !== undefined ? <><Progress value={busy} size={18} /> Downloading</> : s.current === w.id ? <><Icon name="check" size={18} /> On your desktop</> : <><Icon name="desktop" size={18} /> Set as wallpaper</>}
          </button>
          <button className={`glass-button big ${s.downloaded(w.id) ? "on" : ""}`} disabled={busy !== undefined} onClick={() => (s.downloaded(w.id) ? void s.openFolder() : void s.download(w))}>
            <Icon name={s.downloaded(w.id) ? "folder" : "download"} size={17} /> {s.downloaded(w.id) ? "Show in folder" : "Download"}
          </button>
          {s.downloaded(w.id) && <button className="glass-button big icon-only" disabled={busy !== undefined} onClick={() => void s.remove(w.id)} title="Delete download" aria-label="Delete download"><Icon name="trash" size={18} /></button>}
          <button className={`glass-button big icon-only ${s.isFavorite(w.id) ? "on fav" : ""}`} onClick={() => s.toggleFavorite(w)} title="Favorite" aria-label="Favorite" aria-pressed={s.isFavorite(w.id)}><Icon name={s.isFavorite(w.id) ? "heartFill" : "heart"} size={19} /></button>
          <button className="glass-button big icon-only" onClick={() => { s.notForMe(w); s.pop(); }} title="Not for me" aria-label="Not for me"><Icon name="thumbsDown" size={18} /></button>
        </div>
      </div>
      <div className="detail-columns">
        <section className="tags">
          <div className="section-head"><h3>Tags</h3></div>
          {tags.length ? <div className="chips-wrap big">{tags.map((t) => <Chip key={t.id} text={t.name} onClick={() => s.push({ kind: "browse", title: t.name, q: t.name })} />)}</div>
            : <span className="muted">{error ?? (data ? "No tags on this one." : "Loading…")}</span>}
        </section>
        <aside className="info-panel">
          <Row label="Size">{sizeLabel(w)} · {mb(w.file_size)} {w.file_type.split("/")[1]?.toUpperCase()}</Row>
          <Row label="Type">{kindName(w.category)}</Row>
          <Row label="Colors"><div className="palette">{w.colors.map((c) => <span key={c} style={{ background: c }} title={c} />)}</div></Row>
          <Row label="Added">{w.created_at.slice(0, 10)}{w.uploader && ` by ${w.uploader.username}`}</Row>
          <Row label="Source"><button className="link-button" onClick={() => void native.openUrl(w.url)}>Open on Wallhaven</button></Row>
        </aside>
      </div>
      {similar.length > 0 && <Shelf title="More like this" icon="collection" action={{ label: "See all", run: () => s.push({ kind: "browse", title: "More like this", q: `like:${w.id}`, sort: "relevance" }) }}>{similar.map((x) => <WallCard key={x.id} w={x} width={s.settings.cardSize} />)}</Shelf>}
    </div>
  );
}

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="info-row"><span>{label}</span><div>{children}</div></div>;
