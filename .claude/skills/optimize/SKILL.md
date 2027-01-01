---
name: optimize
description: Find ways to make the app lighter and this fork's diff from upstream smaller - data-backed cuts to CPU, memory, battery, latency, disk and network use, plus unnecessary, dead, duplicated or rarely used fork code to remove. Proposes changes as one lettered list to pick from, makes the ones picked, then offers a new list.
---

Find where the shipped app spends the most resources for the least benefit,
and where this fork carries more code than it needs over upstream, and propose
changes that would make both lighter. **Change nothing until the user has picked it from
the list (step 6)**; then make those changes and offer a new list
(step 7). Areas:

- **CPU** and **battery** (overlaps `/battery`; use its notes, don't redo it)
- **Memory** (peak footprint, memory kills, leaks across screens)
- **Latency** (cold start, screen transitions, taps that stall, slow uploads)
- **Disk** (bytes written, files left behind, cache/database growth)
- **Network** (bytes and requests, refetches, oversized images)
- **App size** (bundle, assets, native libraries, models)
- **Simplification** (a smaller diff from upstream, with the app still
  working as intended)

**Every suggestion must rest on data.** A measurement from the field (app
log, MetricKit, TestFlight), or one taken here (bundle size, a benchmark, a
test that counts calls). "X looks expensive" from reading code is a
hypothesis, not a finding. When the data for a likely cost doesn't exist,
the proposal is a **new diagnostic** that would produce it. For a
simplification, the evidence is the search that shows code is unused or
duplicated, the upstream code it could go back to, or how often it runs.

Never trade away image quality, AI model accuracy, observation location
accuracy, or user data to save resources.

## 1. Gather the data

Run these first and keep the output (scratchpad). None need `.env` except
TestFlight.

```bash
python3 scripts/app_log.py                                   # summary groups
python3 scripts/app_log.py --dump <scratchpad>/log.json       # everything, for analysis
python3 scripts/power_report.py                               # MetricKit: CPU, GPU, disk, net, memory kills, by screen
python3 scripts/app_log.py --grep 'js_cpu|cpu_prof'           # hot JS functions
python3 scripts/app_log.py --grep 'slow_screen_transition|slow_ui_work|button_stuck'
python3 scripts/testflight_crashes.py                         # if credentials exist; jetsam/OOM crashes
```

Analyze the dump with a script rather than by eye: group by message prefix,
build, and screen; compute counts, rates, medians and p90s. Note which
`commit`/build each entry came from and check `git log` so you don't chase a
cost already fixed. Read the dated notes at the bottom of this file and of
`.claude/skills/battery/SKILL.md` for what earlier runs found and changed, and
check whether those changes show up in the newer builds' numbers.

Measurements you can take in this container:

- **JS bundle size and composition**: `npx react-native bundle --platform ios
  --dev false --entry-file index.js --bundle-output <scratchpad>/main.jsbundle
  --sourcemap-output <scratchpad>/main.map`, then attribute bytes to modules
  from the source map (biggest `node_modules` packages, duplicates,
  dev-only code that ships).
- **Assets**: sizes of `src/images`, fonts, Lottie/JSON, anything bundled
  into `ios/` or `android/app/src/main/assets`.
- **Dependencies**: unused packages (`package.json` entries with no import),
  multiple copies of one package in `node_modules`.
- **Call counts in tests**: a jest test that renders a screen and counts
  API calls, Realm writes, or renders shows repeat work deterministically.

For simplification, compare the current state to the merge base with upstream:

```bash
git remote get-url upstream 2>/dev/null ||
  git remote add upstream https://github.com/inaturalist/iNaturalistReactNative.git
git fetch upstream main
git diff --stat "$(git merge-base origin/main upstream/main)"
```

## 2. Find resource candidates

Rank by total cost (rate × how often/how long), and look for work done for
nothing, done twice, or done bigger than needed:

- **CPU/battery**: see `/battery` step 3. Plus: re-renders from unstable
  Zustand selectors (selecting objects/arrays without `useShallow`),
  `useEffect` loops, Realm queries re-run per render, listeners not removed.
- **Memory**: full-size images decoded for thumbnails, lists without
  virtualization or with huge `windowSize`, caches without bounds (module-level
  `Map`s, React Query `gcTime: Infinity`), Realm results held open, memory
  kills by screen in MetricKit (`memory kills` column).
- **Latency**: `slow_screen_transition` by screen (median/p90), work on mount
  that could wait (`InteractionManager`, lazy imports), sequential awaits
  that could run in parallel, synchronous MMKV/JSON parsing of large values at
  startup, cold start (top-level imports of heavy modules).
- **Disk**: MB/min by screen, files never cleaned (see
  `agent-docs/architecture/media-filesystem-lifecycle.md`), log files and
  sentinel files that grow, Realm file growth without compaction.
- **Network**: React Query `staleTime` 0 on data that rarely changes,
  duplicate queries with different keys for the same data, `per_page` larger
  than what's shown, full-size photo URLs where `square`/`small` would do,
  uploads of images larger than the server keeps.
- **App size**: large packages imported for one function, moment-style
  locale bundles, unused fonts/icons, assets duplicated across platforms.
  Only propose an app-size change that saves at least 1 MB of shipped app
  size on its own (measured, e.g. Hermes bytecode or asset bytes); smaller
  savings aren't worth the churn. Several sub-1 MB items count only if
  they're one change (one package swap, one asset pass).

Trace each candidate to `file:line` and read the subsystem's `agent-docs/`
first.

## 3. Find simplification candidates

Identify ways the diff from the merge base can be simplified, to keep this
repo closer to upstream. Look for:

- Unused or dead code
- Duplicated code
- Unnecessary changes to upstream code
- Overly complicated implementations which can be simplified
- Features which are rarely or never used, and can be removed (see below)
- Anything else which would make the diff between this branch and upstream
  smaller, while keeping the app working as intended

### Check how often fork-only paths actually run

Reachable code isn't necessarily used code. Reading the code can't show that a
fallback, alternate path or setting never runs in practice; only the field
data can. Example: the Vision saliency fallback in `ImageCropper.m` was
reachable, documented as deliberate, and ran 0 times in 3,400 detections once
an earlier change made YOLO almost always return a box.

For each fallback, alternate path or setting that exists only in this fork
(search the fork-only files for `fallback`, `stands in`, `when nothing`,
`otherwise`, flags in log lines, tunables):

1. Find the log line that counts it, then see how often it fires in the
   shipped app's log (`python3 scripts/app_log.py --grep '<event name>'`, or
   the dump from step 1; never run `--clear`).
2. Look for an offline evaluation of it in the skill notes
   (`.claude/skills/*/SKILL.md`) and `agent-docs/`.
3. Propose removing it when it almost never runs, or when an evaluation
   calls it a wash against the simpler choice. A wash is a reason to remove
   it, not to keep it: equal results with less code keeps the fork closer to
   upstream. Say what callers get instead.
4. Where no log line counts it, propose one (step 4; a counter on an existing
   summary line is best) rather than guessing.

Re-check a path when the thing it backs up changes: a fallback that was
worth keeping before a threshold or model change may never run after it.

## 4. Propose diagnostics where data is missing

For each likely cost with no measurement, propose the smallest logging that
would measure it on the next build: where it goes (`file:line`), what it logs,
and what question it answers. Follow existing patterns:

- `logger` from `sharedHelpers/logger` (lines go to the Firebase log in
  non-dev builds). Log summaries (counts, durations, bytes), not per-item
  lines, and throttle anything that could fire often — a diagnostic must not
  become a cost of its own.
- `sharedHelpers/uiDelayTracker.ts` for latency, `sharedHelpers/powerProfile.ts`
  signposts for per-screen MetricKit attribution.
- Give each new line a stable, greppable prefix (e.g. `perf_disk`,
  `perf_mem`, `perf_net`) so the next run can grep it.

## 5. Shape each proposal

- Say what the change is concretely enough to implement: the file and
  function, what it would do instead, and why its output stays identical.
- Say how risky it is and how it would be tested (which suite, what the
  test asserts). Flag native iOS changes, which can't be built here.
- Don't make the changes yet. Measurements taken here (bundle builds, scratch
  scripts, a throwaway test run) are fine; leave the working tree clean.

## 6. Report

One **lettered list** (A, B, C, …) holding every suggested change, simplifications and
diagnostics included, biggest expected savings first (a diagnostic ranks by the
size of the cost it would attribute, a simplification by the diff lines it
removes). Each item:

A. **Area** (CPU / memory / battery / latency / disk / network / size /
   simplification), and
   **Diagnostic** for new logging — the measurement (number, source, builds),
   the cause at `file:line`, the proposed change (for a diagnostic: what it
   logs and the question it answers), its risk, and how to confirm it once
   shipped (which log prefix or MetricKit column should move). For a
   simplification, give instead the evidence for the removal (how often it ran
   and over how many events, the evaluation that showed no difference, or the
   search that found no use) and roughly how many diff lines it saves.

Mark items that rest on a single data point. Leave out anything that isn't a
change someone could make now: costs waiting on a diagnostic that already
ships, findings with no proposed change, app-size changes under 1 MB, and
"nothing to do" observations.
The notes below record earlier runs and are updated only when asked.

Write the list as text in the reply and end by asking which letters to make
("Which should be made? Reply with letters, e.g. A C D."), then stop and wait
for the answer. Don't use `AskUserQuestion` or any other checkbox form. Letter
the items afresh each round, in the order listed. Each item has to make sense
on its own:

- **title**: the item's letter and what would change, in plain words
  ("C. Skip rewriting unchanged species"), with "(Recommended)" on what
  you'd pick.
- **text**: what's slow or unneeded today with its number, what the change
  does, and what could go wrong or be lost. Say when it removes a feature,
  needs an iOS build to test, or rests on one data point.

An item not named is rejected: don't make it. The first time, suggest it once
more in the next list, with more detail and justification. The second time, drop
it for good: add it to "Rejected twice" below, and don't suggest it again, in this
run or a later one, reworded or in a smaller version, unless the user brings it up.

## 7. Make the picked changes, then offer the next list

Make the picked changes, with tests, and run the checks AGENTS.md asks for.
Report what each did and anything that turned out differently from the
proposal.

Then commit and **push to `main`**: picking an item is the user's go-ahead for
that, so don't ask again. First fetch `main` and merge it in, and check that no
test, lint or type error is new compared to `main`; anything new gets fixed or
its item left out. Never force-push `main`; if the push is rejected, fetch,
merge and push again. If an item turned out riskier than its entry
said, leave it out and put it in the next list with the new facts.

Then, every round, present a new lettered list in the same form, holding:

- **Every item rejected once**, with more detail and justification than last
  time: why it's still worth doing, how it works today, what would change step
  by step, what the user would notice, the risk, and any smaller or safer
  version of it. Re-check its numbers first, and drop it, saying why, if this
  round's changes made it moot.
- **New opportunities**: what turned up while making the changes, what the
  changes made possible, and the next-largest costs in the data from step 1.
  Every one rests on data, as above; say so if there are none.

Repeat until the user picks nothing.

---

## Rejected twice

Don't suggest these again. Add each with the date it was rejected the second time.

- Deleting downloaded photos not viewed for a few days, below the image cache's
  size limit (2026-12-31)
- Deleting uploaded USB photos sooner than 3 days (2026-12-31)
- Pausing or slowing crop log checking while the app is in the background
  (2026-12-31)
- Removing the Video Stabilizer (2027-01-01)
- Removing the Species Tree screen (2027-01-01)

---

## Notes

### 2026-11-28

Data: app log Nov 25 – 27 (3,000 entries, dev builds `9333eda`–`27d06ee` plus
builds 1124–1126), MetricKit Nov 21 – 26 (builds 1112–1126).

- **My Observations scroll ran the whole store per frame**: `setMyObsOffset`
  was a Zustand `set( )` per scroll event (280 of ~7,000 JS samples, plus
  `checkIfSnapshotChanged`/`memoizedSelector` in every subscriber) for a value
  nothing renders. Now a plain variable that `setMyObsOffsetToRestore` reads.
  Confirm: `setMyObsOffset` gone from `js_cpu_summary`/`cpu_profile`.
- **Stale life list caches**: `exploreLifeList-v2-*` keys (2.1 MB) stayed in
  MMKV after the v3 bump until ten newer queries aged them out. Removed on the
  next sync. Confirm: `storage_metrics` `largestMmkvKeysKB`, `mmkvBytes`.
- **iCloud backup**: 1.6M chars against an 800K budget, because of
  `removedGroupPhotoUris` (1.1 MB and growing about 30 KB a day). The overflow
  check left out every key after the first that didn't fit, small ones
  included. Now only oversized keys are left out, and the warning names them.
- **New diagnostic `realm_write_summary`** (`sharedHelpers/realmWriteStats.ts`):
  commits, total and max ms per `safeRealmWrite` description, every 10 min and
  on backgrounding. Meant to attribute Suggestions (272 MB/min, 70% CPU),
  PhotoLibrary (262 MB/min, 87%) and ImageCropEditor (151 MB/min) disk writes.
  Writes made outside `safeRealmWrite` (bare `realm.write`) aren't counted.
- Already fixed: 510 `fetchTaxon` 429s (AudioId/AudioIdClip, dev build
  `a17ee7f`) predate the batched taxon fetch in `9d76198`.
- Not changed: Nuke's disk cache grew from 3.5 to 5.0 GB in two days, but
  it's unbounded by design (`patches/@candlefinance+faster-image+1.7.2.patch`).
  USB staging (7.7 GB) is draining on its retention timer. The 512 MB image
  memory cache is Nuke's default cap, and grid cells already decode at tile
  size.
- Open: three launches ended at about 3.1 GB footprint with about 200 MB free
  (`previous_launch_ended_high_memory`), mostly `malloc_small` on Explore and
  TaxonDetails, not yet attributed. PhotoLibrary → ImageCropEditor takes a
  median of 1.05 s (n=9).
