//! Shared HTTP helper with ETag caching.
//! GitHub doesn't count `304 Not Modified` responses against the rate limit,
//! which is what makes 15-second refreshes affordable.

use serde::de::DeserializeOwned;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

struct Cached {
    etag: Option<String>,
    body: String,
}

fn cache() -> &'static Mutex<HashMap<String, Cached>> {
    static C: OnceLock<Mutex<HashMap<String, Cached>>> = OnceLock::new();
    C.get_or_init(Default::default)
}

pub enum Auth<'a> {
    GitHub(&'a str),
    GitLab(&'a str),
}

fn error_message(body: &str) -> String {
    serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| {
            v.get("message")
                .or_else(|| v.get("error"))
                .map(|m| m.as_str().map(String::from).unwrap_or_else(|| m.to_string()))
        })
        .unwrap_or_else(|| body.chars().take(120).collect())
}

/// GET a JSON resource. `immutable` resources (e.g. a commit by SHA) are served
/// straight from cache without a request once fetched.
pub async fn get_json<T: DeserializeOwned>(
    client: &reqwest::Client,
    auth: &Auth<'_>,
    url: &str,
    immutable: bool,
) -> Result<T, String> {
    let key = {
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        match auth {
            Auth::GitHub(t) | Auth::GitLab(t) => t.hash(&mut h),
        }
        format!("{:x}|{url}", h.finish())
    };
    let cached_etag = {
        let c = cache().lock().unwrap();
        match c.get(&key) {
            Some(hit) if immutable => {
                return serde_json::from_str(&hit.body).map_err(|e| e.to_string());
            }
            Some(hit) => hit.etag.clone(),
            None => None,
        }
    };

    let mut rb = client.get(url);
    rb = match auth {
        Auth::GitHub(t) => rb
            .bearer_auth(t)
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28"),
        Auth::GitLab(t) => rb.header("PRIVATE-TOKEN", *t),
    };
    if let Some(e) = &cached_etag {
        rb = rb.header("If-None-Match", e);
    }
    let resp = rb.send().await.map_err(|e| e.to_string())?;
    let status = resp.status();

    if status.as_u16() == 304 {
        let c = cache().lock().unwrap();
        if let Some(hit) = c.get(&key) {
            return serde_json::from_str(&hit.body).map_err(|e| e.to_string());
        }
    }
    let rate_limited = status.as_u16() == 429
        || (status.as_u16() == 403
            && resp
                .headers()
                .get("x-ratelimit-remaining")
                .and_then(|v| v.to_str().ok())
                == Some("0"));
    let etag = resp
        .headers()
        .get("etag")
        .and_then(|v| v.to_str().ok())
        .map(String::from);
    let body = resp.text().await.map_err(|e| e.to_string())?;

    if !status.is_success() {
        let msg = error_message(&body);
        if rate_limited || msg.to_lowercase().contains("rate limit") {
            return Err(format!("RATE_LIMIT {} {msg}", status.as_u16()));
        }
        return Err(format!("{} {msg}", status.as_u16()));
    }
    let parsed = serde_json::from_str(&body).map_err(|e| e.to_string())?;
    if etag.is_some() || immutable {
        let mut c = cache().lock().unwrap();
        if c.len() > 3000 {
            c.clear(); // keep memory bounded; entries are cheap to rebuild
        }
        c.insert(key, Cached { etag, body });
    }
    Ok(parsed)
}

pub fn is_rate_limit(e: &str) -> bool {
    e.starts_with("RATE_LIMIT")
}

/// 403/404 on a single repo usually just means CI isn't visible for it.
pub fn is_ignorable(e: &str) -> bool {
    !is_rate_limit(e) && (e.starts_with("403") || e.starts_with("404"))
}
