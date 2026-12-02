use serde::Serialize;

/// Normalised run state used by the UI.
/// "passed" | "failed" | "running" | "canceled" | "skipped" | "manual"
pub type State = &'static str;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct HistoryItem {
    pub status: State,
    pub url: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Branch {
    pub name: String,
    pub status: State,
    pub commit_message: String,
    pub stage: Option<String>,
    pub duration_secs: Option<i64>,
    pub updated_at: String,
    pub url: String,
    /// Oldest first, up to 5 entries.
    pub history: Vec<HistoryItem>,
    pub trigger: Option<Trigger>,
}

/// Who started the latest pipeline on a branch, and how.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Trigger {
    /// GitHub login / GitLab username; None for scheduled runs without a user.
    pub username: Option<String>,
    /// Full name when the provider gives one.
    pub name: Option<String>,
    /// "pushed" | "merged" | "scheduled" | "manual" | "PR" | "API" | "triggered"
    pub action: &'static str,
    pub short_sha: String,
    pub is_me: bool,
}

pub fn short_sha(sha: &str) -> String {
    sha.chars().take(7).collect()
}

pub fn same_user(a: Option<&str>, me: Option<&str>) -> bool {
    matches!((a, me), (Some(a), Some(m)) if a.eq_ignore_ascii_case(m))
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Repo {
    pub id: String,
    pub name: String,
    pub provider: &'static str,
    pub account_id: String,
    pub account_label: String,
    pub web_url: String,
    pub default_branch: Option<String>,
    pub branches: Vec<Branch>,
}

#[derive(Default, Debug)]
pub struct ProviderResult {
    pub repos: Vec<Repo>,
    pub rate_limited: bool,
    pub runs_7d: u32,
    pub passed_7d: u32,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FetchResult {
    pub repos: Vec<Repo>,
    pub success_rate_7d: Option<f64>,
    pub runs_7d: u32,
    pub errors: Vec<String>,
    pub rate_limited: bool,
    pub fetched_at: String,
}

/// Combine several runs of the same commit into one state.
pub fn combine(states: &[State]) -> State {
    if states.iter().any(|s| *s == "running") {
        "running"
    } else if states.iter().any(|s| *s == "failed") {
        "failed"
    } else if states.iter().any(|s| *s == "passed") {
        "passed"
    } else if states.iter().any(|s| *s == "canceled") {
        "canceled"
    } else if states.iter().any(|s| *s == "manual") {
        "manual"
    } else {
        "skipped"
    }
}

pub fn first_line(s: &str) -> String {
    s.lines().next().unwrap_or("").trim().to_string()
}

fn parse(ts: &str) -> Option<time::OffsetDateTime> {
    time::OffsetDateTime::parse(ts, &time::format_description::well_known::Rfc3339).ok()
}

pub fn now_rfc3339() -> String {
    time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_default()
}

pub fn within_7d(ts: &str) -> bool {
    parse(ts)
        .map(|t| (time::OffsetDateTime::now_utc() - t).whole_days() < 7)
        .unwrap_or(false)
}

pub fn secs_between(a: &str, b: &str) -> Option<i64> {
    let d = (parse(b)? - parse(a)?).whole_seconds();
    (d >= 0).then_some(d)
}

pub const MAX_BRANCHES: usize = 6;
pub const HISTORY: usize = 5;

/// One configured account, as sent by the UI.
#[derive(serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub label: String,
    pub provider: String,
    pub base_url: Option<String>,
    /// Repos the user picked to watch. Nothing is fetched for an account without picks.
    #[serde(default)]
    pub repos: Vec<WatchedRepo>,
}

#[derive(serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WatchedRepo {
    /// GitHub: owner/name. GitLab: numeric project id.
    pub id: String,
    pub name: String,
    pub web_url: String,
    pub default_branch: Option<String>,
}

/// One entry in the repo picker.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RepoInfo {
    pub id: String,
    pub name: String,
    pub group: String,
    pub web_url: String,
    pub default_branch: Option<String>,
    pub last_activity: Option<String>,
}

pub fn group_of(full: &str) -> String {
    full.rsplit_once('/').map(|(g, _)| g.to_string()).unwrap_or_default()
}

/// Upper bound on repos listed in the picker (5 pages of 100).
pub const MAX_LIST_PAGES: u32 = 5;
