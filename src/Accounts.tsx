import { useEffect, useState } from "react";
import { api } from "./api";
import type { Account, Provider } from "./types";
import { Icon } from "./Icons";

export const REFRESH_OPTIONS = [15, 30, 60, 120, 300, 600];
export const fmtInterval = (s: number) => (s < 60 ? `${s}s` : `${s / 60}m`);

interface Props {
  accounts: Account[];
  setAccounts: (a: Account[]) => void;
  refreshSecs: number;
  setRefreshSecs: (v: number) => void;
  onChanged: () => void;
  onChooseRepos: (accountId: string) => void;
}

const newId = (p: Provider) => `${p === "github" ? "gh" : "gl"}-${crypto.randomUUID().slice(0, 8)}`;

export function Accounts({ accounts, setAccounts, refreshSecs, setRefreshSecs, onChanged, onChooseRepos }: Props) {
  const update = (id: string, patch: Partial<Account>) =>
    setAccounts(accounts.map((a) => (a.id === id ? { ...a, ...patch } : a)));

  const add = (provider: Provider) => {
    const n = accounts.filter((a) => a.provider === provider).length;
    setAccounts([
      ...accounts,
      {
        id: newId(provider),
        provider,
        label: n === 0 ? "Personal" : n === 1 ? "Work" : `Account ${n + 1}`,
        ...(provider === "gitlab" ? { baseUrl: "https://gitlab.com" } : {}),
      },
    ]);
  };

  const remove = async (a: Account) => {
    await api.deleteToken(a.id);
    setAccounts(accounts.filter((x) => x.id !== a.id));
    onChanged();
  };

  return (
    <div className="accounts">
      <p className="accounts-intro">
        Add as many accounts as you like, for example a Personal and a Work account on each service. Tokens are stored in
        your macOS Keychain and are only sent to GitHub or to that account's GitLab server.
      </p>

      {accounts.map((a) => (
        <AccountCard
          key={a.id}
          account={a}
          onUpdate={(p) => update(a.id, p)}
          onRemove={() => remove(a)}
          onChanged={onChanged}
          onChooseRepos={() => onChooseRepos(a.id)}
        />
      ))}

      <div className="add-row">
        <button className="btn" onClick={() => add("github")}>
          <Icon name="github" /> Add GitHub account
        </button>
        <button className="btn" onClick={() => add("gitlab")}>
          <Icon name="gitlab" /> Add GitLab account
        </button>
      </div>

      <section className="acct-card">
        <div className="acct-head">
          <Icon name="refresh" />
          <h3>Auto refresh</h3>
        </div>
        <div className="seg">
          {REFRESH_OPTIONS.map((s) => (
            <button key={s} className={s === refreshSecs ? "on" : ""} onClick={() => setRefreshSecs(s)}>
              {fmtInterval(s)}
            </button>
          ))}
        </div>
        <p className="field-help">
          While the window is closed the app keeps checking from the menu bar at a slower pace (every 2 minutes or your
          setting, whichever is longer). If GitHub or GitLab reports a rate limit, the app waits longer between checks
          until it clears.
        </p>
      </section>
    </div>
  );
}

function AccountCard({
  account,
  onUpdate,
  onRemove,
  onChanged,
  onChooseRepos,
}: {
  account: Account;
  onUpdate: (p: Partial<Account>) => void;
  onRemove: () => void;
  onChanged: () => void;
  onChooseRepos: () => void;
}) {
  const { id, provider } = account;
  const [saved, setSaved] = useState<boolean | null>(null);
  const [token, setToken] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const base = (account.baseUrl || "https://gitlab.com").replace(/\/+$/, "");
  const createUrl =
    provider === "github"
      ? "https://github.com/settings/tokens/new?scopes=repo,workflow&description=Pipelines%20app"
      : `${base}/-/user_settings/personal_access_tokens?name=Pipelines%20app&scopes=read_api`;

  useEffect(() => {
    api.hasToken(id).then(setSaved);
  }, [id]);

  const test = async () => {
    setBusy(true);
    try {
      setMsg({ kind: "ok", text: `Connected as ${await api.testConnection(account)}` });
    } catch (e) {
      setMsg({ kind: "err", text: String(e) });
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      await api.saveToken(id, token);
      setToken("");
      setSaved(true);
      onChanged();
    } catch (e) {
      setMsg({ kind: "err", text: String(e) });
      setBusy(false);
      return;
    }
    setBusy(false);
    await test();
    // First token for this account: go straight to picking repos.
    if (!account.repos?.length) onChooseRepos();
  };

  return (
    <section className="acct-card">
      <div className="acct-head">
        <Icon name={provider} />
        <input
          className="label-input"
          value={account.label}
          onChange={(e) => onUpdate({ label: e.target.value })}
          onBlur={onChanged}
          placeholder="Label, e.g. Work"
          maxLength={24}
          aria-label="Account label"
        />
        <span className="acct-provider">{provider === "github" ? "GitHub" : "GitLab"}</span>
        <div className="card-head-spacer" />
        <span className={`pill ${saved ? "pill-ok" : ""}`}>{saved ? "Token in Keychain" : "No token"}</span>
      </div>
      {provider === "gitlab" && (
        <label className="field">
          <span className="field-label">Server URL</span>
          <input
            value={account.baseUrl ?? ""}
            onChange={(e) => onUpdate({ baseUrl: e.target.value })}
            onBlur={onChanged}
            placeholder="https://gitlab.com"
            spellCheck={false}
          />
          <span className="field-help">https://gitlab.com, or a self-hosted address such as https://gitlab.yourcompany.com</span>
        </label>
      )}
      <label className="field">
        <span className="field-label">Personal access token</span>
        <div className="field-row">
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={saved ? "Paste a new token to replace the saved one" : "Paste token"}
            spellCheck={false}
            autoComplete="off"
            onKeyDown={(e) => e.key === "Enter" && token.trim() && save()}
          />
          <button className="btn primary" disabled={!token.trim() || busy} onClick={save}>
            Save
          </button>
        </div>
        <span className="field-help">
          {provider === "github"
            ? "Classic token with the repo and workflow scopes, or a fine-grained token with read access to Actions and Metadata."
            : "Personal access token with the read_api scope."}{" "}
          <button className="link inline" onClick={() => api.openUrl(createUrl)}>
            Create a token
          </button>
        </span>
      </label>
      {saved && (
        <div className="watch-row">
          <span>
            Watching{" "}
            <b>
              {account.repos?.length ?? 0}
              {account.repoTotal ? ` of ${account.repoTotal}` : ""}
            </b>{" "}
            repos
          </span>
          <span className="card-head-spacer" />
          <button className="btn primary" onClick={onChooseRepos}>
            Choose repos…
          </button>
        </div>
      )}
      {saved && (
        <p className="field-help">
          {account.repos?.length
            ? `About ${account.provider === "github" ? account.repos.length + 1 : account.repos.length} API calls per refresh. New repos are not added automatically.`
            : "Pick the repos you want to watch. Nothing is fetched for this account until you do."}
        </p>
      )}
      <div className="acct-actions">
        {saved && (
          <button className="btn" onClick={test} disabled={busy}>
            Test connection
          </button>
        )}
        {confirming ? (
          <>
            <button className="btn danger-solid" onClick={onRemove}>
              Remove and delete token
            </button>
            <button className="btn" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button className="btn danger" onClick={() => setConfirming(true)} disabled={busy}>
            Remove account
          </button>
        )}
        {msg && <span className={`acct-msg ${msg.kind}`}>{msg.text}</span>}
      </div>
    </section>
  );
}
