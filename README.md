<p align="center"><img src="docs/img/icon.png" width="96" alt="Pipelines icon"></p>
<h1 align="center">Pipelines</h1>
<p align="center"><b>Mac app to monitor GitHub Actions and GitLab CI pipelines in one place.</b><br>Every branch, every repo, with a menu bar icon that turns red when a build fails.</p>

<p align="center">
  <a href="https://github.com/RaseshBhavsarDev/pipelines/releases/latest"><img src="https://img.shields.io/github/v/release/RaseshBhavsarDev/pipelines?label=release" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/platform-macOS%2011%2B%20(Apple%20Silicon)-lightgrey" alt="Platform: macOS">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/RaseshBhavsarDev/pipelines" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/built%20with-Tauri%20%2B%20Rust%20%2B%20React-24C8DB" alt="Built with Tauri, Rust and React">
</p>

<p align="center">
  <a href="https://github.com/RaseshBhavsarDev/pipelines/releases/latest"><b>⬇ Download the .dmg</b></a> ·
  <a href="https://raseshbhavsardev.github.io/pipelines/">Website</a>
</p>

![Pipelines showing GitHub and GitLab pipelines for each branch](docs/img/dark.png)

## Features
- **GitHub Actions and GitLab CI together**, on gitlab.com or a self-hosted server
- **Two views, one toggle**: Branches (the last 5 active branches per repo) or Pipelines (the last 5 pipelines per repo with every stage in order)
- **One row per branch**: status, current stage or commit message, who triggered it, duration, the last 5 runs and how long ago
- **Filters** for Failing, Running, Passing and Triggered by me, plus search, favorites and per-account sources
- **Watch only what you pick**: choose repos per account in a searchable picker, so refreshes stay fast and clear of API rate limits
- **Multiple accounts** at once, e.g. Personal and Work on both GitHub and GitLab
- **Menu bar alert**: the icon turns red with a count when any branch's latest pipeline fails
- **Optional in-app updates**: a quiet banner when a new version is out; install with one click, remind me later, or skip that version. Daily check can be turned off
- **Private**: tokens are stored only in the macOS Keychain and sent only to GitHub or your GitLab server
- **Lightweight**: about 30 MB of memory and near-zero CPU when idle; refresh from every 15 seconds with ETag caching and rate-limit backoff

| Light mode | Accounts | Repo picker |
|---|---|---|
| ![Light mode](docs/img/light.png) | ![Accounts](docs/img/accounts-light.png) | ![Repo picker](docs/img/picker.png) |

## Install
Download the `.dmg` from [Releases](../../releases), open it and drag Pipelines to Applications. The app isn't signed by Apple, so the first time right-click it and choose **Open**. Apple Silicon only for now.

From 0.5.0 on, you only download once: new versions show up inside the app (Pipelines › Check for Updates…), and nothing installs until you press Install. Updates are signed, and the app refuses any update not signed with the project's key.

## Setup

1. In **Accounts**, add any number of GitHub and GitLab accounts (e.g. Personal, Work). GitHub: classic token with `repo` + `workflow`, or fine-grained with Actions + Metadata read. GitLab: server URL + token with `read_api`. Tokens live only in the macOS Keychain (service `dev.rasesh.pipelines`, one item per account); labels and server URLs are kept in the app's local storage.
   Auto refresh: 15s to 10m (default 30s). Hidden window polls at most every 2 minutes; rate limits double the wait (up to 16x). Requests use ETags, so unchanged GitHub data doesn't use up the rate limit.
2. The menu bar icon turns red with a count when any branch's latest pipeline fails. Closing the window keeps it running in the menu bar; quit from the menu bar icon.

## Release (maintainer)
1. Bump `version` in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`.
2. Write `release-notes/<version>.md` (shown in the in-app update sheet and on GitHub).
3. Commit, then run `npm run release`. It asks for the update-signing key password (`~/.tauri/pipelines.key`), builds, signs, and publishes the `.dmg`, `Pipelines.app.tar.gz` and `latest.json` to a GitHub release. Installed apps pick it up from `releases/latest/download/latest.json`.

## Build
```
npm install
npm run dmg      # writes release/*.dmg and release/Pipelines.app
```
Cargo can't use a build folder whose path contains `:`, so `scripts/build-dmg.sh` compiles in `$TMPDIR/pipelines-target` and copies the result back.

`npm run dev` shows the UI in a browser with sample data (add `?shot` to hide the preview banner, `&view=accounts` or `&about` for other screens). The screenshots in `docs/img` are made that way, so they never contain real accounts.

Requires Node 20+, Rust (rustup) and the Xcode command line tools.

## License
[MIT](LICENSE) © 2026 Rasesh Bhavsar. Fork it, change it and build your own.

Created by [Rasesh Bhavsar](https://github.com/RaseshBhavsarDev).
