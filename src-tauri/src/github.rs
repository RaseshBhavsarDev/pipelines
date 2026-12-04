use crate::http;
use crate::models::*;
use futures::stream::{self, StreamExt};
use serde::Deserialize;

const API: &str = "https://api.github.com";

#[derive(Deserialize)]
struct GhRepo {
    full_name: String,
    html_url: String,
    default_branch: Option<String>,
    #[serde(default)]
    archived: bool,
    pushed_at: Option<String>,
}

#[derive(Deserialize)]
struct RunsPage {
    workflow_runs: Vec<GhRun>,
}

#[derive(Deserialize, Clone)]
struct HeadCommit {
    message: Option<String>,
    author: Option<CommitAuthor>,
}

#[derive(Deserialize, Clone)]
struct CommitAuthor {
    name: Option<String>,
}

#[derive(Deserialize, Clone)]
struct Actor {
    login: String,
}

#[derive(Deserialize, Clone)]
struct GhRun {
    id: u64,
    name: Option<String>,
    #[serde(default)]
    run_number: u64,
    head_branch: Option<String>,
    head_sha: String,
    status: Option<String>,
    conclusion: Option<String>,
    html_url: String,
    created_at: String,
    updated_at: String,
    run_started_at: Option<String>,
    head_commit: Option<HeadCommit>,
    event: Option<String>,
    actor: Option<Actor>,
    triggering_actor: Option<Actor>,
}

#[derive(Deserialize)]
struct JobsPage {
    jobs: Vec<GhJob>,
}

#[derive(Deserialize)]
struct GhJob {
    name: String,
    status: String,
    conclusion: Option<String>,
    started_at: Option<String>,
    completed_at: Option<String>,
}

#[derive(Deserialize)]
struct GhUser {
    login: String,
}

fn state(run: &GhRun) -> State {
    match run.status.as_deref() {
        Some("completed") => match run.conclusion.as_deref() {
            Some("success") => "passed",
            Some("failure") | Some("timed_out") | Some("startup_failure") => "failed",
            Some("cancelled") => "canceled",
            Some("action_required") => "manual",
            _ => "skipped",
        },
        _ => "running",
    }
}

async fn get_json<T: for<'de> Deserialize<'de>>(
    client: &reqwest::Client,
    token: &str,
    url: &str,
) -> Result<T, String> {
    http::get_json(client, &http::Auth::GitHub(token), url, false).await
}

fn trigger(run: &GhRun, me: Option<&str>) -> Trigger {
    let msg = run.head_commit.as_ref().and_then(|c| c.message.as_deref()).unwrap_or("");
    let action = match run.event.as_deref() {
        Some("schedule") => "scheduled",
        Some("workflow_dispatch") => "manual",
        Some("pull_request") | Some("pull_request_target") => "PR",
        Some("repository_dispatch") => "API",
        Some("push") | Some("merge_group")
            if msg.starts_with("Merge pull request") || msg.starts_with("Merge branch") =>
        {
            "merged"
        }
        Some("push") => "pushed",
        _ => "triggered",
    };
    let username = run
        .triggering_actor
        .as_ref()
        .or(run.actor.as_ref())
        .map(|a| a.login.clone())
        .filter(|_| action != "scheduled");
    // The commit author's full name is only meaningful when they also pushed it.
    let name = run
        .head_commit
        .as_ref()
        .and_then(|c| c.author.as_ref())
        .and_then(|a| a.name.clone())
        .filter(|_| action == "pushed" || action == "PR");
    Trigger {
        is_me: same_user(username.as_deref(), me),
        username,
        name,
        action,
        short_sha: short_sha(&run.head_sha),
    }
}

pub async fn whoami(client: &reqwest::Client, token: &str) -> Result<String, String> {
    let u: GhUser = get_json(client, token, &format!("{API}/user")).await?;
    Ok(u.login)
}

async fn running_stage(client: &reqwest::Client, token: &str, repo: &str, run: &GhRun) -> Option<String> {
    let url = format!("{API}/repos/{repo}/actions/runs/{}/jobs?per_page=50", run.id);
    let jobs: JobsPage = get_json(client, token, &url).await.ok()?;
    let job = jobs
        .jobs
        .iter()
        .find(|j| j.status == "in_progress")
        .or_else(|| jobs.jobs.iter().find(|j| j.status != "completed"))?;
    Some(match &run.name {
        Some(w) => format!("{w} › {}", job.name),
        None => job.name.clone(),
    })
}

async fn fetch_repo(
    client: &reqwest::Client,
    token: &str,
    acct: &Account,
    me: Option<&str>,
    repo: GhRepo,
) -> Result<(Option<Repo>, u32, u32), String> {
    let url = format!("{API}/repos/{}/actions/runs?per_page=100", repo.full_name);
    let page: RunsPage = get_json(client, token, &url).await?;
    if page.workflow_runs.is_empty() {
        return Ok((None, 0, 0));
    }

    // 7-day stats, counted per completed run.
    let (mut total, mut passed) = (0u32, 0u32);
    for r in &page.workflow_runs {
        if within_7d(&r.created_at) {
            match state(r) {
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
        let runs: Vec<&GhRun> = page.workflow_runs.iter().take(PIPELINES_SHOWN).collect();
        let mut pipelines = vec![];
        for run in runs {
            pipelines.push(pipeline(client, token, &repo.full_name, run, me).await);
        }
        return Ok((
            Some(Repo {
                id: format!("github:{}", repo.full_name),
                name: repo.full_name,
                provider: "github",
                account_id: acct.id.clone(),
                account_label: acct.label.clone(),
                web_url: repo.html_url,
                default_branch: repo.default_branch,
                branches: vec![],
                pipelines,
            }),
            total,
            passed,
        ));
    }

    // Group by branch (runs come newest first), then by commit.
    let mut branch_order: Vec<String> = vec![];
    let mut by_branch: std::collections::HashMap<String, Vec<GhRun>> = Default::default();
    for r in page.workflow_runs {
        let Some(b) = r.head_branch.clone() else { continue };
        if !by_branch.contains_key(&b) {
            branch_order.push(b.clone());
        }
        by_branch.entry(b).or_default().push(r);
    }
    // Default branch first, then by recency.
    if let Some(def) = &repo.default_branch {
        if let Some(pos) = branch_order.iter().position(|b| b == def) {
            let d = branch_order.remove(pos);
            branch_order.insert(0, d);
        }
    }
    branch_order.truncate(MAX_BRANCHES);

    let mut branches = vec![];
    for name in branch_order {
        let runs = &by_branch[&name];
        // commit groups, newest first
        let mut groups: Vec<Vec<&GhRun>> = vec![];
        for r in runs {
            match groups.iter_mut().find(|g| g[0].head_sha == r.head_sha) {
                Some(g) => g.push(r),
                None => groups.push(vec![r]),
            }
        }
        let latest = &groups[0];
        let states: Vec<State> = latest.iter().map(|r| state(r)).collect();
        let status = combine(&states);
        let head = latest[0];
        let start = latest
            .iter()
            .filter_map(|r| r.run_started_at.clone().or(Some(r.created_at.clone())))
            .min()
            .unwrap_or_else(|| head.created_at.clone());
        let end = latest.iter().map(|r| r.updated_at.clone()).max().unwrap();
        let duration = if status == "running" {
            secs_between(&start, &now_rfc3339())
        } else {
            secs_between(&start, &end)
        };
        // the run that best represents the state (e.g. the failing workflow)
        let rep = latest.iter().find(|r| state(r) == status).copied().unwrap_or(head);
        let stage = if status == "running" {
            running_stage(client, token, &repo.full_name, rep).await.or(rep.name.clone())
        } else if status == "failed" {
            rep.name.clone()
        } else {
            None
        };
        let history = groups
            .iter()
            .take(HISTORY)
            .rev()
            .map(|g| {
                let s: Vec<State> = g.iter().map(|r| state(r)).collect();
                HistoryItem { status: combine(&s), url: g[0].html_url.clone() }
            })
            .collect();
        branches.push(Branch {
            name,
            status,
            commit_message: head
                .head_commit
                .as_ref()
                .and_then(|c| c.message.as_deref())
                .map(first_line)
                .unwrap_or_default(),
            stage,
            duration_secs: duration,
            updated_at: end,
            url: rep.html_url.clone(),
            history,
            trigger: Some(trigger(head, me)),
        });
    }

    Ok((
        Some(Repo {
            id: format!("github:{}", repo.full_name),
            name: repo.full_name,
            provider: "github",
            account_id: acct.id.clone(),
            account_label: acct.label.clone(),
            web_url: repo.html_url,
            default_branch: repo.default_branch,
            branches,
            pipelines: vec![],
        }),
        total,
        passed,
    ))
}

fn job_state(j: &GhJob) -> State {
    match j.status.as_str() {
        "completed" => match j.conclusion.as_deref() {
            Some("success") => "passed",
            Some("failure") | Some("timed_out") => "failed",
            Some("cancelled") => "canceled",
            Some("action_required") => "manual",
            _ => "skipped",
        },
        "in_progress" => "running",
        _ => "pending",
    }
}

/// A workflow run with its jobs as stages. Matrix jobs like "test (ubuntu, 20)" form one "test" stage.
async fn pipeline(client: &reqwest::Client, token: &str, repo: &str, run: &GhRun, me: Option<&str>) -> Pipeline {
    let status = state(run);
    let finished = status != "running";
    // Jobs of a finished run don't change until a re-run bumps updated_at; the #fragment
    // is never sent, it only keys the cache.
    let url = format!(
        "{API}/repos/{repo}/actions/runs/{}/jobs?per_page=100{}",
        run.id,
        if finished { format!("#u={}", run.updated_at) } else { String::new() }
    );
    let jobs: Vec<GhJob> = http::get_json::<JobsPage>(client, &http::Auth::GitHub(token), &url, finished)
        .await
        .map(|p| p.jobs)
        .unwrap_or_default();
    let stages = group_stages(jobs.into_iter().map(|j| {
        let st = job_state(&j);
        let stage = j.name.split(" (").next().unwrap_or(&j.name).trim().to_string();
        (stage, st, j.name, j.started_at, j.completed_at)
    }));
    let start = run.run_started_at.clone().unwrap_or_else(|| run.created_at.clone());
    Pipeline {
        id: run.id.to_string(),
        number: format!("#{}", run.run_number),
        workflow: run.name.clone(),
        status,
        branch: run.head_branch.clone().unwrap_or_default(),
        commit_message: run
            .head_commit
            .as_ref()
            .and_then(|c| c.message.as_deref())
            .map(first_line)
            .unwrap_or_default(),
        stages,
        duration_secs: if finished {
            secs_between(&start, &run.updated_at)
        } else {
            secs_between(&start, &now_rfc3339())
        },
        updated_at: run.updated_at.clone(),
        url: run.html_url.clone(),
        trigger: Some(trigger(run, me)),
    }
}

/// All repos the token can see, for the picker. Called only when the picker opens.
pub async fn list_repos(client: &reqwest::Client, token: &str) -> Result<Vec<RepoInfo>, String> {
    let mut out = vec![];
    for page in 1..=MAX_LIST_PAGES {
        let url = format!(
            "{API}/user/repos?sort=pushed&per_page=100&page={page}&affiliation=owner,collaborator,organization_member"
        );
        let repos: Vec<GhRepo> = get_json(client, token, &url).await?;
        let n = repos.len();
        out.extend(repos.into_iter().filter(|r| !r.archived).map(|r| RepoInfo {
            id: r.full_name.clone(),
            group: group_of(&r.full_name),
            name: r.full_name,
            web_url: r.html_url,
            default_branch: r.default_branch,
            last_activity: r.pushed_at,
        }));
        if n < 100 {
            break;
        }
    }
    Ok(out)
}

pub async fn fetch(client: &reqwest::Client, acct: &Account, token: &str, errors: &mut Vec<String>) -> ProviderResult {
    if acct.repos.is_empty() {
        return ProviderResult::default();
    }
    // /user is ETag-cached, so GitHub answers 304 and it doesn't count against the limit.
    let me = whoami(client, token).await.ok();
    let me = me.as_deref();
    let repos: Vec<GhRepo> = acct
        .repos
        .iter()
        .map(|w| GhRepo {
            full_name: w.id.clone(),
            html_url: w.web_url.clone(),
            default_branch: w.default_branch.clone(),
            archived: false,
            pushed_at: None,
        })
        .collect();
    let results: Vec<_> = stream::iter(repos)
        .map(|r| {
            let name = r.full_name.clone();
            async move { (name, fetch_repo(client, token, acct, me, r).await) }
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
            // 404/403 just means Actions isn't visible for that repo with this token.
            Err(e) if http::is_ignorable(&e) => {}
            Err(e) => {
                if http::is_rate_limit(&e) {
                    if out.rate_limited {
                        continue;
                    }
                    out.rate_limited = true;
                }
                errors.push(format!("GitHub ({}) {name}: {e}", acct.label))
            }
        }
    }
    out
}
