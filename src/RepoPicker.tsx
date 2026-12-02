import { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import type { Account, RepoInfo, Status, WatchedRepo } from "./types";
import { Icon } from "./Icons";
import { fmtInterval } from "./Accounts";

type Tab = "all" | "selected" | "recent";

const RECENT_DAYS = 30;

function ago(iso: string | null): string {
  if (!iso) return "";
  const d = Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (d < 1) return "today";
  if (d === 1) return "yesterday";
  if (d < 30) return `${d} days ago`;
  const m = Math.round(d / 30);
  return m < 12 ? `${m} month${m > 1 ? "s" : ""} ago` : `${Math.round(m / 12)}y ago`;
}

/** Rough API calls one refresh costs: one runs/pipelines list per repo, plus one for GitHub's /user. */
export function callsPerRefresh(provider: Account["provider"], repos: number): number {
  if (repos === 0) return 0;
  return provider === "github" ? repos + 1 : repos;
}

/** GitHub allows 5,000/hour; for GitLab stay well under its per-minute limits. */
function isSafe(provider: Account["provider"], calls: number, refreshSecs: number): boolean {
  const perHour = (calls * 3600) / refreshSecs;
  return provider === "github" ? perHour < 3500 : perHour / 60 < 300;
}

interface Props {
  account: Account;
  refreshSecs: number;
  /** Latest status per repo name, from the current data, for the little dots. */
  statusByName: Map<string, Status>;
  onCancel: () => void;
  onSave: (repos: WatchedRepo[], total: number) => void;
}

export function RepoPicker({ account, refreshSecs, statusByName, onCancel, onSave }: Props) {
  const [all, setAll] = useState<RepoInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set((account.repos ?? []).map((r) => r.id)));
  const [tab, setTab] = useState<Tab>("all");
  const [q, setQ] = useState("");
  const provider = account.provider === "github" ? "GitHub" : "GitLab";

  useEffect(() => {
    api
      .listRepos(account)
      .then(setAll)
      .catch((e) => setError(String(e)));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const groups = useMemo(() => {
    const query = q.trim().toLowerCase();
    const cutoff = Date.now() - RECENT_DAYS * 86_400_000;
    const list = (all ?? []).filter(
      (r) =>
        (!query || r.name.toLowerCase().includes(query)) &&
        (tab !== "selected" || picked.has(r.id)) &&
        (tab !== "recent" || (r.lastActivity && new Date(r.lastActivity).getTime() > cutoff)),
    );
    const map = new Map<string, RepoInfo[]>();
    for (const r of list) {
      const g = r.group || "(no group)";
      if (!map.has(g)) map.set(g, []);
      map.get(g)!.push(r);
    }
    return [...map.entries()];
  }, [all, q, tab, picked]);

  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const toggleGroup = (repos: RepoInfo[]) =>
    setPicked((s) => {
      const n = new Set(s);
      const allOn = repos.every((r) => n.has(r.id));
      for (const r of repos) {
        if (allOn) n.delete(r.id);
        else n.add(r.id);
      }
      return n;
    });

  const calls = callsPerRefresh(account.provider, picked.size);
  const safe = isSafe(account.provider, calls, refreshSecs);

  const save = () => {
    const byId = new Map((all ?? []).map((r) => [r.id, r]));
    const keep = (account.repos ?? []).filter((r) => picked.has(r.id) && !byId.has(r.id));
    const chosen: WatchedRepo[] = [
      ...(all ?? [])
        .filter((r) => picked.has(r.id))
        .map(({ id, name, webUrl, defaultBranch }) => ({ id, name, webUrl, defaultBranch })),
      // Picked earlier but not in today's list (e.g. past the 500-repo listing cap): keep it.
      ...keep,
    ];
    onSave(chosen, all?.length ?? account.repoTotal ?? 0);
  };

  const recentCount = (all ?? []).filter(
    (r) => r.lastActivity && new Date(r.lastActivity).getTime() > Date.now() - RECENT_DAYS * 86_400_000,
  ).length;

  return (
    <div className="about-backdrop" onClick={onCancel}>
      <div className="picker" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Choose repos to watch">
        <div className="picker-head">
          <b>Choose repos to watch</b>
          <span className="picker-sub">
            · {account.label} ({provider})
          </span>
          <span className="card-head-spacer" />
          <span className="picker-sub">{picked.size} selected</span>
        </div>
        <div className="picker-search">
          <Icon name="search" />
          <input autoFocus placeholder={all ? `Search ${all.length} repos` : "Search repos"} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="seg picker-tabs">
          <button className={tab === "all" ? "on" : ""} onClick={() => setTab("all")}>
            All{all ? ` (${all.length})` : ""}
          </button>
          <button className={tab === "selected" ? "on" : ""} onClick={() => setTab("selected")}>
            Selected ({picked.size})
          </button>
          <button className={tab === "recent" ? "on" : ""} onClick={() => setTab("recent")}>
            Recently active{all ? ` (${recentCount})` : ""}
          </button>
        </div>

        <div className="picker-list">
          {error ? (
            <div className="picker-msg err">Couldn't load repos: {error}</div>
          ) : !all ? (
            <div className="picker-msg">
              <Icon name="refresh" className="spin" /> Loading repos from {provider}…
            </div>
          ) : groups.length === 0 ? (
            <div className="picker-msg">{tab === "selected" ? "Nothing selected yet." : "No repos match."}</div>
          ) : (
            groups.map(([g, repos]) => {
              const on = repos.filter((r) => picked.has(r.id)).length;
              return (
                <div key={g}>
                  <div className="picker-group" onClick={() => toggleGroup(repos)}>
                    <span className={`cb ${on === repos.length ? "on" : on ? "part" : ""}`}>{on === repos.length ? "✓" : on ? "–" : ""}</span>
                    <span className="picker-group-name">{g}</span>
                    <span className="card-head-spacer" />
                    <span className="picker-meta">
                      {on} of {repos.length} · {on === repos.length ? "Clear" : "Select all"}
                    </span>
                  </div>
                  {repos.map((r) => {
                    const st = statusByName.get(`${account.provider}:${r.name}`);
                    return (
                      <label key={r.id} className="picker-row">
                        <span className={`cb ${picked.has(r.id) ? "on" : ""}`}>{picked.has(r.id) ? "✓" : ""}</span>
                        <input type="checkbox" checked={picked.has(r.id)} onChange={() => toggle(r.id)} hidden />
                        <span className="picker-name">{r.name}</span>
                        <span className="picker-meta">
                          {st && <span className={`dot dot-${st}`} />}
                          {st ? `${st} · ` : ""}
                          {ago(r.lastActivity)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>

        <div className="picker-foot">
          <span className="meter-mini">
            <span style={{ width: `${Math.min(100, (calls / 40) * 100)}%` }} className={safe ? "" : "warn"} />
          </span>
          <span className={`picker-meta ${safe ? "" : "warn-text"}`}>
            ≈ {calls} calls per refresh · {safe ? `safe at ${fmtInterval(refreshSecs)}` : `try a slower refresh than ${fmtInterval(refreshSecs)}`}
          </span>
          <span className="card-head-spacer" />
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn primary" onClick={save} disabled={!all && !error}>
            Watch {picked.size} repo{picked.size === 1 ? "" : "s"}
          </button>
        </div>
      </div>
    </div>
  );
}
