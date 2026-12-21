# AGENTS.md

Never add this line anywhere. That includes commit messages, pull requests, code, comments, and documents:



## Import boundaries

After you move a file or add an import, run `npm run check:boundaries`. A failure names the rule and the import. Fix the import. Do not edit `.dependency-cruiser.cjs` to silence a failure without asking.

- A new provider is a new folder `src/main/chat/agent/<name>/` that implements `agent/types.ts`, one entry in `agent/registry.ts`, and one id in `src/shared/providers.ts`. Add its SDK to a rule next to `cursor-sdk-only-in-cursor-provider`.

## Feature branches and pushes

Feature work stays on a feature branch and lands on `main` through a pull request. Pushing a feature branch to `origin/main` is how the multi-repo worktree commits reached `main` with no PR.

`git checkout -b <branch> origin/main` makes the new local branch track `origin/main`. After that, a bare `git push`, Cursor Sync, or any push that follows the upstream sends the commits to `main`.

When creating a feature branch:

1. Create it from up-to-date `origin/main`.
2. Immediately run `git branch --unset-upstream` so the branch no longer tracks `origin/main`.
3. Confirm with `git status -sb`. The first line must be `## <branch>` with no `...origin/main`.

When pushing a feature branch:

1. Check the upstream first: `git rev-parse --abbrev-ref --symbolic-full-name @{u}`.
2. If there is no upstream, or the upstream is `origin/main`, push with `git push -u origin HEAD`. That publishes `origin/<branch>` and sets that as the upstream.
3. Never run `git push`, `git push origin main`, `git push origin HEAD:main`, or Cursor Sync while the current branch is a feature branch whose upstream is `origin/main`.
4. After the push, `git status -sb` must show `## <branch>...origin/<branch>`.

Before opening a pull request:

1. `git log origin/main..HEAD --oneline` must list the feature commits.
2. If that log is empty, stop. The work is already on `main`, and a PR would be empty.
3. Open the PR from `origin/<branch>` into `main`. Do not merge or push those commits to `main` unless the user explicitly asks.
