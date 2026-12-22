//! Wallhaven's API v1 (https://wallhaven.cc/help/api). No key: only SFW wallpapers.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;
use tokio::sync::Mutex;

const API: &str = "https://wallhaven.cc/api/v1";
const IMAGE_HOST: &str = "w.wallhaven.cc";
const PREVIEW_HOST: &str = "th.wallhaven.cc";
/// Wallhaven allows 45 calls a minute; stay a little under.
const CALLS: usize = 42;
/// For You learning about wallpapers stops here, so what you click never waits for it.
const BACKGROUND_CALLS: usize = 32;
const WINDOW: Duration = Duration::from_secs(60);

pub struct Wallhaven {
    http: reqwest::Client,
    api: String,
    calls: Mutex<VecDeque<Instant>>,
}

fn network(e: reqwest::Error) -> String {
    if e.is_timeout() {
        "Wallhaven took too long to answer.".into()
    } else {
        "Couldn't reach Wallhaven. Check your internet connection.".into()
    }
}

/// "wallhaven-abc123.jpg" from the image's address; nothing that could leave the folder.
fn file_name(url: &reqwest::Url) -> Option<String> {
    let name = url.path_segments()?.next_back()?;
    let ok = name.starts_with("wallhaven-")
        && name.len() < 80
        && !name.contains("..")
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.');
    ok.then(|| name.to_string())
}

impl Wallhaven {
    pub fn new() -> Self {
        Self::with_api(API)
    }

    fn with_api(api: &str) -> Self {
        let http = reqwest::Client::builder()
            .user_agent(concat!("WallReco/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(15))
            .read_timeout(Duration::from_secs(30))
            .build()
            .expect("HTTP client");
        Self { http, api: api.into(), calls: Mutex::new(VecDeque::new()) }
    }

    /// Waits until another call fits in the minute.
    async fn turn(&self, background: bool) {
        let most = if background { BACKGROUND_CALLS } else { CALLS };
        loop {
            let wait = {
                let mut calls = self.calls.lock().await;
                let now = Instant::now();
                while calls.front().is_some_and(|t| now.duration_since(*t) >= WINDOW) {
                    calls.pop_front();
                }
                if calls.len() < most {
                    calls.push_back(now);
                    return;
                }
                // (Enough of the oldest calls have to age out to be under the line again.)
                WINDOW - now.duration_since(calls[calls.len() - most])
            };
            tokio::time::sleep(wait).await;
        }
    }

    pub async fn get(&self, path: &str, query: &[(String, String)], background: bool) -> Result<serde_json::Value, String> {
        let allowed = path == "/search"
            || path.strip_prefix("/w/").is_some_and(|id| !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric()));
        if !allowed {
            return Err("Unknown Wallhaven address".into());
        }
        for attempt in 0..2 {
            self.turn(background).await;
            let r = self.http.get(format!("{}{path}", self.api)).query(query).send().await.map_err(network)?;
            match r.status().as_u16() {
                200 => return r.json().await.map_err(|_| "Wallhaven sent an answer the app can't read.".to_string()),
                429 if attempt == 0 => tokio::time::sleep(Duration::from_secs(8)).await,
                429 => return Err("Too many requests to Wallhaven. Wait a minute and try again.".into()),
                401 => return Err("Wallhaven doesn't show this wallpaper without an account.".into()),
                404 => return Err("This wallpaper isn't on Wallhaven any more.".into()),
                s => return Err(format!("Wallhaven had a problem (error {s}). Try again in a bit.")),
            }
        }
        unreachable!()
    }

    /// Preview pictures, a few at a time (these don't count towards the 45 calls). Ones that fail are left out.
    pub async fn previews(&self, items: Vec<(i64, String)>) -> Vec<(i64, Vec<u8>)> {
        let mut left = items.into_iter().filter(|(_, u)| reqwest::Url::parse(u).is_ok_and(|u| u.scheme() == "https" && u.host_str() == Some(PREVIEW_HOST)));
        let mut running = tokio::task::JoinSet::new();
        let mut out = vec![];
        loop {
            while running.len() < 8 {
                let Some((id, url)) = left.next() else { break };
                let http = self.http.clone();
                running.spawn(async move {
                    let r = http.get(url).send().await.ok()?.error_for_status().ok()?;
                    Some((id, r.bytes().await.ok()?.to_vec()))
                });
            }
            match running.join_next().await {
                Some(done) => out.extend(done.ok().flatten()),
                None => return out,
            }
        }
    }

    pub async fn download(&self, url: &str, dir: &Path, progress: impl Fn(u64, u64)) -> Result<PathBuf, String> {
        let url = reqwest::Url::parse(url).map_err(|_| "Bad image address".to_string())?;
        if url.scheme() != "https" || url.host_str() != Some(IMAGE_HOST) {
            return Err("That image isn't on Wallhaven".into());
        }
        self.save(url, dir, progress).await
    }

    async fn save(&self, url: reqwest::Url, dir: &Path, progress: impl Fn(u64, u64)) -> Result<PathBuf, String> {
        let name = file_name(&url).ok_or("Bad image address")?;
        let path = dir.join(&name);
        // Only finished downloads carry the final name.
        if path.is_file() {
            return Ok(path);
        }
        tokio::fs::create_dir_all(dir).await.map_err(|e| format!("Couldn't create {}: {e}", dir.display()))?;
        let mut r = self.http.get(url).send().await.map_err(network)?;
        if !r.status().is_success() {
            return Err(format!("The download failed (error {}).", r.status().as_u16()));
        }
        let total = r.content_length().unwrap_or(0);
        let part = dir.join(format!("{name}.part"));
        let result = async {
            let mut file = tokio::fs::File::create(&part).await.map_err(|e| format!("Couldn't save the file: {e}"))?;
            let (mut got, mut told) = (0u64, Instant::now());
            while let Some(chunk) = r.chunk().await.map_err(network)? {
                file.write_all(&chunk).await.map_err(|e| format!("Couldn't save the file: {e}"))?;
                got += chunk.len() as u64;
                if told.elapsed() > Duration::from_millis(100) {
                    told = Instant::now();
                    progress(got, total);
                }
            }
            file.flush().await.map_err(|e| format!("Couldn't save the file: {e}"))?;
            if total > 0 && got != total {
                return Err("The download was cut off. Try again.".to_string());
            }
            drop(file);
            tokio::fs::rename(&part, &path).await.map_err(|e| format!("Couldn't save the file: {e}"))
        }
        .await;
        if result.is_err() {
            let _ = tokio::fs::remove_file(&part).await;
        }
        result.map(|_| path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncReadExt;

    /// Answers each connection with the next canned response; returns the address and the requests.
    async fn server(answers: Vec<&'static str>) -> (String, std::sync::Arc<Mutex<Vec<String>>>) {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = format!("http://{}", l.local_addr().unwrap());
        let seen = std::sync::Arc::new(Mutex::new(vec![]));
        let log = seen.clone();
        tokio::spawn(async move {
            for a in answers {
                let (mut s, _) = l.accept().await.unwrap();
                let mut buf = vec![0; 4096];
                let n = s.read(&mut buf).await.unwrap();
                log.lock().await.push(String::from_utf8_lossy(&buf[..n]).lines().next().unwrap().to_string());
                s.write_all(a.as_bytes()).await.unwrap();
            }
        });
        (addr, seen)
    }

    #[tokio::test]
    async fn search_sends_the_query_and_reads_json() {
        let (addr, seen) = server(vec!["HTTP/1.1 200 OK\r\ncontent-length: 11\r\nconnection: close\r\n\r\n{\"data\":[]}"]).await;
        let w = Wallhaven::with_api(&addr);
        let v = w.get("/search", &[("atleast".into(), "3840x2160".into()), ("q".into(), "+a b".into())], false).await.unwrap();
        assert!(v["data"].as_array().unwrap().is_empty());
        assert_eq!(seen.lock().await[0], "GET /search?atleast=3840x2160&q=%2Ba+b HTTP/1.1");
    }

    #[tokio::test]
    async fn only_known_addresses() {
        let w = Wallhaven::with_api("http://127.0.0.1:1");
        assert!(w.get("/settings", &[], false).await.is_err());
        assert!(w.get("/w/../settings", &[], false).await.is_err());
        let d = std::env::temp_dir();
        assert!(w.download("https://example.com/wallhaven-a.jpg", &d, |_, _| {}).await.is_err());
        assert!(w.download("http://w.wallhaven.cc/full/ab/wallhaven-a.jpg", &d, |_, _| {}).await.is_err());
    }

    #[test]
    fn names_stay_in_the_folder() {
        let n = |u: &str| file_name(&reqwest::Url::parse(u).unwrap());
        assert_eq!(n("https://w.wallhaven.cc/full/94/wallhaven-94x38z.jpg").as_deref(), Some("wallhaven-94x38z.jpg"));
        assert_eq!(n("https://w.wallhaven.cc/full/94/wallhaven-..%2F..%2Fx.jpg"), None);
        assert_eq!(n("https://w.wallhaven.cc/evil.sh"), None);
    }

    #[tokio::test]
    async fn saves_whole_files_and_drops_cut_off_ones() {
        let (addr, _) = server(vec![
            "HTTP/1.1 200 OK\r\ncontent-length: 5\r\nconnection: close\r\n\r\nhello",
            "HTTP/1.1 200 OK\r\ncontent-length: 50\r\nconnection: close\r\n\r\nhello",
        ])
        .await;
        let dir = std::env::temp_dir().join(format!("wallreco-test-{}", std::process::id()));
        let w = Wallhaven::with_api(&addr);
        let u = |n: &str| reqwest::Url::parse(&format!("{addr}/full/ab/{n}")).unwrap();
        let p = w.save(u("wallhaven-good1.jpg"), &dir, |_, _| {}).await.unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "hello");
        // Already there: no second download.
        assert_eq!(w.save(u("wallhaven-good1.jpg"), &dir, |_, _| {}).await.unwrap(), p);
        assert!(w.save(u("wallhaven-cut1.jpg"), &dir, |_, _| {}).await.is_err());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn stays_under_the_limit() {
        let w = Wallhaven::with_api("http://127.0.0.1:1");
        for _ in 0..BACKGROUND_CALLS {
            w.turn(true).await;
        }
        // For You waits here; you don't.
        assert!(tokio::time::timeout(Duration::from_millis(200), w.turn(true)).await.is_err());
        for _ in BACKGROUND_CALLS..CALLS {
            w.turn(false).await;
        }
        assert!(tokio::time::timeout(Duration::from_millis(200), w.turn(false)).await.is_err());
    }
}
