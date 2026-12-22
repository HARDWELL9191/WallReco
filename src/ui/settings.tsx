import { type ReactNode, useEffect, useState } from "react";
import { native } from "../core/native";
import { useStore } from "../core/store";
import { type MinRes, type Ratio, RATIOS } from "../core/wallhaven";
import { Group, PageHeader, Segmented } from "./components";
import { Select } from "./select";

export function SettingsPage() {
  const s = useStore();
  const [dir, setDir] = useState("");
  useEffect(() => { void native.defaultDir().then(setDir).catch(() => {}); }, []);
  const v = s.settings;
  return (
    <div className="page narrow">
      <PageHeader title="Settings" />
      <Group title="Wallpapers">
        <Row name="Aspect ratio" detail="Also changes from the filters on any page">
          <Select value={v.ratio} onChange={(e) => s.set("ratio", e.target.value as Ratio)} aria-label="Aspect ratio">{RATIOS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</Select>
        </Row>
        <Row name="Minimum size" detail="Nothing below 4K ever shows">
          <Segmented<MinRes> value={v.min} options={[{ value: "4K", label: "4K" }, { value: "5K", label: "5K" }, { value: "8K", label: "8K" }]} onChange={(x) => s.set("min", x)} />
        </Row>
        <Row name="Save to" detail={v.dir ?? dir}>
          <div className="row-line">
            {v.dir && <button className="glass-button" onClick={() => s.set("dir", null)}>Use default</button>}
            <button className="glass-button" onClick={async () => { const d = await native.pickFolder(); if (d) s.set("dir", d); }}>Choose folder</button>
          </div>
        </Row>
      </Group>
      <Group title="Appearance">
        <Row name="Theme"><Segmented value={v.theme} options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }, { value: "system", label: "System" }]} onChange={(x) => s.set("theme", x)} /></Row>
        <Row name="Card size"><Segmented value={v.cardSize} options={[{ value: 250, label: "Small" }, { value: 320, label: "Medium" }, { value: 420, label: "Large" }]} onChange={(x) => s.set("cardSize", x)} /></Row>
      </Group>
      <p className="footnote">WallReco {import.meta.env.VITE_APP_VERSION ?? "1.0.0"}. Wallpapers come from Wallhaven; only safe-for-work ones are shown. This app isn't made by Wallhaven.</p>
    </div>
  );
}

const Row = ({ name, detail, children }: { name: string; detail?: string; children: ReactNode }) => (
  <div className="toggle-row"><span className="toggle-text"><span>{name}</span>{detail && <small className="muted">{detail}</small>}</span>{children}</div>
);
