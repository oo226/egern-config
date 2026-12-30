#!/usr/bin/env bash
# Runs on a clean checkout of the sync branch. Only stage mirror-related files.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
cleanup() {
  git worktree remove --force "$tmp/main" 2>/dev/null || true
  git worktree remove --force "$tmp/surge" 2>/dev/null || true
  rm -rf -- "$tmp"
}
trap cleanup EXIT

git clone --quiet --depth=1 --single-branch --branch main --no-checkout \
  https://github.com/Script-Hub-Org/Script-Hub.git "$tmp/upstream"
git fetch --no-tags --depth=1 origin \
  +refs/heads/main:refs/remotes/origin/main \
  +refs/heads/surge:refs/remotes/origin/surge
for branch in main surge; do
  git worktree add --quiet --detach "$tmp/$branch" "origin/$branch"
done
python3 scripts/sync_script_hub.py "$tmp/upstream" "$tmp/main" "$tmp/surge"

module=Modules/unlock-collection.module
mirror=Scripts/ScriptHub
commit_if_changed() {
  local directory=$1
  shift
  git -C "$directory" add -f -- "$@"
  if ! git -C "$directory" diff --cached --quiet -- "$@"; then
    git -C "$directory" -c user.name='github-actions[bot]' \
      -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
      commit -m "sync: Script Hub $(cat "surge/$mirror/UPSTREAM")" -- "$@"
  fi
}
commit_if_changed "$tmp/main" "$module"
commit_if_changed "$tmp/surge" "$module" "$mirror"
commit_if_changed . "$module" "surge/$module" "surge/$mirror"
# Reject all three updates together if any branch moved during the run.
git push --atomic origin HEAD:refs/heads/sync \
  "$(git -C "$tmp/surge" rev-parse HEAD):refs/heads/surge" \
  "$(git -C "$tmp/main" rev-parse HEAD):refs/heads/main"
