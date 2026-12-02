// Optional in-app updates. Nothing is downloaded or installed until the user presses Install.
import { useCallback, useEffect, useRef, useState } from "react";
import { inTauri } from "./api";
import { Icon } from "./Icons";
import appIcon from "../src-tauri/icons/128x128@2x.png";

export interface UpdateInfo {
  version: string;
  currentVersion: string;
  notes: string;
  date: string | null;
  install: (onProgress: (done: number, total: number | null) => void) => Promise<void>;
}

const DAY = 86_400_000;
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

async function invoke(cmd: string, args?: Record<string, unknown>) {
  if (!inTauri) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke(cmd, args).catch(() => {});
}

async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (!inTauri) {
    // Browser preview: pretend an update exists only when asked to (?update) for screenshots.
    if (!new URLSearchParams(location.search).has("update")) return null;
    return {
      version: "0.5.1",
      currentVersion: __APP_VERSION__,
      notes: "- macOS notifications when a pipeline fails or recovers\n- Faster GitLab refresh for large groups\n- Fixed: branch names with slashes in links",
      date: new Date().toISOString(),
      install: async () => {},
    };
  }
  const { check } = await import("@tauri-apps/plugin-updater");
  const u = await check();
  if (!u) return null;
  return {
    version: u.version,
    currentVersion: u.currentVersion,
    notes: u.body ?? "",
    date: u.date ?? null,
    install: async (onProgress) => {
      let total: number | null = null;
      let done = 0;
      await u.downloadAndInstall((e) => {
        if (e.event === "Started") total = e.data.contentLength ?? null;
        if (e.event === "Progress") {
          done += e.data.chunkLength;
          onProgress(done, total);
        }
      });
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    },
  };
}

export function useUpdater() {
  const [autoCheck, setAutoCheckState] = useState<boolean>(() => LS.get("autoUpdateCheck", true));
  const [lastChecked, setLastChecked] = useState<number>(() => LS.get("lastUpdateCheck", 0));
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [snoozedUntil, setSnoozedUntil] = useState<number>(() => LS.get("updateSnoozedUntil", 0));
  const [sheet, setSheet] = useState<"update" | "uptodate" | "error" | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const busy = useRef(false);

  const setAutoCheck = (v: boolean) => {
    LS.set("autoUpdateCheck", v);
    setAutoCheckState(v);
  };

  /** manual = from the menu or "Check now": always report back, ignore "skip this version". */
  const runCheck = useCallback(async (manual: boolean) => {
    if (busy.current) return;
    busy.current = true;
    setChecking(true);
    try {
      const u = await checkForUpdate();
      const now = Date.now();
      LS.set("lastUpdateCheck", now);
      setLastChecked(now);
      const skipped = LS.get<string | null>("skippedUpdateVersion", null);
      const relevant = u && (manual || u.version !== skipped) ? u : null;
      setUpdate(relevant);
      invoke("set_update_badge", { version: relevant?.version ?? null });
      if (manual) setSheet(relevant ? "update" : "uptodate");
    } catch (e) {
      if (manual) {
        setCheckError(String(e));
        setSheet("error");
      }
    } finally {
      busy.current = false;
      setChecking(false);
    }
  }, []);

  // Automatic check: shortly after launch, then at most once a day.
  useEffect(() => {
    if (!autoCheck) return;
    const tick = () => {
      if (Date.now() - LS.get("lastUpdateCheck", 0) > DAY) runCheck(false);
    };
    const first = setTimeout(tick, 10_000);
    const id = setInterval(tick, 60 * 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [autoCheck, runCheck]);

  // Menu: "Check for Updates…" and the menu bar's "Update Available…" item.
  useEffect(() => {
    if (!inTauri) {
      if (new URLSearchParams(location.search).has("update")) runCheck(new URLSearchParams(location.search).has("sheet"));
      return;
    }
    const offs: (() => void)[] = [];
    import("@tauri-apps/api/event").then(({ listen }) => {
      listen("check-updates", () => runCheck(true)).then((f) => offs.push(f));
      listen("show-update", () => setSheet("update")).then((f) => offs.push(f));
    });
    return () => offs.forEach((f) => f());
  }, [runCheck]);

  const later = () => {
    const until = Date.now() + DAY;
    LS.set("updateSnoozedUntil", until);
    setSnoozedUntil(until);
    setSheet(null);
  };

  const skip = () => {
    if (update) LS.set("skippedUpdateVersion", update.version);
    setUpdate(null);
    invoke("set_update_badge", { version: null });
    setSheet(null);
  };

  return {
    update,
    showBanner: !!update && Date.now() > snoozedUntil && sheet === null,
    sheet,
    setSheet,
    checkError,
    checking,
    autoCheck,
    setAutoCheck,
    lastChecked,
    checkNow: () => runCheck(true),
    later,
    skip,
  };
}

export type Updater = ReturnType<typeof useUpdater>;

export function UpdateBanner({ u }: { u: Updater }) {
  if (!u.showBanner || !u.update) return null;
  return (
    <div className="update-banner">
      <span className="update-ic">↑</span>
      <span>
        <b>Pipelines {u.update.version} is available</b>
        <span className="picker-sub"> · you have {u.update.currentVersion}</span>
      </span>
      <span className="card-head-spacer" />
      <button className="link" onClick={() => u.setSheet("update")}>
        What's new
      </button>
      <button className="btn" onClick={u.later}>
        Later
      </button>
      <button className="btn primary" onClick={() => u.setSheet("update")}>
        Install &amp; restart
      </button>
    </div>
  );
}

function Notes({ text }: { text: string }) {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  if (!lines.length) return null;
  return (
    <div className="update-notes">
      <b>What's new</b>
      <ul>
        {lines.map((l, i) => (
          <li key={i}>{l.replace(/^[-*•]\s*/, "").replace(/\*\*/g, "")}</li>
        ))}
      </ul>
    </div>
  );
}

const mb = (n: number) => `${(n / 1_048_576).toFixed(1)} MB`;

export function UpdateSheet({ u }: { u: Updater }) {
  const [progress, setProgress] = useState<{ done: number; total: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!u.sheet) return null;
  const close = () => !progress && u.setSheet(null);

  const install = async () => {
    if (!u.update) return;
    setError(null);
    setProgress({ done: 0, total: null });
    try {
      await u.update.install((done, total) => setProgress({ done, total }));
    } catch (e) {
      setError(String(e));
      setProgress(null);
    }
  };

  return (
    <div className="about-backdrop" onClick={close}>
      <div className="update-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Software update">
        <div className="update-head">
          <img src={appIcon} alt="" width={52} height={52} />
          <div>
            {u.sheet === "update" && u.update ? (
              <>
                <b>A new version of Pipelines is available</b>
                <div className="picker-sub">
                  Version {u.update.version} · you have {u.update.currentVersion}
                </div>
              </>
            ) : u.sheet === "uptodate" ? (
              <>
                <b>You're up to date</b>
                <div className="picker-sub">Pipelines {__APP_VERSION__} is the latest version.</div>
              </>
            ) : (
              <>
                <b>Couldn't check for updates</b>
                <div className="picker-sub acct-msg err">{u.checkError}</div>
              </>
            )}
          </div>
        </div>

        {u.sheet === "update" && u.update && (
          <>
            <Notes text={u.update.notes} />
            {progress && (
              <div className="update-progress">
                <span className="picker-sub">{progress.total && progress.done >= progress.total ? "Installing…" : "Downloading…"}</span>
                <span className="meter-mini wide">
                  <span style={{ width: progress.total ? `${Math.min(100, (progress.done / progress.total) * 100)}%` : "30%" }} />
                </span>
                <span className="picker-sub">
                  {mb(progress.done)}
                  {progress.total ? ` of ${mb(progress.total)}` : ""}
                </span>
              </div>
            )}
            {error && <div className="acct-msg err">Update failed: {error}</div>}
            <div className="update-actions">
              <button className="btn" onClick={u.skip} disabled={!!progress}>
                Skip this version
              </button>
              <span className="card-head-spacer" />
              <button className="btn" onClick={u.later} disabled={!!progress}>
                Remind me later
              </button>
              <button className="btn primary" onClick={install} disabled={!!progress}>
                Install &amp; restart
              </button>
            </div>
          </>
        )}
        {u.sheet !== "update" && (
          <div className="update-actions">
            <span className="card-head-spacer" />
            <button className="btn primary" onClick={() => u.setSheet(null)} autoFocus>
              OK
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function UpdateSettings({ u }: { u: Updater }) {
  const ago = u.lastChecked
    ? (() => {
        const m = Math.round((Date.now() - u.lastChecked) / 60_000);
        return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
      })()
    : "never";
  return (
    <section className="acct-card">
      <div className="acct-head">
        <Icon name="arrow-up-right" />
        <h3>Updates</h3>
      </div>
      <label className="toggle-row">
        <span>Check for updates automatically</span>
        <input type="checkbox" className="switch" checked={u.autoCheck} onChange={(e) => u.setAutoCheck(e.target.checked)} />
      </label>
      <p className="field-help">Checks once a day. Updates are never installed until you press Install.</p>
      <div className="watch-row">
        <span className="picker-sub">
          Version {__APP_VERSION__} · last checked {ago}
        </span>
        <span className="card-head-spacer" />
        <button className="btn" onClick={u.checkNow} disabled={u.checking}>
          {u.checking ? "Checking…" : "Check now"}
        </button>
      </div>
    </section>
  );
}
