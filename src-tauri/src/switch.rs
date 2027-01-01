//! Changes the wallpaper by itself to one of your favorites, every so often by the PC's own clock.
//! What's missed while the PC was off or asleep adds up to one change, and the next is a full
//! interval later. The one that's next is downloaded ahead, so a change is instant (and works
//! while the internet isn't up yet after a start).

use crate::{wallhaven::Wallhaven, wallpaper};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::hash::{BuildHasher, Hasher};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};
use tauri::{AppHandle, Emitter, Manager};

/// Downloads and changes under way: closing waits for them.
pub static BUSY: AtomicUsize = AtomicUsize::new(0);
pub struct Busy;
impl Busy {
    pub fn new() -> Self {
        BUSY.fetch_add(1, Ordering::SeqCst);
        Busy
    }
}
impl Drop for Busy {
    fn drop(&mut self) {
        BUSY.fetch_sub(1, Ordering::SeqCst);
    }
}

/// How often it looks at the clock. The clock, not a timer: timers stop while a PC sleeps.
const LOOK: Duration = Duration::from_secs(15);
/// Files kept besides the current and the next one, for changes without internet.
const KEEP: usize = 4;

/// What it needs from the app's saved file.
#[derive(Clone, Default, Debug, PartialEq)]
pub struct Config {
    on: bool,
    every: i64,
    to_tray: bool,
    favorites: Vec<(String, String)>,
    downloads: HashMap<String, PathBuf>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct Saved {
    settings: Settings,
    marks: HashMap<String, Mark>,
    downloads: Vec<Download>,
}
#[derive(Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Settings {
    auto_switch: Auto,
    close_to_tray: bool,
}
impl Default for Settings {
    fn default() -> Self {
        Settings { auto_switch: Auto::default(), close_to_tray: true }
    }
}
#[derive(Deserialize)]
#[serde(default)]
struct Auto {
    on: bool,
    n: f64,
    unit: String,
}
impl Default for Auto {
    fn default() -> Self {
        Auto { on: false, n: 1.0, unit: "days".into() }
    }
}
#[derive(Deserialize)]
struct Mark {
    s: String,
    w: Option<Wall>,
}
#[derive(Deserialize)]
struct Wall {
    id: String,
    path: String,
}
#[derive(Deserialize)]
struct Download {
    w: Wall,
    path: PathBuf,
}

impl Config {
    fn read(text: &str) -> Option<Self> {
        let s: Saved = serde_json::from_str(text).ok()?;
        let auto = s.settings.auto_switch;
        let unit = match auto.unit.as_str() {
            "minutes" => 60_000.0,
            "hours" => 3_600_000.0,
            "weeks" => 604_800_000.0,
            _ => 86_400_000.0,
        };
        let mut favorites: Vec<_> = s.marks.into_values().filter(|m| m.s == "f").filter_map(|m| m.w).map(|w| (w.id, w.path)).collect();
        favorites.sort();
        Some(Config {
            on: auto.on,
            every: ((auto.n * unit) as i64).clamp(60_000, 3650 * 86_400_000),
            to_tray: s.settings.close_to_tray,
            favorites,
            downloads: s.downloads.into_iter().map(|d| (d.w.id, d.path)).collect(),
        })
    }
    fn ids(&self) -> Vec<String> {
        self.favorites.iter().map(|f| f.0.clone()).collect()
    }
}

/// Kept in its own file, so the window and the clock never write over each other.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct State {
    on: bool,
    /// When the wallpaper last changed (milliseconds, the PC's clock).
    last: i64,
    current: Option<String>,
    next: Option<String>,
    /// Shown this round. Everything comes by once before anything repeats.
    shown: Vec<String>,
}

#[derive(Clone, Serialize)]
pub struct Status {
    current: Option<String>,
    /// When it changes next (None: off).
    next_at: Option<i64>,
    error: Option<String>,
}

pub struct Switcher {
    file: PathBuf,
    /// Its own downloads (yours stay where you saved them).
    dir: PathBuf,
    config: Mutex<Config>,
    state: Mutex<State>,
    error: Mutex<Option<String>>,
    /// One change at a time.
    turn: tokio::sync::Mutex<()>,
}

fn now() -> i64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

#[derive(Debug, PartialEq)]
enum Due {
    No,
    Yes,
    ClockMovedBack,
}

/// However many intervals went by, it's one change: the next counts from when that one happens.
fn due(now: i64, last: i64, every: i64) -> Due {
    if last > now {
        Due::ClockMovedBack
    } else if now - last >= every {
        Due::Yes
    } else {
        Due::No
    }
}

/// Shuffled: the ones not shown this round first, and never the one that's on already. Also says
/// whether the round is over (all were shown).
fn order(ids: &[String], shown: &[String], current: Option<&str>) -> (Vec<String>, bool) {
    let random = std::collections::hash_map::RandomState::new();
    let mut all: Vec<(bool, u64, &String)> = ids
        .iter()
        .filter(|id| Some(id.as_str()) != current)
        .map(|id| {
            let mut h = random.build_hasher();
            h.write(id.as_bytes());
            (shown.contains(id), h.finish(), id)
        })
        .collect();
    all.sort();
    let over = all.first().is_some_and(|f| f.0);
    (all.into_iter().map(|a| a.2.clone()).collect(), over)
}

impl Switcher {
    pub fn new(data: &Path) -> Self {
        let file = data.join("switch.json");
        let state = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let config = std::fs::read_to_string(data.join("wallreco.json")).ok().and_then(|t| Config::read(&t)).or_else(|| Config::read("{}")).unwrap_or_default();
        Switcher { file, dir: data.join("switch"), config: Mutex::new(config), state: Mutex::new(state), error: Mutex::new(None), turn: Default::default() }
    }

    /// The app saved its settings, favorites and downloads.
    pub fn saved(&self, text: &str) {
        if let Some(c) = Config::read(text) {
            *self.config.lock().unwrap() = c;
            self.began();
        }
    }

    pub fn to_tray(&self) -> bool {
        self.config.lock().unwrap().to_tray
    }

    /// Turned on just now: the first change is one interval from here.
    fn began(&self) {
        let on = self.config.lock().unwrap().on;
        self.change(|s| {
            if on && (!s.on || s.last == 0) {
                s.last = now();
            }
            s.on = on;
        });
    }

    fn change(&self, f: impl FnOnce(&mut State)) {
        let mut s = self.state.lock().unwrap();
        let before = serde_json::to_vec(&*s).unwrap_or_default();
        f(&mut s);
        let after = serde_json::to_vec(&*s).unwrap_or_default();
        if after != before {
            let tmp = self.file.with_extension("json.tmp");
            let _ = std::fs::write(&tmp, after).and_then(|_| std::fs::rename(&tmp, &self.file));
        }
    }

    pub fn status(&self) -> Status {
        let (on, every) = {
            let c = self.config.lock().unwrap();
            (c.on, c.every)
        };
        let s = self.state.lock().unwrap();
        Status { current: s.current.clone(), next_at: on.then(|| s.last + every), error: self.error.lock().unwrap().clone() }
    }

    /// This one's on the desktop now, by hand or by the clock. Either way it stays a full interval.
    pub fn set(&self, id: &str) {
        self.change(|s| {
            s.last = now();
            s.current = Some(id.into());
            if s.next.as_deref() == Some(id) {
                s.next = None;
            }
            s.shown.retain(|x| x != id);
            s.shown.push(id.into());
        });
    }

    /// Where a wallpaper already is on this PC.
    fn local(&self, c: &Config, id: &str) -> Option<PathBuf> {
        let name = c.favorites.iter().find(|f| f.0 == id)?.1.rsplit('/').next().filter(|n| n.starts_with("wallhaven-"));
        c.downloads.get(id).cloned().into_iter().chain(name.map(|n| self.dir.join(n))).find(|p| p.is_file())
    }

    async fn file(&self, web: &Wallhaven, c: &Config, id: &str) -> Result<PathBuf, String> {
        if let Some(p) = self.local(c, id) {
            return Ok(p);
        }
        let url = &c.favorites.iter().find(|f| f.0 == id).ok_or("It isn't a favorite any more.")?.1;
        web.download(url, &self.dir, |_, _| {}).await
    }

    /// Changes it now. Ok(false): there's nothing to change to.
    async fn go(&self, web: &Wallhaven, apply: impl Fn(&Path) -> Result<(), String> + Send + 'static) -> Result<bool, String> {
        let _turn = self.turn.lock().await;
        let _busy = Busy::new();
        let c = self.config.lock().unwrap().clone();
        let s = self.state.lock().unwrap().clone();
        let (mut list, over) = order(&c.ids(), &s.shown, s.current.as_deref());
        if list.is_empty() {
            return Ok(false);
        }
        if let Some(i) = s.next.and_then(|n| list.iter().position(|id| *id == n)) {
            let next = list.remove(i);
            list.insert(0, next);
        }
        let mut found = Err(String::new());
        for id in list.iter().take(3) {
            found = self.file(web, &c, id).await.map(|p| (id.clone(), p));
            if found.is_ok() {
                break;
            }
        }
        // No internet: any favorite that's already here.
        if found.is_err() {
            if let Some(f) = list.iter().find_map(|id| Some((id.clone(), self.local(&c, id)?))) {
                found = Ok(f);
            }
        }
        let (id, path) = found?;
        tauri::async_runtime::spawn_blocking(move || apply(&path)).await.map_err(|e| e.to_string())??;
        if over {
            self.change(|s| s.shown.clear());
        }
        self.set(&id);
        Ok(true)
    }

    /// Gets the next one ready, and clears out old files.
    async fn prepare(&self, web: &Wallhaven) -> Result<(), String> {
        let _turn = self.turn.lock().await;
        let c = self.config.lock().unwrap().clone();
        let s = self.state.lock().unwrap().clone();
        let ids = c.ids();
        let picked = s.next.filter(|n| ids.contains(n) && s.current.as_ref() != Some(n));
        if picked.as_ref().is_some_and(|n| self.local(&c, n).is_some()) {
            return Ok(());
        }
        let Some(next) = picked.or_else(|| order(&ids, &s.shown, s.current.as_deref()).0.into_iter().next()) else { return Ok(()) };
        let _busy = Busy::new();
        let got = self.file(web, &c, &next).await;
        // Failed: another one next time, in case this one is gone from Wallhaven.
        self.change(|s| s.next = got.is_ok().then(|| next.clone()));
        got?;
        self.tidy(&[s.current.as_deref(), Some(&next)]);
        Ok(())
    }

    fn tidy(&self, needed: &[Option<&str>]) {
        let Ok(files) = std::fs::read_dir(&self.dir) else { return };
        let mut old: Vec<(SystemTime, PathBuf)> = files
            .flatten()
            .filter(|f| !needed.iter().flatten().any(|id| f.file_name().to_string_lossy().starts_with(&format!("wallhaven-{id}."))))
            .filter_map(|f| Some((f.metadata().ok()?.modified().ok()?, f.path())))
            .collect();
        old.sort_by(|a, b| b.0.cmp(&a.0));
        for (_, p) in old.into_iter().skip(KEEP) {
            let _ = std::fs::remove_file(p);
        }
    }
}

/// Changes it now, and tells the window if there is one.
pub async fn change(app: &AppHandle) -> Result<bool, String> {
    let s = app.state::<Switcher>();
    let r = s.go(&app.state::<Wallhaven>(), wallpaper::set).await;
    *s.error.lock().unwrap() = r.as_ref().err().cloned();
    tell(app);
    r
}

pub fn tell(app: &AppHandle) {
    let _ = app.emit("switched", app.state::<Switcher>().status());
}

struct Retry {
    wait: u64,
    at: Instant,
}
impl Retry {
    fn new() -> Self {
        Retry { wait: 60, at: Instant::now() }
    }
    fn now(&self) -> bool {
        Instant::now() >= self.at
    }
    fn went(&mut self, well: bool) {
        if well {
            *self = Self::new();
        } else {
            self.at = Instant::now() + Duration::from_secs(self.wait);
            self.wait = (self.wait * 2).min(1800);
        }
    }
}

pub fn watch(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let s = app.state::<Switcher>();
        s.began();
        // After something fails: a minute, then twice as long each time, up to half an hour. Getting the
        // next one ready waits on its own, so it never holds up a change that's due.
        let (mut change_retry, mut ready_retry) = (Retry::new(), Retry::new());
        loop {
            let (on, every) = {
                let c = s.config.lock().unwrap();
                (c.on, c.every)
            };
            if on {
                let last = s.state.lock().unwrap().last;
                let changed = match due(now(), last, every) {
                    Due::ClockMovedBack => Some(Ok(false)),
                    Due::Yes if change_retry.now() => Some(change(&app).await),
                    _ => None,
                };
                if let Some(changed) = changed {
                    change_retry.went(changed.is_ok());
                    // The clock moved, or there's only the one that's on already: a new interval from here.
                    if changed == Ok(false) {
                        s.change(|s| s.last = now());
                        tell(&app);
                    }
                }
                if ready_retry.now() {
                    ready_retry.went(s.prepare(&app.state::<Wallhaven>()).await.is_ok());
                }
            }
            tokio::time::sleep(LOOK).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    const DAY: i64 = 86_400_000;

    #[test]
    fn however_long_it_was_off_its_one_change() {
        let mut last = 100 * DAY;
        assert_eq!(due(last + DAY - 1, last, DAY), Due::No);
        // Off for ten days, with a change every day.
        let boot = last + 10 * DAY + 5000;
        assert_eq!(due(boot, last, DAY), Due::Yes);
        last = boot;
        assert!((1..DAY / 15_000).all(|i| due(boot + i * 15_000, last, DAY) == Due::No));
        assert_eq!(due(boot + DAY, last, DAY), Due::Yes);
        assert_eq!(due(boot - DAY, last, DAY), Due::ClockMovedBack);
    }

    #[test]
    fn reads_the_apps_file() {
        let c = Config::read(r#"{"settings":{"ratio":"16x9","autoSwitch":{"on":true,"n":2,"unit":"hours"}},"marks":{"b":{"s":"f","at":1,"w":{"id":"b","path":"u"}},"c":{"s":"n","at":1,"w":{"id":"c","path":"u"}},"d":{"s":"","at":3}},"downloads":[{"w":{"id":"b","path":"u"},"path":"/x","at":1}]}"#).unwrap();
        assert!(c.on && c.to_tray && c.every == 7_200_000 && c.ids() == ["b"] && c.downloads.len() == 1);
        let none = Config::read("{}").unwrap();
        assert!(!none.on && none.to_tray && none.every == DAY);
        assert!(!Config::read(r#"{"settings":{"closeToTray":false}}"#).unwrap().to_tray);
    }

    /// Every favorite comes by before one repeats, and never the same twice in a row.
    #[tokio::test]
    async fn rounds() {
        let data = std::env::temp_dir().join(format!("wallreco-switch-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        std::fs::create_dir_all(data.join("switch")).unwrap();
        let ids = ["a1", "b2", "c3", "d4"];
        let marks: Vec<String> = ids
            .iter()
            .map(|i| {
                std::fs::write(data.join(format!("switch/wallhaven-{i}.jpg")), "x").unwrap();
                format!(r#""{i}":{{"s":"f","at":1,"w":{{"id":"{i}","path":"https://w.wallhaven.cc/full/x/wallhaven-{i}.jpg"}}}}"#)
            })
            .collect();
        std::fs::write(data.join("wallreco.json"), format!(r#"{{"settings":{{"autoSwitch":{{"on":true,"n":1,"unit":"days"}}}},"marks":{{{}}}}}"#, marks.join(","))).unwrap();
        let (s, web) = (Switcher::new(&data), Wallhaven::new());
        s.began();
        let mut seen: Vec<String> = vec![];
        for _ in 0..12 {
            s.prepare(&web).await.unwrap();
            let next = s.state.lock().unwrap().next.clone();
            assert!(s.go(&web, |_| Ok(())).await.unwrap());
            let on = s.status().current.unwrap();
            assert_eq!(Some(&on), next.as_ref());
            assert_ne!(seen.last(), Some(&on));
            seen.push(on);
        }
        for round in seen.chunks(4) {
            assert_eq!(round.iter().collect::<HashSet<_>>().len(), 4, "{seen:?}");
        }
        // A desktop that can't be set: said, and nothing recorded.
        let before = s.status().current;
        assert!(s.go(&web, |_| Err("no".into())).await.is_err());
        assert_eq!(s.status().current, before);
        // Remembered after a restart.
        assert_eq!(Switcher::new(&data).status().current, before);
        std::fs::remove_dir_all(data).unwrap();
    }
}
