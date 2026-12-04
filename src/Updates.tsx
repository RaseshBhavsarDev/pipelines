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
      version: "0.6.1",
      currentVersion: __APP_VERSION__,
      notes:
        "- New: Branches or Pipelines. Flip each repo card between its last 5 branches and its last 5 pipelines, with every stage in order\n- Stage chips show **build › test › deploy** in colour; hover one for its jobs, time and the job that failed\n- In the Pipelines view, Failing / Running / Passing go by each repo's latest pipeline\n- The app remembers the view you used last\n- Finished pipelines are cached, so the `Pipelines` view adds very few API calls",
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

/** **bold** and `code` in release notes, rendered as elements (never as HTML). */
function Inline({ text }: { text: string }) {
  const parts = text.split(/(\*\*.+?\*\*|`.+?`)/g).filter(Boolean);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("**") && p.endsWith("**") ? (
          <b key={i}>{p.slice(2, -2)}</b>
        ) : p.startsWith("`") && p.endsWith("`") ? (
          <code key={i}>{p.slice(1, -1)}</code>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

/** Bullets become items, other lines a closing note; the first item becomes the headline card. */
function parseNotes(text: string) {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  const isItem = (l: string) => /^[-*•]\s/.test(l);
  const items = lines.filter(isItem).map((l) => l.replace(/^[-*•]\s*/, ""));
  const paras = lines.filter((l) => !isItem(l));
  let hero: { t: string; d: string } | null = null;
  if (items.length) {
    const first = items.shift()!.replace(/^New:\s*/i, "");
    const m = first.match(/^(.{2,48}?)[:.]\s+(.*)$/);
    hero = m ? { t: m[1].trim(), d: m[2].charAt(0).toUpperCase() + m[2].slice(1) } : { t: first, d: "" };
  }
  return { hero, items, paras };
}

const mb = (n: number) => `${(n / 1_048_576).toFixed(1)} MB`;
const SHOW = 3;

function releasedOn(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : ` · released ${d.getDate()} ${d.toLocaleString("en-GB", { month: "short" })}`;
}

export function UpdateSheet({ u }: { u: Updater }) {
  const [progress, setProgress] = useState<{ done: number; total: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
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

  const head = (title: string, sub: string) => (
    <div className="us-head">
      <img src={appIcon} alt="" />
      <div>
        <div className="us-title">{title}</div>
        <div className="us-sub">{sub}</div>
      </div>
    </div>
  );
  const autoBox = (
    <label className="us-auto">
      <input type="checkbox" checked={u.autoCheck} onChange={(e) => u.setAutoCheck(e.target.checked)} /> Check for updates
      automatically, once a day
    </label>
  );

  let content;
  if (u.sheet === "uptodate") {
    content = (
      <>
        {head("You’re up to date", `Pipelines ${__APP_VERSION__} is the latest version.`)}
        <div className="us-foot">
          <div className="us-row">
            {autoBox}
            <span className="us-sp" />
            <button className="us-btn primary" onClick={() => u.setSheet(null)} autoFocus>
              OK
            </button>
          </div>
        </div>
      </>
    );
  } else if (u.sheet === "error" || !u.update) {
    content = (
      <>
        {head("Couldn’t check for updates", "Pipelines will try again tomorrow.")}
        <div className="us-body">
          <div className="us-err">{u.checkError}</div>
        </div>
        <div className="us-foot">
          <div className="us-row">
            {autoBox}
            <span className="us-sp" />
            <button className="us-btn" onClick={u.checkNow} disabled={u.checking}>
              Try again
            </button>
            <button className="us-btn primary" onClick={() => u.setSheet(null)} autoFocus>
              OK
            </button>
          </div>
        </div>
      </>
    );
  } else {
    const up = u.update;
    const p = parseNotes(up.notes);
    const shown = open ? p.items : p.items.slice(0, SHOW);
    const hidden = p.items.length - shown.length;
    const pct = progress?.total ? Math.min(100, (progress.done / progress.total) * 100) : 0;
    content = (
      <>
        {head(`Pipelines ${up.version} is available`, `You have ${up.currentVersion}${releasedOn(up.date)}`)}
        <div className="us-body">
          {p.hero && (
            <div className="us-hero">
              <span className="ic" aria-hidden="true">
                ✦
              </span>
              <div className="t">
                <Inline text={p.hero.t} />
                <span className="us-pill">New</span>
              </div>
              {p.hero.d && (
                <div className="d">
                  <Inline text={p.hero.d} />
                </div>
              )}
            </div>
          )}
          {p.items.length > 0 && (
            <>
              <div className="us-lbl">Also in this update</div>
              <ul className="us-items">
                {shown.map((it, i) => (
                  <li key={i}>
                    <Inline text={it} />
                  </li>
                ))}
              </ul>
            </>
          )}
          {hidden > 0 ? (
            <button className="us-more" onClick={() => setOpen(true)}>
              Show {hidden} more
            </button>
          ) : open && p.items.length > SHOW ? (
            <button className="us-more" onClick={() => setOpen(false)}>
              Show less
            </button>
          ) : null}
          {p.paras.map((x, i) => (
            <p key={i} className="us-note">
              <Inline text={x} />
            </p>
          ))}
          {error && <div className="us-err">Update failed: {error}</div>}
        </div>
        {progress ? (
          <div className="us-foot">
            <div className="us-prog">
              <div className="us-row">
                <span>{progress.total && progress.done >= progress.total ? "Installing…" : "Downloading…"}</span>
                <span className="us-sp" />
                <span>
                  {mb(progress.done)}
                  {progress.total ? ` of ${mb(progress.total)}` : ""}
                </span>
              </div>
              <div className="us-meter">
                <span style={{ width: `${progress.total ? pct : 15}%` }} />
              </div>
            </div>
            <div className="us-row">
              <span className="us-sp" />
              <button className="us-btn primary" disabled>
                Install &amp; restart
              </button>
            </div>
          </div>
        ) : (
          <div className="us-foot">
            {autoBox}
            <div className="us-row">
              <button className="us-btn ghost" onClick={u.skip}>
                Skip this version
              </button>
              <span className="us-sp" />
              <button className="us-btn" onClick={u.later}>
                Later
              </button>
              <button className="us-btn primary" onClick={install} autoFocus>
                Install &amp; restart
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="about-backdrop" onClick={close}>
      <div className="us-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Software update">
        {content}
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
