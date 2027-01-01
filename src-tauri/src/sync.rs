//! Favorites on every PC, through your own GitHub account: one secret gist that this app reads and
//! writes. Signing in uses GitHub's device flow (a code you type on github.com), so the app never sees
//! your password, and it may only touch gists. What goes in the gist is merged in src/core/sync.ts.

use crate::secure;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// WallReco's sign-in app on GitHub. Not a secret: it only says which app is asking.
const CLIENT_ID: &str = "Ov23liR5TX9Z9jbCq15K";
const FILE: &str = "wallreco-sync.json";
const NAME: &str = "WallReco favorites (kept in sync by the app)";

pub struct Sync {
    http: reqwest::Client,
    path: PathBuf,
}

#[derive(Clone, Serialize, Deserialize)]
struct Account {
    token: String,
    login: String,
    gist: Option<String>,
}

#[derive(Serialize)]
pub struct Code {
    code: String,
    url: String,
    device: String,
    interval: u64,
}

const OFFLINE: &str = "Couldn't reach GitHub. Check your internet connection.";
pub const SIGNED_OUT: &str = "GitHub signed this PC out. Sign in again to keep syncing.";

async fn body(r: reqwest::Response) -> Result<Value, String> {
    let status = r.status().as_u16();
    match status {
        200..=299 => r.json().await.map_err(|_| "GitHub sent an answer the app can't read.".into()),
        401 => Err(SIGNED_OUT.into()),
        403 | 429 => Err("GitHub wants a break. Syncing continues in a while.".into()),
        404 => Err("missing".into()),
        s => Err(format!("GitHub had a problem (error {s}).")),
    }
}

impl Sync {
    pub fn new(data: &Path) -> Self {
        let http = reqwest::Client::builder().user_agent("WallReco").https_only(true).timeout(Duration::from_secs(30)).build().expect("HTTP client");
        Self { http, path: data.join("github.bin") }
    }

    async fn account(&self) -> Option<Account> {
        let path = self.path.clone();
        let text = tauri::async_runtime::spawn_blocking(move || secure::load(&path)).await.ok()??;
        serde_json::from_str(&text).ok()
    }

    async fn keep(&self, account: Option<Account>) -> Result<(), String> {
        let path = self.path.clone();
        let text = account.map(|a| serde_json::to_string(&a).unwrap());
        tauri::async_runtime::spawn_blocking(move || secure::store(&path, text.as_deref())).await.map_err(|e| e.to_string())?
    }

    /// Who's signed in.
    pub async fn who(&self) -> Option<String> {
        self.account().await.map(|a| a.login)
    }

    pub async fn sign_out(&self) -> Result<(), String> {
        self.keep(None).await
    }

    async fn login_call(&self, path: &str, form: &[(&str, &str)]) -> Result<Value, String> {
        let r = self.http.post(format!("https://github.com/login/{path}")).header("Accept", "application/json").form(form).send().await.map_err(|_| OFFLINE)?;
        r.json().await.map_err(|_| "GitHub sent an answer the app can't read.".into())
    }

    /// A code to type at github.com/login/device.
    pub async fn start(&self) -> Result<Code, String> {
        let v = self.login_call("device/code", &[("client_id", CLIENT_ID), ("scope", "gist")]).await?;
        let text = |k: &str| v[k].as_str().map(String::from);
        match (text("user_code"), text("device_code")) {
            (Some(code), Some(device)) => Ok(Code { code, device, url: "https://github.com/login/device".into(), interval: v["interval"].as_u64().unwrap_or(5) }),
            _ => Err(format!("GitHub didn't start the sign-in ({}).", v["error"].as_str().unwrap_or("no code"))),
        }
    }

    /// Whether the code has been typed: None while waiting, then who signed in.
    pub async fn finish(&self, device: &str) -> Result<Option<String>, String> {
        let form = [("client_id", CLIENT_ID), ("device_code", device), ("grant_type", "urn:ietf:params:oauth:grant-type:device_code")];
        let v = self.login_call("oauth/access_token", &form).await?;
        if let Some(token) = v["access_token"].as_str() {
            let user = body(self.http.get("https://api.github.com/user").bearer_auth(token).send().await.map_err(|_| OFFLINE)?).await?;
            let login = user["login"].as_str().unwrap_or("GitHub").to_string();
            self.keep(Some(Account { token: token.into(), login: login.clone(), gist: None })).await?;
            return Ok(Some(login));
        }
        match v["error"].as_str() {
            Some("authorization_pending" | "slow_down") => Ok(None),
            Some("expired_token") => Err("The code ran out. Start again for a new one.".into()),
            Some("access_denied") => Err("The sign-in was cancelled on GitHub.".into()),
            e => Err(format!("GitHub didn't finish the sign-in ({}).", e.unwrap_or("unknown"))),
        }
    }

    async fn call(&self, a: &Account, method: reqwest::Method, path: &str, data: Option<Value>) -> Result<Value, String> {
        let mut r = self.http.request(method, format!("https://api.github.com{path}")).bearer_auth(&a.token).header("Accept", "application/vnd.github+json").header("X-GitHub-Api-Version", "2022-11-28");
        if let Some(d) = data {
            r = r.json(&d);
        }
        body(r.send().await.map_err(|_| OFFLINE)?).await
    }

    /// This account's WallReco gist, found or made. The oldest one wins if two PCs made one at once.
    async fn gist(&self, a: &mut Account) -> Result<String, String> {
        if let Some(id) = &a.gist {
            return Ok(id.clone());
        }
        let mut found = None;
        for page in 1..=10 {
            let list = self.call(a, reqwest::Method::GET, &format!("/gists?per_page=100&page={page}"), None).await?;
            let list = list.as_array().cloned().unwrap_or_default();
            for g in &list {
                if !g["files"][FILE].is_null() {
                    found = g["id"].as_str().map(String::from);
                }
            }
            if list.len() < 100 {
                break;
            }
        }
        let id = match found {
            Some(id) => id,
            None => {
                let made = self.call(a, reqwest::Method::POST, "/gists", Some(json!({ "description": NAME, "public": false, "files": { FILE: { "content": "{}" } } }))).await?;
                made["id"].as_str().ok_or("GitHub didn't make the gist.")?.to_string()
            }
        };
        a.gist = Some(id.clone());
        self.keep(Some(a.clone())).await?;
        Ok(id)
    }

    pub async fn pull(&self) -> Result<String, String> {
        let mut a = self.account().await.ok_or(SIGNED_OUT)?;
        for _ in 0..2 {
            let id = self.gist(&mut a).await?;
            match self.call(&a, reqwest::Method::GET, &format!("/gists/{id}"), None).await {
                // Deleted on GitHub: make a new one.
                Err(e) if e == "missing" => a.gist = None,
                Err(e) => return Err(e),
                Ok(g) => {
                    let f = &g["files"][FILE];
                    if f["truncated"].as_bool() == Some(true) {
                        let raw = f["raw_url"].as_str().filter(|u| u.starts_with("https://gist.githubusercontent.com/")).ok_or("GitHub sent an answer the app can't read.")?;
                        let r = self.http.get(raw).send().await.map_err(|_| OFFLINE)?;
                        if !r.status().is_success() {
                            return Err("Couldn't read the synced favorites from GitHub.".into());
                        }
                        return r.text().await.map_err(|_| OFFLINE.into());
                    }
                    return Ok(f["content"].as_str().unwrap_or("{}").to_string());
                }
            }
        }
        Err("Couldn't find the synced favorites on GitHub.".into())
    }

    pub async fn push(&self, data: &str) -> Result<(), String> {
        let mut a = self.account().await.ok_or(SIGNED_OUT)?;
        let id = self.gist(&mut a).await?;
        self.call(&a, reqwest::Method::PATCH, &format!("/gists/{id}"), Some(json!({ "files": { FILE: { "content": data } } }))).await.map(|_| ())
    }
}
