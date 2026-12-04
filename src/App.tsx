import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, inTauri } from "./api";
import type { Account, Branch, CardMode, FetchResult, Pipeline, Repo, Status, Trigger } from "./types";
import { Accounts, REFRESH_OPTIONS, fmtInterval } from "./Accounts";
import { RepoPicker } from "./RepoPicker";
import { UpdateBanner, UpdateSettings, UpdateSheet, useUpdater } from "./Updates";
import { demoAccounts } from "./demo";
import appIcon from "../src-tauri/icons/128x128@2x.png";
import { Icon } from "./Icons";

// Browser-preview-only URL params used to render README/website screenshots from sample data.
const previewParams = new URLSearchParams(typeof window !== "undefined" && !("__TAURI_INTERNALS__" in window) ? window.location.search : "");

type View = "all" | "failing" | "running" | "passing" | "mine" | "favorites" | "accounts";

const LS = {
  get: <T,>(k: string, d: T): T => {
    try {
      const v = localStorage.getItem(k);
      return v == null ? d : (JSON.parse(v) as T);
    } catch {
      return d;
    }
  },
  set: (k: string, v: unknown) => localStorage.setItem(k, JSON.stringify(v)),
};

export function timeAgo(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return `${d}d ago`;
}

function fmtDuration(s: number | null): string {
  if (s == null) return "";
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

const STATUS_LABEL: Record<Status, string> = {
  passed: "Passed",
  failed: "Failed",
  running: "Running",
  canceled: "Canceled",
  skipped: "Skipped",
  manual: "Manual",
  pending: "Pending",
};

/** The status a repo is filed under in the Pipelines view: its latest pipeline's. */
const repoStatus = (r: Repo): Status | undefined => r.pipelines[0]?.status;

const matchesView = (b: Branch, v: View) =>
  v === "failing"
    ? b.status === "failed"
    : v === "running"
      ? b.status === "running"
      : v === "passing"
        ? b.status === "passed"
        : v === "mine"
          ? !!b.trigger?.isMe
          : true;

const ACTION_LABEL: Record<Trigger["action"], string> = {
  pushed: "pushed",
  merged: "merged",
  scheduled: "Scheduled",
  manual: "ran manually",
  PR: "opened PR",
  API: "via API",
  triggered: "triggered",
};

function initials(t: Trigger): string {
  const src = t.name || t.username || "";
  const parts = src.split(/[\s._-]+/).filter(Boolean);
  if (!parts.length) return "";
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2)).toUpperCase();
}

function hue(s: string): number {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

function TriggerCell({ t, commit }: { t: Trigger | null; commit: string }) {
  if (!t) return <div className="col-trigger" />;
  const scheduled = t.action === "scheduled" || !t.username;
  const short = t.isMe ? "You" : t.name ? t.name.split(" ")[0] : t.username!;
  const who = t.name && t.username ? `${t.name} (@${t.username})` : t.username ? `@${t.username}` : "Schedule";
  const tip = `${scheduled ? "Scheduled run" : `${who} ${ACTION_LABEL[t.action]}`}\n${t.shortSha}  ${commit}`;
  return (
    <div className="col-trigger" title={tip}>
      {scheduled ? (
        <span className="avatar avatar-sched">
          <Icon name="clock" />
        </span>
      ) : (
        <span className={`avatar ${t.isMe ? "avatar-me" : ""}`} style={t.isMe ? undefined : { background: `hsl(${hue(t.username!)} 55% 45%)` }}>
          {initials(t)}
        </span>
      )}
      <span className="trigger-text">
        {scheduled ? (
          "Scheduled"
        ) : (
          <>
            <span className="trigger-name">{short}</span> {ACTION_LABEL[t.action]}
          </>
        )}
      </span>
    </div>
  );
}

export default function App() {
  const [data, setData] = useState<FetchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>(() => (previewParams.get("view") as View) || "all");
  const [source, setSource] = useState<string | null>(null); // account id
  const [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState<string[]>(() => LS.get("favorites", []));
  const [accounts, setAccounts] = useState<Account[]>(() => (inTauri ? LS.get("accounts", []) : demoAccounts));
  const [refreshSecs, setRefreshSecs] = useState<number>(() => {
    const v = LS.get("refreshSecs", 30);
    return REFRESH_OPTIONS.includes(v) ? v : 30;
  });
  const [hasAnyToken, setHasAnyToken] = useState<boolean | null>(null);
  const [now, setNow] = useState(Date.now());
  const [hidden, setHidden] = useState(document.hidden);
  const [showAbout, setShowAbout] = useState(previewParams.has("about"));
  const [cardMode, setCardModeState] = useState<CardMode>(
    () => (previewParams.get("mode") as CardMode) || LS.get<CardMode>("cardMode", "branches"),
  );
  const cardModeRef = useRef(cardMode);
  cardModeRef.current = cardMode;
  const updater = useUpdater();
  // Account id whose repo picker is open.
  const [pickerFor, setPickerFor] = useState<string | null>(previewParams.get("picker"));
  const inFlight = useRef(false);
  const backoff = useRef(1); // multiplier after rate limits
  const lastTray = useRef("");
  const accountsRef = useRef(accounts);
  accountsRef.current = accounts;

  useEffect(() => LS.set("favorites", favorites), [favorites]);
  useEffect(() => {
    if (inTauri) LS.set("accounts", accounts);
  }, [accounts]);
  useEffect(() => LS.set("refreshSecs", refreshSecs), [refreshSecs]);

  const checkTokens = useCallback(async (list: Account[]) => {
    const flags = await Promise.all(list.map((a) => api.hasToken(a.id)));
    const any = flags.some(Boolean);
    setHasAnyToken(any);
    return any;
  }, []);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const mode = cardModeRef.current;
      const res = await api.fetchPipelines(accountsRef.current.map((a) => ({ ...a, pipelinesView: mode === "pipelines" })));
      if (mode !== cardModeRef.current) return; // switched views mid-fetch; the new view refetches
      backoff.current = res.rateLimited ? Math.min(backoff.current * 2, 16) : 1;
      // Keep the previous repos object when nothing changed so cards don't re-render.
      setData((prev) =>
        prev && JSON.stringify(prev.repos) === JSON.stringify(res.repos) ? { ...res, repos: prev.repos } : res,
      );
      setError(null);
      const all: Status[] =
        mode === "pipelines" ? res.repos.flatMap((r) => (repoStatus(r) ? [repoStatus(r)!] : [])) : res.repos.flatMap((r) => r.branches.map((b) => b.status));
      const failing = all.filter((s) => s === "failed").length;
      const running = all.filter((s) => s === "running").length;
      if (lastTray.current !== `${failing}/${running}`) {
        lastTray.current = `${failing}/${running}`;
        await api.setTrayStatus(failing, running);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, []);

  // First launch: carry over tokens saved by v0.1.0 (one GitHub + one GitLab).
  useEffect(() => {
    (async () => {
      let list = accounts;
      if (inTauri && !localStorage.getItem("accounts")) {
        const [gh, gl] = await Promise.all([api.hasToken("github"), api.hasToken("gitlab")]);
        list = [
          ...(gh ? [{ id: "github", label: "Personal", provider: "github" as const }] : []),
          ...(gl ? [{ id: "gitlab", label: "Personal", provider: "gitlab" as const, baseUrl: LS.get("gitlabBase", "https://gitlab.com") }] : []),
        ];
        accountsRef.current = list;
        setAccounts(list);
      }
      if (await checkTokens(list)) refresh();
      else setView("accounts");
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onVis = () => {
      setHidden(document.hidden);
      if (!document.hidden) refresh();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [refresh]);

  // Polling: chained timeouts so a slow fetch never overlaps the next one.
  // Hidden window → at most every 2 minutes; rate limited → back off.
  const effectiveSecs = hidden ? Math.max(refreshSecs, 120) : refreshSecs;
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    let stopped = false;
    const tick = async () => {
      await refresh();
      if (!stopped) t = setTimeout(tick, effectiveSecs * 1000 * backoff.current);
    };
    t = setTimeout(tick, effectiveSecs * 1000 * backoff.current);
    return () => {
      stopped = true;
      clearTimeout(t);
    };
  }, [refresh, effectiveSecs]);

  // "x ago" labels only need to move while someone can see them.
  useEffect(() => {
    if (hidden) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [hidden]);

  useEffect(() => {
    let off: (() => void) | undefined;
    let offAbout: (() => void) | undefined;
    api.onRefreshRequested(() => refresh()).then((f) => (off = f));
    api.onShowAbout(() => setShowAbout(true)).then((f) => (offAbout = f));
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "r") {
        e.preventDefault();
        refresh();
      }
      if (e.key === "Escape") setShowAbout(false);
      if ((e.metaKey || e.ctrlKey) && e.key === "f") {
        e.preventDefault();
        document.getElementById("search")?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      off?.();
      offAbout?.();
      window.removeEventListener("keydown", onKey);
    };
  }, [refresh]);

  const repos = data?.repos ?? [];
  const pipeMode = cardMode === "pipelines";
  // Branches view counts branches; Pipelines view counts each repo's latest pipeline.
  const units: { status?: Status; mine: boolean }[] = pipeMode
    ? repos.filter((r) => r.pipelines.length).map((r) => ({ status: repoStatus(r), mine: r.pipelines.some((p) => p.trigger?.isMe) }))
    : repos.flatMap((r) => r.branches.map((b) => ({ status: b.status, mine: !!b.trigger?.isMe })));
  const counts = {
    all: units.length,
    failing: units.filter((u) => u.status === "failed").length,
    running: units.filter((u) => u.status === "running").length,
    passing: units.filter((u) => u.status === "passed").length,
    mine: units.filter((u) => u.mine).length,
    favorites: repos.filter((r) => favorites.includes(r.id)).length,
  };

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out: { repo: Repo; branches: Branch[]; pipelines: Pipeline[] }[] = [];
    for (const repo of repos) {
      if (source && repo.accountId !== source) continue;
      if (view === "favorites" && !favorites.includes(repo.id)) continue;
      const repoHit = !q || repo.name.toLowerCase().includes(q);
      if (pipeMode) {
        const st = repoStatus(repo);
        if (!st) continue;
        if (view === "failing" && st !== "failed") continue;
        if (view === "running" && st !== "running") continue;
        if (view === "passing" && st !== "passed") continue;
        const pipelines = repo.pipelines.filter(
          (p) =>
            (view !== "mine" || p.trigger?.isMe) &&
            (repoHit || p.branch.toLowerCase().includes(q) || p.commitMessage.toLowerCase().includes(q)),
        );
        if (pipelines.length)
          out.push({ repo, branches: [], pipelines: pipelines.length === repo.pipelines.length ? repo.pipelines : pipelines });
        continue;
      }
      const branches = repo.branches.filter(
        (b) =>
          matchesView(b, view) &&
          (repoHit || b.name.toLowerCase().includes(q) || b.commitMessage.toLowerCase().includes(q)),
      );
      // Reuse the original array when nothing was filtered out, so memoised cards can skip rendering.
      if (branches.length)
        out.push({ repo, branches: branches.length === repo.branches.length ? repo.branches : branches, pipelines: [] });
    }
    // Favorites float to the top, then repos with failures.
    return out.sort((a, b) => {
      const fa = +favorites.includes(a.repo.id), fb = +favorites.includes(b.repo.id);
      if (fa !== fb) return fb - fa;
      const failed = (e: (typeof out)[number]) =>
        +(pipeMode ? repoStatus(e.repo) === "failed" : e.branches.some((x) => x.status === "failed"));
      return failed(b) - failed(a);
    });
  }, [repos, view, source, query, favorites, pipeMode]);

  const setCardMode = (m: CardMode) => {
    if (m === cardMode) return;
    LS.set("cardMode", m);
    cardModeRef.current = m;
    setCardModeState(m);
    setData(null); // the other view needs different data
    inFlight.current = false;
    refresh();
  };

  const toggleFav = useCallback(
    (id: string) => setFavorites((f) => (f.includes(id) ? f.filter((x) => x !== id) : [...f, id])),
    [],
  );

  const noTokens = hasAnyToken === false;
  const noPicks = !noTokens && accounts.length > 0 && accounts.every((a) => !a.repos?.length);
  const pickerAccount = accounts.find((a) => a.id === pickerFor) ?? null;
  const statusByName = useMemo(() => {
    const m = new Map<string, Status>();
    for (const r of data?.repos ?? []) {
      const s = r.branches.map((b) => b.status);
      m.set(`${r.provider}:${r.name}`, s.includes("failed") ? "failed" : s.includes("running") ? "running" : s[0] ?? "passed");
    }
    return m;
  }, [data]);
  const updateAccounts = (a: Account[]) => {
    accountsRef.current = a;
    setAccounts(a);
  };
  const multiAccount = accounts.length > 1;
  const sourceName = (() => {
    const a = accounts.find((x) => x.id === source);
    return a ? `${a.provider === "github" ? "GitHub" : "GitLab"} · ${a.label}` : null;
  })();
  const rate = data?.successRate7d;

  const NavItem = ({ v, icon, label, count, tone }: { v: View; icon: string; label: string; count?: number; tone?: string }) => (
    <button className={`nav-item ${view === v ? "active" : ""}`} onClick={() => setView(v)}>
      <Icon name={icon} className={tone ? `tone-${tone}` : undefined} />
      <span className="nav-label">{label}</span>
      {count != null && <span className={`nav-count ${tone && count > 0 ? `count-${tone}` : ""}`}>{count}</span>}
    </button>
  );

  return (
    <div className="app">
      {showAbout && <About onClose={() => setShowAbout(false)} />}
      <UpdateSheet u={updater} />
      {pickerAccount && (
        <RepoPicker
          account={pickerAccount}
          refreshSecs={refreshSecs}
          statusByName={statusByName}
          onCancel={() => setPickerFor(null)}
          onSave={(repos, total) => {
            updateAccounts(accountsRef.current.map((a) => (a.id === pickerAccount.id ? { ...a, repos, repoTotal: total } : a)));
            setPickerFor(null);
            refresh();
          }}
        />
      )}
      <aside className="sidebar">
        <div className="sidebar-drag" data-tauri-drag-region />
        <div className="nav-section">
          <div className="nav-heading">Pipelines</div>
          <NavItem v="all" icon="stack" label="All" count={counts.all} />
          <NavItem v="failing" icon="x-circle" label="Failing" count={counts.failing} tone="red" />
          <NavItem v="running" icon="spinner" label="Running" count={counts.running} tone="amber" />
          <NavItem v="passing" icon="check-circle" label="Passing" count={counts.passing} tone="green" />
          <NavItem v="mine" icon="person" label="Triggered by me" count={counts.mine} />
        </div>
        <div className="nav-section">
          <div className="nav-heading">Sources</div>
          {accounts.length === 0 && (
            <button className="nav-item" onClick={() => setView("accounts")}>
              <Icon name="gear" />
              <span className="nav-label">Add an account</span>
            </button>
          )}
          {accounts.map((a) => (
            <button
              key={a.id}
              className={`nav-item ${source === a.id ? "active" : ""}`}
              onClick={() => {
                setSource(source === a.id ? null : a.id);
                if (view === "accounts") setView("all");
              }}
              title={`${a.provider === "github" ? "GitHub" : "GitLab"} · ${a.label}`}
            >
              <Icon name={a.provider} />
              <span className="nav-label">
                {a.provider === "github" ? "GitHub" : "GitLab"}
                <span className="nav-sub">{a.label}</span>
              </span>
              <span className="nav-count">{repos.filter((r) => r.accountId === a.id).length}</span>
            </button>
          ))}
        </div>
        <div className="nav-section">
          <div className="nav-heading">Library</div>
          <NavItem v="favorites" icon="star" label="Favorites" count={counts.favorites} />
        </div>
        <div className="sidebar-spacer" />
        <div className="nav-section">
          <NavItem v="accounts" icon="gear" label="Accounts" />
        </div>
      </aside>

      <main className="main">
        <header className="toolbar" data-tauri-drag-region>
          <div className="toolbar-title" data-tauri-drag-region>
            {view === "accounts"
              ? "Accounts"
              : { all: "All Pipelines", failing: "Failing", running: "Running", passing: "Passing", mine: "Triggered by Me", favorites: "Favorites" }[view]}
            {sourceName && view !== "accounts" && <span className="toolbar-sub"> · {sourceName}</span>}
            {view !== "accounts" && (
              <div className="seg view-toggle" role="tablist" aria-label="Card contents">
                <button className={cardMode === "branches" ? "on" : ""} onClick={() => setCardMode("branches")} title="Last 5 active branches per repo">
                  Branches
                </button>
                <button className={cardMode === "pipelines" ? "on" : ""} onClick={() => setCardMode("pipelines")} title="Last 5 pipelines per repo, with stages">
                  Pipelines
                </button>
              </div>
            )}
          </div>
          <div className="toolbar-right">
            <div className="search">
              <Icon name="search" />
              <input
                id="search"
                placeholder="Search repos, branches, commits"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (view === "accounts") setView("all");
                }}
              />
              {query && (
                <button className="search-clear" onClick={() => setQuery("")} aria-label="Clear search">
                  ×
                </button>
              )}
            </div>
            <div className="sync">
              <span className={`sync-dot ${error ? "err" : loading ? "busy" : "ok"}`} />
              {loading ? "Syncing…" : data ? `Synced ${timeAgo(data.fetchedAt, now)}` : "Not synced"}
              <span className="sync-every">
                · every {fmtInterval(effectiveSecs * backoff.current)}
                {backoff.current > 1 ? " (rate limited)" : hidden ? " (in background)" : ""}
              </span>
            </div>
            <button className="icon-btn" onClick={refresh} title="Refresh (⌘R)" disabled={loading}>
              <Icon name="refresh" className={loading ? "spin" : ""} />
            </button>
          </div>
        </header>

        <div className="content">
          <UpdateBanner u={updater} />
          {view === "accounts" ? (
            <>
            <Accounts
              accounts={accounts}
              setAccounts={updateAccounts}
              onChooseRepos={setPickerFor}
              refreshSecs={refreshSecs}
              setRefreshSecs={setRefreshSecs}
              onChanged={async () => {
                if (await checkTokens(accountsRef.current)) refresh();
                else setData(null);
              }}
            />
            <div className="accounts">
              <UpdateSettings u={updater} />
            </div>
            </>
          ) : (
            <>
              {!inTauri && !previewParams.has("shot") && <div className="banner info">Browser preview with sample data. The real app reads your GitHub and GitLab accounts.</div>}
              {error && <div className="banner err">{error}</div>}
              {data?.errors.map((e) => (
                <div key={e} className="banner warn">{e}</div>
              ))}

              <section className="tiles">
                <Tile label="Failing" value={counts.failing} tone="red" icon="x-circle" unit={pipeMode} onClick={() => setView("failing")} />
                <Tile label="Running" value={counts.running} tone="amber" icon="spinner" unit={pipeMode} onClick={() => setView("running")} />
                <Tile label="Passing" value={counts.passing} tone="green" icon="check-circle" unit={pipeMode} onClick={() => setView("passing")} />
                <div className="tile">
                  <div className="tile-top">
                    <span className="tile-label">7-day success</span>
                    <Icon name="chart" className="tone-blue" />
                  </div>
                  <div className="tile-value">{rate == null ? "–" : `${Math.round(rate * 100)}%`}</div>
                  <div className="meter">
                    <div className="meter-fill" style={{ width: `${(rate ?? 0) * 100}%` }} />
                  </div>
                  <div className="tile-foot">{data ? `${data.runs7d} finished runs` : ""}</div>
                </div>
              </section>

              {noPicks ? (
                <Empty
                  title="Pick the repos you care about"
                  body={`${accounts[0].label} (${accounts[0].provider === "github" ? "GitHub" : "GitLab"}) can see ${
                    accounts[0].repoTotal ? `${accounts[0].repoTotal} repos` : "many repos"
                  }. Choose a few so Pipelines stays fast and clear of rate limits.`}
                  action={{ label: "Choose repos…", onClick: () => setPickerFor(accounts[0].id) }}
                />
              ) : noTokens ? (
                <Empty
                  title="Connect an account"
                  body="Add a GitHub or GitLab token in Accounts to see your pipelines."
                  action={{ label: "Open Accounts", onClick: () => setView("accounts") }}
                />
              ) : !data && loading ? (
                <Empty title="Loading pipelines…" body="Fetching recent runs from your repositories." />
              ) : visible.length === 0 && data ? (
                <Empty
                  title={query ? "No matches" : view === "failing" ? "Nothing failing" : view === "mine" ? "Nothing from you right now" : "No pipelines here"}
                  body={
                    query
                      ? `Nothing matches “${query}”.`
                      : view === "failing"
                        ? "Every branch is green or still running."
                        : view === "mine"
                          ? "No branch's latest pipeline was started by you."
                          : "Try another filter."
                  }
                />
              ) : (
                <section className="repos">
                  {visible.map(({ repo, branches, pipelines }) => (
                    <RepoCard
                      key={repo.id}
                      repo={repo}
                      branches={branches}
                      pipelines={pipeMode ? pipelines : null}
                      now={now}
                      fav={favorites.includes(repo.id)}
                      showLabel={multiAccount}
                      onFav={toggleFav}
                    />
                  ))}
                </section>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}

function About({ onClose }: { onClose: () => void }) {
  return (
    <div className="about-backdrop" onClick={onClose}>
      <div className="about" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="About Pipelines">
        <img src={appIcon} alt="" width={96} height={96} />
        <div className="about-name">Pipelines</div>
        <div className="about-version">Version {__APP_VERSION__}</div>
        <div className="about-credit">Created by Rasesh Bhavsar</div>
        <button className="link" onClick={() => api.openUrl("https://github.com/RaseshBhavsarDev")}>
          github.com/RaseshBhavsarDev <Icon name="arrow-up-right" />
        </button>
        <div className="about-copy">© 2026 Rasesh Bhavsar</div>
        <button className="btn" onClick={onClose} autoFocus>
          OK
        </button>
      </div>
    </div>
  );
}

function Tile({
  label,
  value,
  tone,
  icon,
  unit,
  onClick,
}: {
  label: string;
  value: number;
  tone: string;
  icon: string;
  /** true: Pipelines view, where each repo's latest pipeline is counted. */
  unit: boolean;
  onClick: () => void;
}) {
  return (
    <button className={`tile tile-btn ${value > 0 ? `tile-${tone}` : ""}`} onClick={onClick}>
      <div className="tile-top">
        <span className="tile-label">{label}</span>
        <Icon name={icon} className={`tone-${tone}`} />
      </div>
      <div className="tile-value">{value}</div>
      <div className="tile-foot">{unit ? (value === 1 ? "latest pipeline" : "latest pipelines") : value === 1 ? "branch" : "branches"}</div>
    </button>
  );
}

function Empty({ title, body, action }: { title: string; body: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="empty">
      <div className="empty-title">{title}</div>
      <div className="empty-body">{body}</div>
      {action && (
        <button className="btn primary" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  );
}

const RepoCard = memo(function RepoCard({
  repo,
  branches,
  pipelines,
  now,
  fav,
  showLabel,
  onFav,
}: {
  repo: Repo;
  branches: Branch[];
  /** Set in the Pipelines view: rows are pipelines with stages instead of branches. */
  pipelines: Pipeline[] | null;
  now: number;
  fav: boolean;
  showLabel: boolean;
  onFav: (id: string) => void;
}) {
  const providerName = repo.provider === "github" ? "GitHub" : "GitLab";
  const [owner, ...rest] = repo.name.split("/");
  return (
    <article className="card">
      <header className="card-head">
        <button className={`star ${fav ? "on" : ""}`} onClick={() => onFav(repo.id)} title={fav ? "Remove from Favorites" : "Add to Favorites"}>
          <Icon name={fav ? "star-fill" : "star"} />
        </button>
        <div className="repo-name">
          <span className="repo-owner">{rest.length ? `${owner}/` : ""}</span>
          <span className="repo-short">{rest.length ? rest.join("/") : owner}</span>
        </div>
        <span className={`tag tag-${repo.provider}`}>
          <Icon name={repo.provider} />
          {providerName}
          {showLabel && <span className="tag-label">· {repo.accountLabel}</span>}
        </span>
        {pipelines && <span className="card-note">Last {repo.pipelines.length} pipelines</span>}
        <div className="card-head-spacer" />
        <button className="link" onClick={() => api.openUrl(repo.webUrl)}>
          Open in {providerName} <Icon name="arrow-up-right" />
        </button>
      </header>
      {pipelines ? (
        <div className="rows">
          {pipelines.map((p) => (
            <PipelineRow key={p.id} p={p} now={now} />
          ))}
        </div>
      ) : (
      <div className="rows">
        {branches.map((b) => (
          <div key={b.name} className="row" onDoubleClick={() => api.openUrl(b.url)} title="Double-click to open this run">
            <div className="col-branch">
              <span className="branch-chip" title={b.name}>
                <Icon name="branch" />
                <span className="branch-name">{b.name}</span>
              </span>
            </div>
            <div className="col-status">
              <span className={`status status-${b.status}`}>
                <span className="status-dot" />
                {STATUS_LABEL[b.status]}
              </span>
            </div>
            <div className="col-detail">
              {b.stage && (b.status === "running" || b.status === "failed") ? (
                <span className="stage">{b.stage}</span>
              ) : null}
              <span className="commit" title={b.commitMessage}>
                {b.commitMessage || "—"}
              </span>
            </div>
            <TriggerCell t={b.trigger} commit={b.commitMessage} />
            <div className="col-duration">
              {b.durationSecs != null && (
                <>
                  <Icon name="clock" />
                  {fmtDuration(b.durationSecs)}
                </>
              )}
            </div>
            <div className="col-history">
              {Array.from({ length: 5 - b.history.length }).map((_, i) => (
                <span key={`e${i}`} className="hist hist-empty" />
              ))}
              {b.history.map((h, i) => (
                <button
                  key={i}
                  className={`hist hist-${h.status}`}
                  title={STATUS_LABEL[h.status]}
                  onClick={() => h.url !== "#" && api.openUrl(h.url)}
                />
              ))}
            </div>
            <div className="col-time">{timeAgo(b.updatedAt, now)}</div>
            <button className="row-open" onClick={() => api.openUrl(b.url)} title="Open run">
              <Icon name="chevron" />
            </button>
          </div>
        ))}
      </div>
      )}
    </article>
  );
});

const STAGE_ICON: Record<Status, string> = {
  passed: "✓",
  failed: "✕",
  running: "●",
  pending: "○",
  skipped: "–",
  canceled: "–",
  manual: "▸",
};

function stageTip(s: { name: string; status: Status; jobs: number; failedJob: string | null; durationSecs: number | null }): string {
  const parts = [`${s.name}: ${STATUS_LABEL[s.status]}`, `${s.jobs} job${s.jobs === 1 ? "" : "s"}`];
  if (s.durationSecs != null) parts.push(fmtDuration(s.durationSecs));
  if (s.failedJob) parts.push(`failed: ${s.failedJob}`);
  return parts.join(" · ");
}

function PipelineRow({ p, now }: { p: Pipeline; now: number }) {
  return (
    <div className="prow" onDoubleClick={() => api.openUrl(p.url)} title="Double-click to open this run">
      <div>
        <span className={`status status-${p.status}`}>
          <span className="status-dot" />
          {STATUS_LABEL[p.status]}
        </span>
      </div>
      <div className="pnum" title={p.workflow ?? undefined}>
        {p.number}
      </div>
      <div className="col-branch">
        <span className="branch-chip" title={p.branch}>
          <Icon name="branch" />
          <span className="branch-name">{p.branch}</span>
        </span>
      </div>
      <div className="pmid">
        <span className="commit" title={p.commitMessage}>
          {p.workflow && <span className="pwf">{p.workflow}</span>}
          {p.commitMessage || "—"}
        </span>
        <span className="track">
          {p.stages.map((s, i) => (
            <span key={s.name} className="track-item">
              {i > 0 && <span className="sp-arr">›</span>}
              <button className={`sp sp-${s.status}`} title={stageTip(s)} onClick={() => api.openUrl(p.url)}>
                <b>{STAGE_ICON[s.status]}</b>
                {s.name}
              </button>
            </span>
          ))}
        </span>
      </div>
      <TriggerCell t={p.trigger} commit={p.commitMessage} />
      <div className="col-duration">
        {p.durationSecs != null && (
          <>
            <Icon name="clock" />
            {fmtDuration(p.durationSecs)}
          </>
        )}
      </div>
      <div className="col-time">{timeAgo(p.updatedAt, now)}</div>
      <button className="row-open" onClick={() => api.openUrl(p.url)} title="Open run">
        <Icon name="chevron" />
      </button>
    </div>
  );
}
