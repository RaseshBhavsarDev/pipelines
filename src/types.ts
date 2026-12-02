export type Status = "passed" | "failed" | "running" | "canceled" | "skipped" | "manual";
export type Provider = "github" | "gitlab";

export interface HistoryItem {
  status: Status;
  url: string;
}

export interface Branch {
  name: string;
  status: Status;
  commitMessage: string;
  stage: string | null;
  durationSecs: number | null;
  updatedAt: string;
  url: string;
  history: HistoryItem[];
  trigger: Trigger | null;
}

export interface Trigger {
  username: string | null;
  name: string | null;
  action: "pushed" | "merged" | "scheduled" | "manual" | "PR" | "API" | "triggered";
  shortSha: string;
  isMe: boolean;
}

export interface Repo {
  id: string;
  name: string;
  provider: Provider;
  accountId: string;
  accountLabel: string;
  webUrl: string;
  defaultBranch: string | null;
  branches: Branch[];
}

export interface FetchResult {
  repos: Repo[];
  successRate7d: number | null;
  runs7d: number;
  errors: string[];
  rateLimited: boolean;
  fetchedAt: string;
}

export interface Account {
  id: string;
  label: string;
  provider: Provider;
  /** GitLab only: https://gitlab.com or a self-hosted server. */
  baseUrl?: string;
  /** Repos picked in the repo picker. Nothing is fetched until at least one is picked. */
  repos?: WatchedRepo[];
  /** How many repos the token could see the last time the picker loaded. */
  repoTotal?: number;
}

export interface WatchedRepo {
  /** GitHub: owner/name. GitLab: numeric project id. */
  id: string;
  name: string;
  webUrl: string;
  defaultBranch: string | null;
}

export interface RepoInfo extends WatchedRepo {
  group: string;
  lastActivity: string | null;
}
