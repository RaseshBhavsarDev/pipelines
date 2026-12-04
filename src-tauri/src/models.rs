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
    /// Pipelines view: the last few pipelines on any branch, newest first.
    pub pipelines: Vec<Pipeline>,
}

/// One pipeline (GitHub workflow run / GitLab pipeline) with its stages in order.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Pipeline {
    pub id: String,
    /// "#2184"
    pub number: String,
    /// GitHub workflow name; None for GitLab.
    pub workflow: Option<String>,
    pub status: State,
    pub branch: String,
    pub commit_message: String,
    pub stages: Vec<Stage>,
    pub duration_secs: Option<i64>,
    pub updated_at: String,
    pub url: String,
    pub trigger: Option<Trigger>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Stage {
    pub name: String,
    /// passed | failed | running | pending | skipped | canceled | manual
    pub status: State,
    pub jobs: u32,
    /// Name of the first failing job, if any.
    pub failed_job: Option<String>,
    pub duration_secs: Option<i64>,
}

/// Status of a stage from the states of its jobs.
pub fn stage_state(states: &[State]) -> State {
    let any = |x: &str| states.iter().any(|s| *s == x);
    if any("failed") {
        "failed"
    } else if any("running") || (any("pending") && any("passed")) {
        "running"
    } else if any("pending") {
        "pending"
    } else if any("passed") {
        "passed"
    } else if any("canceled") {
        "canceled"
    } else if any("manual") {
        "manual"
    } else {
        "skipped"
    }
}

/// Stages for the Pipelines view are a small set of jobs grouped in first-seen order.
pub struct StageAcc {
    pub name: String,
    pub states: Vec<State>,
    pub failed_job: Option<String>,
    pub start: Option<String>,
    pub end: Option<String>,
}

impl StageAcc {
    pub fn finish(self) -> Stage {
        Stage {
            status: stage_state(&self.states),
            jobs: self.states.len() as u32,
            failed_job: self.failed_job,
            duration_secs: match (&self.start, &self.end) {
                (Some(a), Some(b)) => secs_between(a, b),
                _ => None,
            },
            name: self.name,
        }
    }
}

pub fn group_stages<I: IntoIterator<Item = (String, State, String, Option<String>, Option<String>)>>(jobs: I) -> Vec<Stage> {
    // (stage name, job state, job name, started_at, finished_at)
    let mut out: Vec<StageAcc> = vec![];
    for (stage, st, job, start, end) in jobs {
        let acc = match out.iter_mut().position(|a| a.name == stage) {
            Some(i) => &mut out[i],
            None => {
                out.push(StageAcc { name: stage, states: vec![], failed_job: None, start: None, end: None });
                out.last_mut().unwrap()
            }
        };
        if st == "failed" && acc.failed_job.is_none() {
            acc.failed_job = Some(job);
        }
        acc.states.push(st);
        if let Some(s) = start {
            if acc.start.as_ref().map_or(true, |x| &s < x) {
                acc.start = Some(s);
            }
        }
        if let Some(e) = end {
            if acc.end.as_ref().map_or(true, |x| &e > x) {
                acc.end = Some(e);
            }
        }
    }
    out.into_iter().map(StageAcc::finish).collect()
}

/// How many pipelines the Pipelines view shows per repo.
pub const PIPELINES_SHOWN: usize = 5;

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
    /// true when the UI shows the Pipelines view (fetch pipelines with stages instead of branches).
    #[serde(default)]
    pub pipelines_view: bool,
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
