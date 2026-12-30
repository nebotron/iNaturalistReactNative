---
name: deploy
description: Build the iOS app on a GitHub runner and upload it to TestFlight
---

Run the `TestFlight iOS` workflow (`.github/workflows/testflight-ios.yml`) and watch
it through to the upload.

## Steps

1. **Push local changes to `main`.** Commit any uncommitted work, then rebase onto
   `origin/main` (`git fetch origin main && git rebase origin/main`) and
   fast-forward push (`git push origin HEAD:main`). Never force push. Dispatch
   `main` unless the user names another branch.

2. **Dispatch the workflow** against that ref:
   `gh workflow run testflight-ios.yml --ref <ref>`, or `actions_run_trigger` with
   `method: run_workflow` where the GitHub MCP tools are what's available. Then find
   the new run (`gh run list --workflow testflight-ios.yml -L 1`, or
   `actions_list` / `list_workflow_runs`) and report its URL and head commit.

3. **Wait.** When only JS, fonts or bundled models changed, the run repacks an earlier native archive in
   a few minutes. A full run is ~15 minutes with warm caches on Arm; an Intel
   (`macos-26-intel`) build is slower. Full builds start on `xcode-27`, the only image
   with the iOS 27 SDK that App Store Connect requires from April 2027; a build
   from a fallback image carries a "Check the iOS SDK" warning.
   Check the run's status every 5 minutes until it completes (`send_later` with
   `delay_minutes: 5`, or `ScheduleWakeup` / a background wait) rather than polling
   in a tight loop. `list_workflow_jobs` shows which step is running.

4. **On success**, report it in one line with the build number.

5. **If GitHub can't acquire a runner** — a job stays `queued` ~15 minutes and ends
   `cancelled` with no steps ("not acquired by Runner of type hosted"). The repo
   is public, so this is free-runner capacity, not billing; it clusters in US
   working hours (15:00–22:00 UTC). The workflow handles it itself. On
   any image but the last, the `fallback` job waits 30 seconds for `attempt-1`
   to get a runner; if it hasn't, it dispatches a new run on the next image
   (`xcode-27` → `macos-15` → `macos-26-intel`; a repack goes straight to `macos-26-intel`) and cancels the original. So
   when a run ends `cancelled` with `fallback` having run, follow the newer run on the same commit (`list_workflow_runs`)
   instead. Within a run, `attempt-2` tries the next image only if
   `attempt-1` never started after ~15 minutes. Judge the run by the attempt
   that started — the run as a whole can read `failure` from an unacquired
   attempt even though a later one uploaded the build. Only if both go
   unacquired, dispatch a fresh run once per hour (`send_later` with
   `delay_minutes: 60`) until one gets a runner, then continue from step 3.
   Tell the user once that you're retrying hourly.

6. **On failure**, read the failing step's log (`gh run view <id> --log-failed`, or
   `get_job_logs` with `failed_only`) and fix it.

7. **After fixing**, push the fix to `main` (step 1), dispatch a new run, and keep
   checking every 5 minutes. Repeat until a run succeeds; stop only for a blocker
   only the user can fix (e.g. missing secrets).
