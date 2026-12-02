// Sample data shown only when the UI runs in a plain browser (design preview), never in the app.
import type { Account, Branch, FetchResult, Repo, RepoInfo, Status } from "./types";

const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const h = (...s: Status[]) => s.map((status) => ({ status, url: "#" }));
const people = [
  { username: "RaseshBhavsarDev", name: "Rasesh Bhavsar", isMe: true },
  { username: "maya-k", name: "Maya Kapoor", isMe: false },
  { username: "jdoe", name: "Jordan Doe", isMe: false },
];
let n = 0;
const b = (name: string, status: Status, msg: string, stage: string | null, dur: number, m: number, hist: Status[]): Branch => {
  const p = people[n++ % people.length];
  const action = msg.startsWith("Merge") ? "merged" : n === 7 ? "scheduled" : "pushed";
  return {
    name, status, commitMessage: msg, stage, durationSecs: dur, updatedAt: ago(m), url: "#", history: h(...hist),
    trigger: action === "scheduled"
      ? { username: null, name: null, action, shortSha: "9f2c1ab", isMe: false }
      : { ...p, action, shortSha: "4be81d0" },
  };
};

export function demoData(): FetchResult {
  const repos: Repo[] = [
    { id: "github:acme/web-app", accountId: "gh-work", accountLabel: "Work", name: "acme/web-app", provider: "github", webUrl: "#", defaultBranch: "main", branches: [
      b("main", "passed", "Bump react-router to 6.26", null, 312, 4, ["passed", "passed", "failed", "passed", "passed"]),
      b("feat/checkout-v2", "failed", "Add Apple Pay button", "CI › e2e-tests", 845, 12, ["passed", "running", "failed", "failed", "failed"]),
      b("fix/nav-flicker", "running", "Debounce resize handler", "CI › build", 95, 1, ["passed", "passed", "passed", "passed", "running"]),
    ]},
    { id: "gitlab:42", accountId: "gl-work", accountLabel: "Work", name: "platform/payments-api", provider: "gitlab", webUrl: "#", defaultBranch: "main", branches: [
      b("main", "passed", "Merge branch 'retry-webhooks'", null, 1260, 35, ["passed", "passed", "passed", "passed", "passed"]),
      b("release/2.4", "running", "Prepare 2.4.1", "deploy › staging", 410, 3, ["passed", "failed", "passed", "passed", "running"]),
    ]},
    { id: "github:acme/ios-client", accountId: "gh-personal", accountLabel: "Personal", name: "acme/ios-client", provider: "github", webUrl: "#", defaultBranch: "develop", branches: [
      b("develop", "failed", "Migrate to Swift 6 concurrency", "Build › xcodebuild", 1984, 58, ["passed", "passed", "passed", "failed", "failed"]),
    ]},
    { id: "gitlab:77", accountId: "gl-work", accountLabel: "Work", name: "infra/terraform-live", provider: "gitlab", webUrl: "#", defaultBranch: "main", branches: [
      b("main", "passed", "Scale worker pool to 6", null, 188, 240, ["passed", "canceled", "passed", "passed", "passed"]),
    ]},
  ];
  return { repos, successRate7d: 0.86, runs7d: 142, errors: [], rateLimited: false, fetchedAt: new Date().toISOString() };
}

const w = (id: string, name: string) => ({ id, name, webUrl: "#", defaultBranch: "main" });
export const demoAccounts: Account[] = [
  { id: "gh-personal", label: "Personal", provider: "github", repos: [w("acme/ios-client", "acme/ios-client")], repoTotal: 23 },
  { id: "gh-work", label: "Work", provider: "github", repos: [w("acme/web-app", "acme/web-app")], repoTotal: 58 },
  { id: "gl-work", label: "Work", provider: "gitlab", baseUrl: "https://gitlab.com", repos: [w("42", "platform/payments-api"), w("77", "infra/terraform-live")], repoTotal: 142 },
];

export function demoRepoList(account: Account): RepoInfo[] {
  const names =
    account.provider === "gitlab"
      ? ["platform/payments-api", "platform/docs", "platform/billing", "infra/terraform-live", "infra/ansible", "10xd/web-portal", "10xd/api-gateway", "10xd/mobile-app", "10xd/old-landing"]
      : ["acme/web-app", "acme/ios-client", "acme/design-system", "acme/marketing-site", "acme/old-prototype", "rasesh/dotfiles"];
  return names.map((name, i) => ({
    id: account.provider === "gitlab" ? (name === "platform/payments-api" ? "42" : name === "infra/terraform-live" ? "77" : String(100 + i)) : name,
    name,
    group: name.split("/")[0],
    webUrl: "#",
    defaultBranch: "main",
    lastActivity: ago(i * i * 600),
  }));
}
