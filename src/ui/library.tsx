// Favorites, Downloads and Not for me: what you've kept, and what you passed on.

import { reco } from "../core/reco";
import { useStore } from "../core/store";
import { Empty, Grid, PageHeader, WallCard } from "./components";
import { Icon } from "./icons";

export function FavoritesPage() {
  const s = useStore();
  return (
    <div className="page">
      <PageHeader title="Favorites">
        {s.favorites.length > 1 && <button className="glass-button" onClick={() => void s.apply(s.favorites[Math.floor(Math.random() * s.favorites.length)])}><Icon name="shuffle" size={16} /> Set a random one</button>}
      </PageHeader>
      {s.favorites.length ? <Grid min={s.settings.cardSize}>{s.favorites.map((w) => <WallCard key={w.id} w={w} />)}</Grid>
        : <Empty icon="heart" title="No favorites yet" text="Press the heart on any wallpaper to keep it here."><button className="glass-button" onClick={() => s.browse()}>Browse</button></Empty>}
    </div>
  );
}

export function DownloadsPage() {
  const s = useStore();
  return (
    <div className="page">
      <PageHeader title="Downloads"><button className="glass-button" onClick={() => void s.openFolder()}><Icon name="folder" size={16} /> Open folder</button></PageHeader>
      {s.downloads.length ? <Grid min={s.settings.cardSize}>{s.downloads.map((d) => <WallCard key={d.w.id} w={d.w} deletable />)}</Grid>
        : <Empty icon="download" title="Nothing downloaded yet" text="Wallpapers you download or set on your desktop show up here, saved at full size." />}
    </div>
  );
}

export function NotForMePage() {
  const s = useStore();
  return (
    <div className="page">
      <PageHeader title="Not for me" subtitle={s.disliked.length ? "These never show up on Home or in For You" : undefined}>
        {s.disliked.length > 1 && <button className="glass-button" onClick={() => { s.forgive(); reco.rebuild(); s.toast("They can show up again", "success"); }}>Allow all again</button>}
      </PageHeader>
      {s.disliked.length ? <Grid min={s.settings.cardSize}>{s.disliked.map((w) => <WallCard key={w.id} w={w} allowable />)}</Grid>
        : <Empty icon="thumbsDown" title="Nothing here" text="Wallpapers you mark as Not for me land here, so you can bring one back." />}
    </div>
  );
}
