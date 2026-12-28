---
name: fixes
description: Find pure bug-fixes
---

Look at the diff between the current branch and its upstream merge base.

"iNaturalist/main" means the `main` branch of the upstream repo
inaturalist/iNaturalistReactNative. The merge base is the most recent
upstream commit the current branch is built on top of; everything above it is
this fork's own work, and that is what you review.

Find the merge base:
- If an `iNaturalist` or `upstream` remote is configured, use
  `git merge-base HEAD iNaturalist/main`.
- Otherwise the fork does not share history with `origin/main` (it is
  periodically rebased), so `git merge-base` against it fails. The base is
  instead the newest commit in `git log HEAD` that is NOT authored by the
  fork. Fork commits are authored by bfhannel@gmail.com or by "Claude"
  <noreply@anthropic.com>; upstream commits are by iNaturalist contributors
  (e.g. jtklein, campbellabbeya, sepeterson) and typically merge PRs from
  inaturalist/* branches. That newest upstream commit is the merge base.

Diff with `git diff <merge-base>..HEAD` and judge changes on the net diff,
not on individual commit messages (the fork often breaks something and then
fixes it within its own history, which nets to zero against the base).

Find changes in that diff which are pure bug-fixes for bugs or performance
issues in features that already exist in the original app (iNaturalist/main),
and which do not add any completely new functionality.

Only include a fix if the bug it fixes exists in upstream as it stands at the
merge base: the buggy code is in the merge-base tree, and upstream's own
screens and flows can reach it. Check this against the merge-base code
(`git show <merge-base>:<path>`), not against the fix's commit message. Leave
a fix out when:
- it fixes a feature the fork itself added, even if the fix is otherwise clean;
- the buggy code was introduced or changed by the fork, even inside a file
  that exists upstream;
- the code is upstream's, but only a fork-only flow, screen, setting, library
  upgrade or native change triggers the bug (e.g. a crash on route params
  that every upstream navigation supplies, or a bug that only shows up
  because the fork moved a screen into another navigator).

When it is unclear whether upstream can reach the bug, leave the fix out.

The fork's history is a chain of "Squashed changes" commits whose messages
list the original commits by hash, and those commits are usually still in the
object store. In a shallow clone, run `git fetch --deepen=3000 origin` first.
Use those commits to find the changes, but judge each one against the
merge-base code and the net diff.

Output only a numbered list of the candidate fixes. Do not mention, list, or
explain candidates you considered and rejected, and do not add commentary
before or after the list.
