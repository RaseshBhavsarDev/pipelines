# Pipelines

macOS app (Tauri 2, Rust, React) that shows GitHub Actions and GitLab pipeline status for every branch of your repos in one window, with a menu bar icon that turns red when something fails.

- Filters for Failing, Running, Passing and Triggered by me, plus per-account sources and favorites
- One row per branch: status, stage or commit, who triggered it, duration, last 5 runs, time ago
- Several GitHub and GitLab accounts at once (e.g. Personal and Work), gitlab.com or self-hosted
- Tokens stored only in the macOS Keychain
- Auto refresh from 15 seconds, with ETag caching and rate-limit backoff

## Install
Download the `.dmg` from [Releases](../../releases), open it and drag Pipelines to Applications. The app isn't signed, so the first time right-click it and choose **Open**. Apple Silicon only for now.

## Setup

1. In **Accounts**, add any number of GitHub and GitLab accounts (e.g. Personal, Work). GitHub: classic token with `repo` + `workflow`, or fine-grained with Actions + Metadata read. GitLab: server URL + token with `read_api`. Tokens live only in the macOS Keychain (service `dev.rasesh.pipelines`, one item per account); labels and server URLs are kept in the app's local storage.
   Auto refresh: 15s to 10m (default 30s). Hidden window polls at most every 2 minutes; rate limits double the wait (up to 16x). Requests use ETags, so unchanged GitHub data doesn't use up the rate limit.
2. The menu bar icon turns red with a count when any branch's latest pipeline fails. Closing the window keeps it running in the menu bar; quit from the menu bar icon.

## Build
```
npm install
npm run dmg      # writes release/*.dmg and release/Pipelines.app
```
Cargo can't use a build folder whose path contains `:`, so `scripts/build-dmg.sh` compiles in `$TMPDIR/pipelines-target` and copies the result back.

`npm run dev` shows the UI in a browser with sample data.

Requires Node 20+, Rust (rustup) and the Xcode command line tools.

## License
[MIT](LICENSE) © 2026 Rasesh Bhavsar. Fork it, change it and build your own.

Created by [Rasesh Bhavsar](https://github.com/RaseshBhavsarDev).
