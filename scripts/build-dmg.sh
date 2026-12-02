#!/bin/zsh
# Builds Pipelines.dmg into ./release.
# Cargo can't use a target dir whose path contains ':' (this folder's name does),
# so compile in a temp folder and copy the finished .dmg back here.
set -e
cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_DIR="${TMPDIR:-/tmp}/pipelines-target"
# Local builds skip the signed updater bundle (that needs your key); use npm run release for that.
node node_modules/@tauri-apps/cli/tauri.js build --config '{"bundle":{"createUpdaterArtifacts":false}}' "$@"
mkdir -p release
rm -rf release; mkdir -p release
cp "$CARGO_TARGET_DIR"/release/bundle/dmg/*.dmg release/
ditto "$CARGO_TARGET_DIR"/release/bundle/macos/Pipelines.app release/Pipelines.app
ls -lh release
