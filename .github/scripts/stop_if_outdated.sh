#!/bin/bash
# Cancels this run if a build of a newer commit has already been uploaded to
# TestFlight. Build numbers come from the clock, and builds on different runner
# images run side by side, so a slow build of older code could otherwise finish
# last and look like the newest one.
#
# Uploads are marked by a testflight-upload artifact (testflight-ios-build.yml).
# "Newer" means a descendant of this commit; rebuilding the same commit is fine.
# If GitHub can't answer, the build goes on.
#
# Needs GH_TOKEN with actions: write and contents: read.
set -uo pipefail
: "${GITHUB_REPOSITORY:?}" "${GITHUB_SHA:?}" "${GITHUB_RUN_ID:?}"
api="repos/$GITHUB_REPOSITORY"

uploaded=$( gh api "$api/actions/artifacts?name=testflight-upload&per_page=20" \
  --jq '[.artifacts[].workflow_run.head_sha] | unique | .[]' ) \
  || { echo "::warning::Couldn't list uploaded builds; going on"; exit 0; }
for sha in $uploaded; do
  [ "$sha" = "$GITHUB_SHA" ] && continue
  status=$( gh api "$api/compare/$GITHUB_SHA...$sha?per_page=1" --jq .status ) || continue
  if [ "$status" = "ahead" ]; then
    echo "::notice::Stopping: ${sha:0:7}, which is newer than ${GITHUB_SHA:0:7}, is already on TestFlight"
    [ "${DRY_RUN:-}" = "true" ] && exit 3
    gh api -X POST "$api/actions/runs/$GITHUB_RUN_ID/cancel" > /dev/null
    # The runner stops this job once the cancellation reaches it
    sleep 120
    echo "::error::The run wasn't cancelled; failing instead of uploading older code"
    exit 1
  fi
done
echo "No newer build has been uploaded"
