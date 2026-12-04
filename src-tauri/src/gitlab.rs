use crate::http;
use crate::models::*;
use futures::stream::{self, StreamExt};
use serde::Deserialize;

#[derive(Deserialize)]
struct GlProject {
    id: u64,
    path_with_namespace: String,
    web_url: String,
    default_branch: Option<String>,
    last_activity_at: Option<String>,
}

#[derive(Deserialize, Clone)]
struct GlPipeline {
    id: u64,
    iid: Option<u64>,
    sha: String,
    #[serde(rename = "ref")]
    git_ref: String,
    status: String,
    web_url: String,
    created_at: String,
    updated_at: String,
}

#[derive(Deserialize)]
struct GlPipelineDetail {
    duration: Option<f64>,
    started_at: Option<String>,
    source: Option<String>,
    user: Option<GlPipelineUser>,
}

#[derive(Deserialize)]
struct GlPipelineUser {
    username: String,
    name: Option<String>,
}

#[derive(Deserialize)]
struct GlCommit {
    title: Option<String>,
    message: Option<String>,
}

#[derive(Deserialize)]
struct GlJob {
    #[serde(default)]
    id: u64,
    name: String,
    stage: String,
    #[serde(default)]
    status: String,
    started_at: Option<String>,
    finished_at: Option<String>,
}

#[derive(Deserialize)]
struct GlUser {
    username: String,
}

fn state(s: &str) -> State {
    match s {
        "success" => "passed",
        "failed" => "failed",
        "canceled" | "canceling" => "canceled",
        "skipped" => "skipped",
        "manual" => "manual",
        // running, pending, created, preparing, waiting_for_resource, scheduled, waiting_for_callback
        _ => "running",
    }
}

pub fn normalise_base(base: &str) -> String {
    let b = base.trim().trim_end_matches('/');
    let b = if b.is_empty() { "https://gitlab.com" } else { b };
    if b.starts_with("http://") || b.starts_with("https://") {
        b.to_string()
    } else {
        format!("https://{b}")
    }
}

async fn get_json<T: for<'de> Deserialize<'de>>(
    client: &reqwest::Client,
    token: &str,
    url: &str,
) -> Result<T, String> {
    http::get_json(client, &http::Auth::GitLab(token), url, false).await
}

pub async fn whoami(client: &reqwest::Client, base: &str, token: &str) -> Result<String, String> {
    let u: GlUser = get_json(client, token, &format!("{}/api/v4/user", normalise_base(base))).await?;
    Ok(u.username)
}

/// Same as `whoami` but cached for the session: GitLab counts every request,
/// including 304s, so we only ask once.
async fn whoami_cached(client: &reqwest::Client, base: &str, token: &str) -> Result<String, String> {
    let url = format!("{}/api/v4/user", normalise_base(base));
    let u: GlUser = http::get_json(client, &http::Auth::GitLab(token), &url, true).await?;
    Ok(u.username)
}

fn is_finished(status: &str) -> bool {
    matches!(status, "success" | "failed" | "canceled" | "skipped" | "manual")
}

async fn fetch_project(
    client: &reqwest::Client,
    api: &str,
    token: &str,
    acct: &Account,
    me: Option<&str>,
    p: GlProject,
) -> Result<(Option<Repo>, u32, u32), String> {
    let pipes: Vec<GlPipeline> =
        get_json(client, token, &format!("{api}/projects/{}/pipelines?per_page=100", p.id)).await?;
    if pipes.is_empty() {
        return Ok((None, 0, 0));
    }

    let (mut total, mut passed) = (0u32, 0u32);
    for pl in &pipes {
        if within_7d(&pl.created_at) {
            match state(&pl.status) {
                "passed" => {
                    total += 1;
                    passed += 1
                }
                "failed" => total += 1,
                _ => {}
            }
        }
    }

    if acct.pipelines_view {
        let mut pipelines = vec![];
        for pl in pipes.iter().take(PIPELINES_SHOWN) {
            pipelines.push(pipeline(client, api, token, p.id, pl, me).await);
        }
        return Ok((
            Some(Repo {
                id: format!("gitlab:{}:{}", host_of(api), p.path_with_namespace),
                name: p.path_with_namespace,
                provider: "gitlab",
                account_id: acct.id.clone(),
                account_label: acct.label.clone(),
                web_url: p.web_url,
                default_branch: p.default_branch,
                branches: vec![],
                pipelines,
            }),
            total,
            passed,
        ));
    }

    let mut order: Vec<String> = vec![];
    let mut by_ref: std::collections::HashMap<String, Vec<GlPipeline>> = Default::default();
    for pl in pipes {
        // Skip merge-request refs like refs/merge-requests/12/head
        if pl.git_ref.starts_with("refs/") {
            continue;
        }
        if !by_ref.contains_key(&pl.git_ref) {
            order.push(pl.git_ref.clone());
        }
        by_ref.entry(pl.git_ref.clone()).or_default().push(pl);
    }
    if let Some(def) = &p.default_branch {
        if let Some(pos) = order.iter().position(|b| b == def) {
            let d = order.remove(pos);
            order.insert(0, d);
        }
    }
    order.truncate(MAX_BRANCHES);

    let mut branches = vec![];
    for name in order {
        let list = &by_ref[&name];
        let latest = &list[0];
        let status = state(&latest.status);

        // A finished pipeline doesn't change until it's retried, which bumps updated_at.
        // The #fragment is never sent; it only makes the cache key unique per update.
        let finished = is_finished(&latest.status);
        let tag = format!("#u={}", latest.updated_at);
        let detail: Option<GlPipelineDetail> = http::get_json(
            client,
            &http::Auth::GitLab(token),
            &format!("{api}/projects/{}/pipelines/{}{}", p.id, latest.id, if finished { &tag } else { "" }),
            finished,
        )
        .await
        .ok();
        let duration = match (&detail, status) {
            (Some(d), "running") => d
                .started_at
                .as_deref()
                .and_then(|s| secs_between(s, &now_rfc3339())),
            (Some(d), _) => d.duration.map(|x| x as i64),
            _ => None,
        }
        .or_else(|| secs_between(&latest.created_at, &latest.updated_at));

        let commit: Option<GlCommit> = http::get_json(
            client,
            &http::Auth::GitLab(token),
            &format!("{api}/projects/{}/repository/commits/{}", p.id, latest.sha),
            true,
        )
        .await
        .ok();
        let commit_message = commit
            .and_then(|c| c.title.or(c.message))
            .map(|m| first_line(&m))
            .unwrap_or_default();

        let stage = if status == "running" || status == "failed" {
            let scope = if status == "running" { "running" } else { "failed" };
            let jobs: Vec<GlJob> = http::get_json(
                client,
                &http::Auth::GitLab(token),
                &format!(
                    "{api}/projects/{}/pipelines/{}/jobs?scope[]={scope}&per_page=20{}",
                    p.id,
                    latest.id,
                    if finished { &tag } else { "" }
                ),
                finished,
            )
            .await
            .unwrap_or_default();
            jobs.first().map(|j| format!("{} › {}", j.stage, j.name))
        } else {
            None
        };

        let trigger = detail.as_ref().map(|d| {
            let action = match d.source.as_deref() {
                Some("schedule") => "scheduled",
                Some("web") => "manual",
                Some("merge_request_event") => "PR",
                Some("api") | Some("trigger") | Some("pipeline") | Some("parent_pipeline") => "API",
                Some("push") if commit_message.starts_with("Merge branch") || commit_message.starts_with("Merge pull request") => "merged",
                Some("push") => "pushed",
                _ => "triggered",
            };
            // Scheduled pipelines run as the schedule's owner; show them as "Scheduled".
            let user = d.user.as_ref().filter(|_| action != "scheduled");
            Trigger {
                username: user.map(|u| u.username.clone()),
                name: user.and_then(|u| u.name.clone()),
                action,
                short_sha: short_sha(&latest.sha),
                is_me: same_user(user.map(|u| u.username.as_str()), me),
            }
        });

        let history = list
            .iter()
            .take(HISTORY)
            .rev()
            .map(|pl| HistoryItem { status: state(&pl.status), url: pl.web_url.clone() })
            .collect();

        branches.push(Branch {
            name,
            status,
            commit_message,
            stage,
            duration_secs: duration,
            updated_at: latest.updated_at.clone(),
            url: latest.web_url.clone(),
            history,
            trigger,
        });
    }

    Ok((
        Some(Repo {
            id: format!("gitlab:{}:{}", host_of(api), p.path_with_namespace),
            name: p.path_with_namespace,
            provider: "gitlab",
            account_id: acct.id.clone(),
            account_label: acct.label.clone(),
            web_url: p.web_url,
            default_branch: p.default_branch,
            branches,
            pipelines: vec![],
        }),
        total,
        passed,
    ))
}

fn host_of(api: &str) -> &str {
    api.split("://").nth(1).unwrap_or(api).split('/').next().unwrap_or(api)
}

/// All projects the token is a member of, for the picker. Called only when the picker opens.
pub async fn list_repos(client: &reqwest::Client, base: &str, token: &str) -> Result<Vec<RepoInfo>, String> {
    let api = format!("{}/api/v4", normalise_base(base));
    let mut out = vec![];
    for page in 1..=MAX_LIST_PAGES {
        let url = format!(
            "{api}/projects?membership=true&archived=false&simple=true&order_by=last_activity_at&per_page=100&page={page}"
        );
        let projects: Vec<GlProject> = get_json(client, token, &url).await?;
        let n = projects.len();
        out.extend(projects.into_iter().map(|p| RepoInfo {
            id: p.id.to_string(),
            group: group_of(&p.path_with_namespace),
            name: p.path_with_namespace,
            web_url: p.web_url,
            default_branch: p.default_branch,
            last_activity: p.last_activity_at,
        }));
        if n < 100 {
            break;
        }
    }
    Ok(out)
}

pub async fn fetch(
    client: &reqwest::Client,
    acct: &Account,
    token: &str,
    errors: &mut Vec<String>,
) -> ProviderResult {
    let api = format!("{}/api/v4", normalise_base(acct.base_url.as_deref().unwrap_or("")));
    if acct.repos.is_empty() {
        return ProviderResult::default();
    }
    let me = whoami_cached(client, acct.base_url.as_deref().unwrap_or(""), token).await.ok();
    let me = me.as_deref();
    let projects: Vec<GlProject> = acct
        .repos
        .iter()
        .filter_map(|w| {
            Some(GlProject {
                id: w.id.parse().ok()?,
                path_with_namespace: w.name.clone(),
                web_url: w.web_url.clone(),
                default_branch: w.default_branch.clone(),
                last_activity_at: None,
            })
        })
        .collect();
    let api_ref = api.as_str();
    let results: Vec<_> = stream::iter(projects)
        .map(|p| {
            let name = p.path_with_namespace.clone();
            async move { (name, fetch_project(client, api_ref, token, acct, me, p).await) }
        })
        .buffered(8)
        .collect()
        .await;

    let mut out = ProviderResult::default();
    for (name, r) in results {
        match r {
            Ok((repo, t, p)) => {
                out.runs_7d += t;
                out.passed_7d += p;
                if let Some(repo) = repo {
                    out.repos.push(repo);
                }
            }
            // CI disabled or no pipeline access on this project.
            Err(e) if http::is_ignorable(&e) => {}
            Err(e) => {
                if http::is_rate_limit(&e) {
                    if out.rate_limited {
                        continue;
                    }
                    out.rate_limited = true;
                }
                errors.push(format!("GitLab ({}) {name}: {e}", acct.label))
            }
        }
    }
    out
}

fn trigger_for(d: &GlPipelineDetail, commit_message: &str, sha: &str, me: Option<&str>) -> Trigger {
    let action = match d.source.as_deref() {
        Some("schedule") => "scheduled",
        Some("web") => "manual",
        Some("merge_request_event") => "PR",
        Some("api") | Some("trigger") | Some("pipeline") | Some("parent_pipeline") => "API",
        Some("push") if commit_message.starts_with("Merge branch") || commit_message.starts_with("Merge pull request") => "merged",
        Some("push") => "pushed",
        _ => "triggered",
    };
    let user = d.user.as_ref().filter(|_| action != "scheduled");
    Trigger {
        username: user.map(|u| u.username.clone()),
        name: user.and_then(|u| u.name.clone()),
        action,
        short_sha: short_sha(sha),
        is_me: same_user(user.map(|u| u.username.as_str()), me),
    }
}

fn job_state(s: &str) -> State {
    match s {
        "success" => "passed",
        "failed" => "failed",
        "running" => "running",
        "canceled" | "canceling" => "canceled",
        "skipped" => "skipped",
        "manual" => "manual",
        _ => "pending", // created, pending, preparing, scheduled, waiting_for_resource
    }
}

/// One pipeline with its stages. Finished pipelines are cached until they're retried.
async fn pipeline(
    client: &reqwest::Client,
    api: &str,
    token: &str,
    project: u64,
    pl: &GlPipeline,
    me: Option<&str>,
) -> Pipeline {
    let auth = http::Auth::GitLab(token);
    let finished = is_finished(&pl.status);
    let tag = if finished { format!("#u={}", pl.updated_at) } else { String::new() };
    let detail: Option<GlPipelineDetail> =
        http::get_json(client, &auth, &format!("{api}/projects/{project}/pipelines/{}{tag}", pl.id), finished)
            .await
            .ok();
    let commit: Option<GlCommit> =
        http::get_json(client, &auth, &format!("{api}/projects/{project}/repository/commits/{}", pl.sha), true)
            .await
            .ok();
    let commit_message = commit.and_then(|c| c.title.or(c.message)).map(|m| first_line(&m)).unwrap_or_default();
    let mut jobs: Vec<GlJob> = http::get_json(
        client,
        &auth,
        &format!("{api}/projects/{project}/pipelines/{}/jobs?per_page=100&include_retried=false{tag}", pl.id),
        finished,
    )
    .await
    .unwrap_or_default();
    // GitLab lists jobs newest first; creation order follows the stage order.
    jobs.sort_by_key(|j| j.id);
    let stages = group_stages(jobs.into_iter().map(|j| {
        let st = job_state(&j.status);
        (j.stage, st, j.name, j.started_at, j.finished_at)
    }));
    let status = state(&pl.status);
    let duration = match (&detail, status) {
        (Some(d), "running") => d.started_at.as_deref().and_then(|s| secs_between(s, &now_rfc3339())),
        (Some(d), _) => d.duration.map(|x| x as i64),
        _ => None,
    };
    Pipeline {
        id: pl.id.to_string(),
        number: format!("#{}", pl.iid.unwrap_or(pl.id)),
        workflow: None,
        status,
        branch: pl.git_ref.clone(),
        trigger: detail.as_ref().map(|d| trigger_for(d, &commit_message, &pl.sha, me)),
        commit_message,
        stages,
        duration_secs: duration,
        updated_at: pl.updated_at.clone(),
        url: pl.web_url.clone(),
    }
}
