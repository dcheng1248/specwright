# Operating the pipeline

How the parts fit together: `architecture.md`. When something is stuck or a run failed: `troubleshooting.md`, or run the `harness-doctor` skill in Claude Code.

## Flow
```mermaid
flowchart TD
  A[grill-me, then to-tickets] --> B[ready-for-agent]
  B --> C[Dispatch]
  C --> D[Plan and audit]
  D -->|questions| E[You reply /answer]
  E --> D
  D --> F[You review the plan]
  F -->|request changes| D
  F -->|approve| G[Implement]
  G --> H[CI and agent review]
  H -->|problems, up to 3 rounds| G
  H --> I[You give final approval]
  I -->|request changes| G
  I -->|/replan| D
  I -->|approve| J[Merge]
  J --> C
```

## What you do
| When | Do this |
|---|---|
| Planner has questions (`needs-clarification`) | Comment on the issue, starting with `/answer` |
| Plan is ready (`stage:plan-review`) | Read the PR description and doc diff. Approve, or add `plan-approved`, or request changes |
| Code is ready (`stage:human-review`) | Approve to merge automatically, or request changes |
| You want a new plan | Put `/replan` on its own line in your review summary |
| `needs-human` | Read the latest comment, then find the symptom in `troubleshooting.md` |
| You fixed the cause of a `needs-human` pause in `stage:agent-review`, such as a guard check | Comment `/resume` on the PR. If CI passes on the latest commit, the agent review starts. If CI fails, the PR stays paused |
| You first noticed an important change at merge | Add `escape` to the PR |
| A risk rating is wrong | Change the `risk:` label |
| An issue should go ahead of others, or wait | Add `priority:high` or `priority:low` to it |
| You want to see an issue's plan even though `gates.plan` would skip it | Add `needs-approval` to the issue before planning |
| An issue's code can merge without your review | Add `skip-code-review` to the issue. See "Skipping code review" |
| Someone else should own an issue | Assign the issue to them. See "The issue's owner" |
| You opened a PR yourself and want an agent review | Comment `/review` on it. See "Your own PRs" |

Plan approval never merges. Coding commits dismiss it, so the merge always needs your final approval, unless "Skipping code review" applies.

## Priority
When a slot is free, dispatch starts the queued `ready-for-agent` issue with the highest priority: `priority:high`, then `priority:medium`, then `priority:low`. An issue without a priority label counts as medium, and with several, the highest counts. Within the same priority, the oldest issue goes first. A blocked issue is skipped, so a lower-priority issue may start before it. Priority never stops a running issue, and adding or changing a priority label doesn't start dispatch by itself: it applies at the next dispatch, when a PR closes, an issue is queued, or on the hourly run. The dispatch run's summary shows each issue's priority.

## Skipping the plan gate
By default every plan waits for your approval. With `gates.plan` in `.agent/config.yml` set to `low`, `medium` or `high`, a plan rated at or below that level goes straight to implementation once its audit passes. The PR gets `skipped:plan` and a comment saying why, and no review is requested. Your final approval of the code is still required.

The plan gate is always kept for:
- an issue or PR with `needs-approval`, added before the plan is published
- a revision you asked for by requesting changes or `/replan`
- a plan rated above the threshold

The rating is the plan's `risk:` label when the plan is published. Turn this on once the scorecard's low-risk streak meets the bar in `risk-rules.md`, starting with `low`. The metrics record each skipped plan gate as `skipped_plan_gate`.

## Skipping code review
By default every PR waits for your final approval. With `gates.code` in `.agent/config.yml` set to `low`, `medium` or `high`, a PR merges without your review when all of these hold once agent review passes:
- its issue has `skip-code-review`, last added by an owner or reviewer. A label added by anyone else is ignored
- the PR is rated at or below `gates.code` after coding: the highest of the plan's rating, the path rules and the agent review's rating
- neither the issue nor the PR has `needs-approval` or `needs-human`
- the PR was never paused with `needs-human`. Once the pipeline stopped for you, at any stage, the PR always comes back to you, even after `/resume` or Request changes removed the label
- you have not requested changes to the code. Once you have (`code-revised`), the PR always comes back to you

The PR gets `skipped:code` and a comment saying why, and the App merges the commit the agent reviewed. With `merge.mode: manual`, no review is requested and the comment asks you to merge it. The metrics record each skip as `skipped_code_gate`.

GitHub won't merge without an approval unless the App may bypass it, so after setting `gates.code` to anything but `none`, re-run `setup-repo.mjs`. That adds the App to the bypass list of the target branch's `agent-approval` ruleset, so it may merge a PR without an approval, though not push to the branch directly. The required checks are in the separate `agent-checks` ruleset, which the App can't bypass, so they still apply. Setting `gates.code` back to `none` and re-running `setup-repo.mjs` removes the bypass. If the merge fails, for example because setup wasn't re-run, the PR asks for your review as usual and says why.

## Failed plan audits
When the audit rejects a plan, the planner automatically gets one retry with the audit's problems, and a fresh audit checks the result. If that also fails, nothing is published and the issue gets `needs-human` with the last problems. To retry, edit the issue text to clear up the problem (plain comments don't reach the planner), remove `needs-human` and `agent:in-progress`, then add `ready-for-agent`.

A failed revision of a plan you reviewed is different: the PR goes back to `stage:plan-review` with `needs-human`, and you retry by requesting changes again. The revision reads every change request on the plan's latest commit, so your earlier review is kept.

## Settings
- `MAX_ACTIVE_ISSUES`: how many issues run at once. Keep it at 1; the rest of the pipeline is designed for one at a time.
- `AGENT_CI_TIMEOUT_MINUTES`: how long Agent CI's `agent-verify` job may run, in whole minutes. Unset means 15. Raise it if setup and verify need longer.
- How agents sign in: `agent.login` in the config. See `auth.md`.

## Branches and merging
Set in `.agent/config.yml`:
- **`target_branch`**: where agent PRs merge. It can differ from the default branch, for example `agent-main` while you keep `main` for yourself. See `architecture.md` for keeping the harness on both. GitHub closes an issue from "Closes #N" only when its PR merges into the default branch, so dispatch closes the issue as completed when its PR merges into the target branch.
- **`merge.mode`**: `auto` turns on auto-merge when you approve the final code. `manual` only comments that the PR is ready, and you merge it.
- **`merge.method`**: `squash`, `merge` or `rebase`.
- **`gates.plan`**: skip your plan approval by risk. See "Skipping the plan gate" below.
- **`gates.code`**: skip your final review by risk, for issues labelled `skip-code-review`. See "Skipping code review" below.
- **`features.review_manual_pr`**: when PRs you open yourself get an agent review: `command` (default), `auto` or `off`. See "Your own PRs" below.

- **`plans`**: what happens to `.agent/plans/issue-<N>/` after the PR merges. The plan is on the issue branch for the whole issue, and the squash merge carries it into the target branch. `keep` (the default) leaves it there for good. `remove_merged` has every agent branch delete the plans of other issues in its own `chore: remove the plans of merged issues …` commit, so they leave the target branch when that PR merges. Plans reach the target branch only through merged PRs, so any other issue's plan there is done; the lasting record is the use case and architecture docs and the merged PR. The latest merged plan stays until the next issue starts. The PR description says in one line which plans the branch deletes, and the guards, risk rating and agent review ignore those deletions.

`setup-repo.mjs` creates the target branch from the default branch if it is missing and protects it with two rulesets, found and updated by name on each run:
- **`agent-checks`**: the required checks `agent-verify`, `agent-guard-harness`, `agent-guard-core-paths`, and `agent-review` from the App.
- **`agent-approval`**: PRs only, with an approval and code owner review; a push dismisses stale approvals. With `gates.code` on, the App may bypass it (see "Skipping code review").

Repository admins may bypass both, as they could with the branch protection that older versions wrote. Re-running `setup-repo.mjs` removes that branch protection, since it would still require an approval alongside the rulesets. With `--protect-default` it also protects the default branch with an `agent-default-approval` ruleset: PRs only, with an approval.

## Owners and reviewers
All in `.agent/config.yml`:
- **`owners`**: the default owners. They own the pipeline's own files and every core path outside a module, and own each issue that nobody else owns (see below).
- **A module's `owners`**: approve changes to core paths inside that module. Empty means the default owners.
- **`reviewers`**: extra people the pipeline listens to.

The pipeline obeys issues, labels, reviews, `/answer` and `/resume` only from owners and reviewers. Anyone on that list can approve a plan. Owners are enforced at merge, through `.github/CODEOWNERS` and the `agent-approval` ruleset's "require review from code owners".

### The issue's owner
Each issue has an owner: the person the pipeline asks for reviews and mentions whenever it stops for someone. It is, in order:
1. The issue's assignees who are in `owners`, a module's `owners` or `reviewers` (case doesn't matter).
2. Without one, the owners of the modules the agent PR changes. Plans don't count, and before the first plan is published there is no PR, so this step is skipped then.
3. Otherwise the default `owners`.

An assignee outside those lists is ignored, because only those people may approve. The pipeline says so once on the issue, naming who it uses instead.

**Dispatch assigns the person who queued the issue.** When it starts an issue that has no allowed assignee, it assigns whoever added `ready-for-agent` and the issue's author, if they are allowed people: one person when they are the same. So the person who handed the work to the agent owns it, and the author, who knows what it should do, hears about it too. An issue that already has an allowed assignee keeps it, so adding `ready-for-agent` again to retry doesn't change the owner.

**To set or change the owner**, assign the issue to them. The pipeline works the owner out again at every step (dispatch, after the plan, after coding, after the agent review, and when it acts on your review or command), so reassigning hands over the rest of the issue, including a PR that is already open. The agent PR is assigned to the owner when it is created and whenever the owner changes. People you assign to the PR yourself stay assigned.

**Who gets notified.** These comments start with the owner's `@login`s, so GitHub notifies the owner even if they never touched the PR:
- the planner's questions (`needs-clarification`)
- every stop with `needs-human`: a failed plan, implementation or review run, a plan that failed its audit twice, "The implementer made no commits" and the other implementation stops, too few helper agents, a failed guard check, and the third failed round
- the plan gate, when it isn't skipped, and the final review request, which also request the owner's review

Comments that only inform you mention nobody: a skipped plan gate, a raised risk, an issue closed as completed, and replies to the person who just acted, such as "did not start anything". GitHub also notifies anyone watching the repo, assigned, or already taking part in the issue or PR.

`.agent/scripts/codeowners.mjs` writes a marked block at the end of `.github/CODEOWNERS` from the config. Lines above the block are yours and stay as they are. The last matching line wins in CODEOWNERS, so the block's owners apply to the paths it lists. After changing owners, modules or core paths, run `node .agent/scripts/codeowners.mjs print` to review the result and any owners it replaces, then `write`. CI fails while the block is out of date.

## Blocked issues
Add GitHub's "blocked by" link. An issue starts only when all its blockers are closed as completed. A blocker closed as not planned or duplicate keeps it waiting until you remove the link.

## Screenshots
Screenshots are optional: turn them on under `features.screenshots` in `.agent/config.yml`. When they are on and an agent PR changes a path in `ui_paths`, agent review builds the app with `commands.build`, serves the `dist` folder, and photographs every screen listed in the `scenarios` file, on the PR and on the target branch, and compares them pixel by pixel. One PR comment shows only what you need to see: changed screens before and after, new screens, and failed captures. Unchanged screens are listed by name. The comment is updated each round, and the agent reviewer checks the same screens.

Randomness and time are fixed while photographing, so an unchanged screen looks identical on both sides. The images are stored on the public `agent-screenshots` branch.

Each screen starts at `/` unless `entry` names another page, such as `diagram.html` or `diagram.html?file=a`.

If the UI needs a server, set `backend` to the command that starts it in the foreground, and `backend_ready` to the `host:port` it listens on. For each side, first the PR and then the target branch, agent review runs `backend` from that side's checkout, waits until `backend_ready` accepts a TCP connection, takes the screenshots, and then stops the command and every process it started, also when a capture fails, so the target branch's backend can use the same port. Readiness is an open port rather than an HTTP check so that servers without a health URL, such as websocket-only servers, work too. If a screen needs more than that, make its first step a `waitFor` on something the server's data fills in.

`backend_timeout` is how many seconds to wait for the port, 60 by default. If the backend exits first, is not ready in time, or the port is already taken, every screen of that side is marked failed with the backend's last 20 lines of output. On the PR's side, the PR comment shows them. On the target branch's side, the PR's screens are shown as new, as for any screen the target branch couldn't photograph. The backend's full output is in the agent review run log. Build what the backend needs, such as a server jar, in `commands.build`, and install its runtime, such as Java, in `setup`.

## Enforced method
The implementer must use a fresh helper agent for each task, and a reviewer helper. The code reviewer must use two parallel helpers, one for standards and one for spec. A script counts helpers after each run. If there are too few, the result is not accepted and the PR gets `needs-human`. To retry, request changes on the PR.

## Stopped implementations
When an implementation stops early, for any reason, the tasks that already passed review are still pushed. The script reads the task reviewer helpers' reports from the run log and finds the first task whose latest review did not pass. It then pushes the commit the reviewer of the task before it saw. Anything after that commit is dropped. Before pushing, it checks that the commit is new work on this branch, that it doesn't touch harness files, and that enough helpers ran. It does not run `npm run verify`, because a failing check is often why the run stopped. The PR comment says which tasks are on the branch.

Progress is kept in the PR's bookkeeping comment. Requesting changes then picks the right kind of run:
- Some tasks are saved: `resume` continues from the next task. It skips the saved tasks and still ends with a whole-branch review.
- No tasks are saved: `plan` starts the plan again.
- All tasks are done: `human` revises the code from your review.

A run killed by the job's time limit saves nothing, because the script never runs.

## Your own PRs
A PR you open yourself, from a branch in this repo into any base branch, can get the same agent review as agent PRs: both review skills, against its base branch. Set when it runs with `features.review_manual_pr` in `.agent/config.yml`:
- **`command`** (the default): an owner or reviewer comments `/review` on the PR.
- **`auto`**: also after CI passes, for PRs by owners or reviewers that aren't drafts. `/review` still works.
- **`off`**: never. `/review` replies that it is off.

PRs from forks are never reviewed, because the review runs with the pipeline's credentials. `/review` replies with the reason when it starts nothing.

The review sets the `agent-review` check on the commit it reviewed (pending while it runs) and posts one comment: the findings, or a pass with any minor notes. It changes nothing else: no labels, rounds or fixes. To act on findings, push a fix and run `/review` again. There is no plan, so the spec is the PR's description and the issues it closes (`Closes #N`), when written by owners or reviewers. The review uses the default branch's skills, rules and config, so a PR that changes them is reviewed against the current ones. It never runs the PR's code, so there are no screenshots.

On PRs into the target branch, `agent-checks` requires `agent-review`, so each new push needs a new review before it can merge. Your own approval still can't count, so with no other owner you still use the admin merge option, now after a recorded review.

## Limits of the safeguards
The implementer can run project commands, so its tool list is a guardrail and not a sandbox. The hard protections are required checks, the target branch's rulesets, your approvals, and the App having no `workflows` permission. With `gates.code` on, the App may merge without your approval, so for issues labelled `skip-code-review` the pipeline's own checks stand in for it.

## Metrics
The `agent-metrics` branch holds `runs.jsonl`, `prs.jsonl` and `scorecard.md`. It is public, so it holds only numbers and short labels, never prompts, transcripts, code, issue text, comments or secrets.
