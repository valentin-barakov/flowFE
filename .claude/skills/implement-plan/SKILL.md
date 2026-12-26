---
name: implement-plan
description: >-
  Implement an existing detailed plan end to end with a team of subagents.
  Read the plan, create the branch, implement it two steps at a time with
  fresh agents, have a senior developer agent review the result, and open the
  PR only after the user confirms. No architect and no new plan. Use when the
  user says "implement the plan", "implement this detailed plan", "execute
  the plan with review", or /implement-plan.
argument-hint: "<path to the plan>"
disable-model-invocation: true
---

# Implement Plan

Orchestrate an existing detailed plan to a reviewed pull request. You run the
flow and talk to the user. Subagents do the coding and the review.

There is no architect. Do not write a plan, rewrite the plan, or launch a
planning agent. The plan the user points at is the plan you execute.

Subagents cannot see this conversation. Every prompt you send must be
self-contained: plan path, rules to follow, project docs to read, what to
return. If the repository has a `docs/` or `documentation/` folder, the
implementer and the first reviewer read the documents that describe
architecture, dependencies, and common patterns.
Prompt templates are in [prompts.md](prompts.md).

## Models

| Role | Model | `model` | `effort` | `subagent_type` |
| --- | --- | --- | --- | --- |
| Implementer and fixer | Sonnet 5.6 | `sonnet` | `high` | `general-purpose` |
| Senior dev reviewer (first, full review) | Opus 5.6 | `opus` | `high` | `general-purpose` |
| Follow-up reviewer | Opus 5.6 | `opus` | `high` | `general-purpose` |

Launch every subagent with the `Agent` tool and the values in this table.
`sonnet` and `opus` are the names that tool accepts. Wait for a subagent's
report before you go on, also when it runs in the background.

If the implementer model is rejected, stop and tell the user which model was unavailable. Do not substitute another model.

Both reviews are `Agent` calls on Opus 5.6. The first review uses the full reviewer template. A follow-up review is a new `Agent` call with the follow-up template. Each review is a new agent. If that model is rejected, launch the same reviewer once more with `model` omitted so it uses the parent model. Tell the user the model was rejected. Do not try a third model.

## Gates

There are exactly four points where you wait for the user:

1. The plan has Open Questions, before any code (Step 1). Skip this when
   there are none.
2. A blocker or plan deviation reported by an implementer (Step 3).
3. A must-fix finding that is still open on the third review (Step 6).
4. PR confirmation (Step 6), which is required even when the review is clean.

Use `AskUserQuestion` for each. Everything else runs without asking.

## Step 1: Get the plan

The user must share the plan path. A plan already open in the editor counts.
So does the only plan file under `plans/` or `.cursor/plans/`. Neither, and
no path in the arguments → ask for the path and stop. Do not guess among
several plans. Do not fetch a Jira ticket. Do not write a plan.

Read the plan file. Confirm it has numbered `### Step N` sections. If it
does not, stop and tell the user the plan is not in the shape this skill
executes. Do not reshape it.

If the plan has an Open Questions section and a question is still
unanswered, ask the user and stop. Do not pick an answer. When they answer,
write the answer into the plan next to the question, then continue.

## Step 2: Create the branch

Run `git status --short`. The plan file may be committed, untracked, or
gitignored. Any other uncommitted change → show it and ask before going on.

If the current branch is not the default branch and not `develop`, stay on
it and skip the rest of this step. Tell the user the branch you stayed on.

Otherwise start from an up-to-date `develop`:

1. `git fetch origin`
2. `git checkout develop`
3. `git pull --ff-only origin develop`

The repo has no `develop` → use its default branch instead and tell the user.
The checkout fails because of uncommitted changes, or the pull cannot
fast-forward (local `develop` has commits `origin` does not) → stop and ask.
Never reset, stash, or merge to get past it.

Then create the branch. If a `create-branch` skill is available, invoke it: it
owns the naming convention. Give it a type and a short description taken from
the plan title. If there is no such skill, name the branch
`<type>/<short-description>` and create it with git. Include a Jira key only
when the plan or the user already names one. Either way, follow the branch
rules in `AGENTS.md`, which include unsetting the upstream. Record the base
branch.

Confirm with `git rev-parse --abbrev-ref HEAD`.

## Step 3: Implement, two steps per agent

Read the plan's step numbers and split them into batches of two: 1–2, 3–4,
5–6. A trailing odd step is a batch of one.

Run the batches **one at a time, in order**. They edit the same working tree
and later steps depend on earlier ones. For each batch, make a **new**
`Agent` call with the implementer template and the implementer model. Never
reuse or resume an implementer.

Paste one verification block into that prompt, and delete the other. A
trailing batch of one step is still the last step.

Not the last step — every batch except the one that contains the plan's final
step:

```
Do not run lint, the type check, or tests. Do not start the dev server or
any other check command. Report checks as "not run".
```

Last step — only the batch that contains the plan's final step:

```
This batch contains the plan's final step, so you are the only implementer
that runs checks.
- Run lint on the files this plan changed, using the repo's own lint binary
  with explicit paths. Never lint the whole project.
- Run the type check and the tests that cover the plan's changes, using the
  commands in CLAUDE.md, AGENTS.md, or the rules.
- Fix failures this plan introduced. Leave failures that were already there.
```

After each batch returns:

1. Read its report: per-step status, files changed, checks run, deviations,
   and decisions later steps should know about.
2. Run `git status --short` and confirm only files the batch's steps name
   (plus the plan file) changed.
3. Confirm the plan file records the batch. Each finished step has ✅ and a
   line saying what landed. A blocked step says "blocked" and why. The
   matching files in "Files to Modify" are marked. If the plan file was not
   updated, the batch is not done: launch a new implementer whose only job is
   to write those marks, then continue.
4. Condense the report into a **handoff**: which steps are done, the files
   changed, the decisions and deviations, and the check results. A few lines.
5. Everything clean → launch the next batch, and put the handoff in its
   prompt under `PREVIOUS BATCH HANDOFF`. The first batch gets "none".

The agents never talk to each other. The handoff is how one implementer's
status reaches the next. Each handoff replaces the last; the working tree and
the plan file carry everything older.

A step reported as blocked, a deviation from the plan, or files changed outside
the batch → stop and ask the user. Offer: retry the batch with a new agent,
skip the step, or pause so the plan can be edited. Do not launch an architect.
When the user supplies the exact plan edit, apply only that edit, then continue.

## Step 4: Read the last implementer's checks

Do not run lint, the type check, or tests yourself. The implementer that did
the plan's final step already ran them. Use that report.

A failure in a file the change touched → launch a new implementer to fix it,
and give that agent the "Last step" verification block so it re-runs the
checks after the fix. A failure in a file it did not touch is pre-existing;
note it and move on. The report says checks were not run → run them yourself,
scoped to the changed paths, using the commands in `CLAUDE.md`, `AGENTS.md`,
or `.claude/rules`. Never lint the whole project.

## Step 5: Senior dev review

Before launching, fetch the base so the comparison is current:
`git fetch origin <base>`. `<base>` is the base branch recorded in Step 2,
which is `develop` unless the repo has none.

Make one `Agent` call with `subagent_type` `general-purpose`, `model` `opus`
and `effort` `high`, and wait for its report. Its prompt is the reviewer
template from [prompts.md](prompts.md) with the blanks filled. If the model is
rejected, launch the same reviewer once more with `model` omitted so it uses
the parent model. Do not try a third model.

The reviewer compares the whole feature branch against `origin/<base>`: the
commits on the branch plus the uncommitted work, since nothing is committed
until Step 6. It reviews that full diff against the plan, the project rules,
and the project docs.
This is the only full review; later reviews are scoped (Step 6). It also flags
unnecessary complexity, repeated logic, a break of this repo's practices, and
an architectural boundary the change crosses. It is read-only.

## Step 6: Confirm and open the PR

A finding is **must-fix** when its severity is Blocker. Concern and Nit are
not.

**Follow-up reviews are scoped.** Only the first review is a full review.
Every later review (second, third, or after a "fix" choice) uses the
follow-up reviewer template in [prompts.md](prompts.md). It receives the
previous review's findings and the fixer's report. It checks only that each
earlier finding is resolved, and it reads only the files and lines those
findings and the fix touched. It does not re-read the whole diff or every
changed file, and it does not review from scratch. It reports a new finding
only when it sees a problem introduced by the fix itself, in the lines the
fix changed. Whenever this skill says "launch a new reviewer" after a fix,
use the follow-up template. That is a new `Agent` call with `subagent_type`
`general-purpose`, `model` `opus` and `effort` `high`. Each follow-up review
is a new agent.

**Fixes are a separate subagent.** You do not edit the code. Each fix is a
new `Agent` call, `subagent_type` `general-purpose`, `model` `sonnet`,
`effort` `high`. Wait for its report. Never resume a fixer. The prompt contains the must-fix
findings (file, issue, recommended fix), the same project-docs instruction
the implementer gets, and the "Last step" verification block. It fixes those
findings and nothing else, marks what it
changed in the plan file, re-runs the checks, and does not commit. Then
launch a new follow-up reviewer. Do not resume the previous reviewer.

There are two automatic rounds. Do not ask the user during either of them.

- **Round 1.** The first review has a must-fix finding → Sonnet fixer → second
  review.
- **Round 2.** The second review still has a must-fix finding → a new Sonnet
  fixer → third review. Do not ask.

**Third review still has a must-fix finding.** Stop. Alarm the user with
each remaining must-fix item: severity, file, issue, and the recommended fix.
Do not launch another fixer. Do not open the PR. Then ask: fix again, proceed
anyway, or stop.

- **Fix again** → one more Sonnet fixer, then one more follow-up review.
  If that review still has a must-fix finding, alarm the user again and stop.
  Do not start a fourth automatic round.
- **Proceed anyway** → treat as confirmed.
- **Stop** → leave the branch as it is and report.

**No must-fix finding left.** Present any Concern or Nit. If there are none,
say the review is clean and ask the user to confirm creating the PR. If there
are some, ask: fix them, proceed to the PR anyway, or stop.

- **Fix** → a new Sonnet fixer with those findings, then a new follow-up
  reviewer. A must-fix finding in that review gets the two automatic rounds
  above. The user is asked only when a must-fix finding is still open on the
  third review.
- **Proceed anyway** → treat as confirmed.
- **Stop** → leave the branch as it is and report.

Only after confirmation:

1. If a `create-commits` skill is available, invoke it. Otherwise commit with
   git, in small commits with clear messages. Leave the plan file out of the commits unless the
   user asked to include it.
2. If `~/.claude/skills/create-pr/SKILL.md` exists, read it and follow it, with
   the base branch from Step 2 as `<base>`. Otherwise push and open the PR with
   `gh pr create`, against that base branch. There may be no Jira key.
   That is fine: go on without a ticket link and say so.

Both steps follow the commit, push and pull request rules in `AGENTS.md`,
also when a skill does the work.

## Report

```
PR: <url>

Plan:     <path> (<n> steps, <m> agents)
Branch:   <name> (from <base>)
Review:   <clean | n concerns, resolved | n concerns, accepted>
Checks:   <result>
```

Stopped before the PR? Say where, and what state the branch is in.

## Don't

- Don't write a plan, and don't launch an architect.
- Don't reshape a plan that has no `### Step N` sections.
- Don't pick an answer to an Open Question yourself.
- Don't write code before the branch step is done.
- Don't run implementers in parallel.
- Don't open a PR without the user's confirmation, even on a clean review.
- Don't ask the user during the two automatic fix rounds. Ask on the third
  review, and don't start a fourth automatic fix round.
- Don't let the reviewer change source code.
- Don't resume a reviewer. The first review and every follow-up review are
  each a new `Agent` call on Opus 5.6.
- Don't run a full review again after the first. Follow-up reviews only
  verify the previous findings.
