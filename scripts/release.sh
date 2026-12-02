#!/bin/zsh
# Builds, signs and publishes a release that existing installs can update to.
#   1. Bump "version" in package.json, src-tauri/tauri.conf.json and src-tauri/Cargo.toml
#   2. Write release-notes/<version>.md (shown in the app's update sheet)
#   3. Commit and push, then run: npm run release
# You'll be asked for the update-signing key password. It is never stored.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:$PATH"
REPO="RaseshBhavsarDev/pipelines"
KEY="${PIPELINES_SIGNING_KEY:-$HOME/.tauri/pipelines.key}"

[[ -f "$KEY" ]] || { echo "No update-signing key at $KEY.\nCreate one with: npm run tauri signer generate -- -w ~/.tauri/pipelines.key"; exit 1; }
PUBKEY="$(cat "$KEY.pub")"
CONF_KEY="$(node -p "require('./src-tauri/tauri.conf.json').plugins.updater.pubkey")"
if [[ "$CONF_KEY" == "PLACEHOLDER_SET_BY_RELEASE_SCRIPT" ]]; then
  # First release with this key: record the public key (safe to publish) in the app config.
  node -e '
const fs = require("fs"); const f = "src-tauri/tauri.conf.json";
const c = JSON.parse(fs.readFileSync(f, "utf8")); c.plugins.updater.pubkey = process.argv[1];
fs.writeFileSync(f, JSON.stringify(c, null, 2) + "\n");' "$PUBKEY"
  git add src-tauri/tauri.conf.json
  git commit -qm "Set update-signing public key"
  CONF_KEY="$PUBKEY"
fi
[[ "$PUBKEY" == "$CONF_KEY" ]] || { echo "plugins.updater.pubkey in src-tauri/tauri.conf.json doesn't match $KEY.pub"; exit 1; }

VERSION="$(node -p "require('./package.json').version")"
for f in src-tauri/tauri.conf.json; do
  [[ "$(node -p "require('./$f').version")" == "$VERSION" ]] || { echo "$f version doesn't match $VERSION"; exit 1; }
done
grep -q "^version = \"$VERSION\"" src-tauri/Cargo.toml || { echo "src-tauri/Cargo.toml version doesn't match $VERSION"; exit 1; }
NOTES="release-notes/$VERSION.md"
[[ -f "$NOTES" ]] || { echo "Write the release notes in $NOTES first."; exit 1; }
[[ -z "$(git status --porcelain)" ]] || { echo "Commit your changes first."; exit 1; }
if gh release view "v$VERSION" --repo "$REPO" >/dev/null 2>&1; then echo "v$VERSION is already released."; exit 1; fi

if [[ -z "${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}" ]]; then
  read -rs "TAURI_SIGNING_PRIVATE_KEY_PASSWORD?Update-signing key password: "; echo
fi
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD
export TAURI_SIGNING_PRIVATE_KEY="$(cat "$KEY")"
# Cargo can't build inside a path containing ':' (this folder's name), so build in a temp dir.
export CARGO_TARGET_DIR="${TMPDIR:-/tmp}/pipelines-target"

node node_modules/@tauri-apps/cli/tauri.js build
unset TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD

B="$CARGO_TARGET_DIR/release/bundle"
TAR="$B/macos/Pipelines.app.tar.gz"
DMG="$B/dmg/Pipelines_${VERSION}_aarch64.dmg"
[[ -f "$TAR" && -f "$TAR.sig" && -f "$DMG" ]] || { echo "Build output missing"; exit 1; }

rm -rf release && mkdir -p release
cp "$DMG" "$TAR" "$TAR.sig" release/
ditto "$B/macos/Pipelines.app" release/Pipelines.app
node -e '
const fs = require("fs");
const [version, notes, sig, repo] = process.argv.slice(1);
fs.writeFileSync("release/latest.json", JSON.stringify({
  version,
  notes: fs.readFileSync(notes, "utf8").trim(),
  pub_date: new Date().toISOString(),
  platforms: { "darwin-aarch64": {
    signature: fs.readFileSync(sig, "utf8").trim(),
    url: `https://github.com/${repo}/releases/download/v${version}/Pipelines.app.tar.gz`,
  } },
}, null, 2));
' "$VERSION" "$NOTES" "$TAR.sig" "$REPO"

git tag "v$VERSION"
git push origin main "v$VERSION"
gh release create "v$VERSION" --repo "$REPO" --title "Pipelines $VERSION" --notes-file "$NOTES" --latest \
  "release/Pipelines_${VERSION}_aarch64.dmg" release/Pipelines.app.tar.gz release/latest.json
echo "\nReleased v$VERSION. Installed apps will offer the update within a day (or right away via Check for Updates…)."
