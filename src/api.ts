import type { Account, FetchResult, RepoInfo } from "./types";
import { demoData, demoRepoList } from "./demo";

export const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export const api = {
  fetchPipelines: (accounts: Account[]): Promise<FetchResult> =>
    inTauri ? invoke("fetch_pipelines", { accounts }) : Promise.resolve(demoData()),
  hasToken: (accountId: string): Promise<boolean> =>
    inTauri ? invoke("has_token", { accountId }) : Promise.resolve(true),
  saveToken: (accountId: string, token: string): Promise<void> =>
    inTauri ? invoke("save_token", { accountId, token }) : Promise.resolve(),
  deleteToken: (accountId: string): Promise<void> =>
    inTauri ? invoke("delete_token", { accountId }) : Promise.resolve(),
  testConnection: (account: Account): Promise<string> =>
    inTauri ? invoke("test_connection", { account }) : Promise.resolve("demo-user"),
  listRepos: (account: Account): Promise<RepoInfo[]> =>
    inTauri ? invoke("list_repos", { account }) : Promise.resolve(demoRepoList(account)),
  setTrayStatus: (failing: number, running: number): Promise<void> =>
    inTauri ? invoke("set_tray_status", { failing, running }) : Promise.resolve(),
  openUrl: async (url: string) => {
    if (inTauri) {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(url);
    } else window.open(url, "_blank");
  },
  onShowAbout: async (cb: () => void): Promise<() => void> => {
    if (!inTauri) return () => {};
    const { listen } = await import("@tauri-apps/api/event");
    return listen("show-about", cb);
  },
  onRefreshRequested: async (cb: () => void): Promise<() => void> => {
    if (!inTauri) return () => {};
    const { listen } = await import("@tauri-apps/api/event");
    return listen("refresh-requested", cb);
  },
};
