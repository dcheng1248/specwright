# Changelog

Each version lists what changed for installed repos. `/specwright:harness-upgrade` reads this file, so put breaking changes and config changes under their own headings.

## 0.1.23

No config change is needed.

### Changes
- The planner and implementer skills now name the root `AGENTS.md` among the files they must not change, and the planner must not plan such a change either. Before, a plan could add a row to the root `AGENTS.md`, and the harness guard stopped the PR only after coding. A needed change goes in `brief.md` for the owner.

## 0.1.22

No config change is needed.

### Changes
- When `agent-guard-harness` stops a PR, the comment now starts with the harness files it changed, and says in one line how to clear it: restore them from the default branch, merge the target branch (without which the guard fails again), push and `/resume`, or make the change on the default branch first to keep it. Before, it only said "A guard check failed".
- The runbook row for `agent-guard-harness` names the root `AGENTS.md` and drops "request changes", which can't work here: prepare branch refuses an agent branch whose harness differs.

## 0.1.21

No config change is needed.

### Changes
- Dispatch now assigns an issue that has no assignee in `owners` or `reviewers` to whoever added `ready-for-agent` and to the issue's author, if they are in those lists (one person when they are the same). The person who queued the issue then gets its mentions and review requests instead of the default `owners`. An issue that already has such an assignee keeps it, so adding the label again to retry doesn't change the owner. When the default owners write and queue every issue, nothing changes except that issues now show their assignee.

## 0.1.20

No config change is needed.

### Changes
- Dispatch now explains a skipped issue to a collaborator with write access who isn't in `owners` or `reviewers`: one comment per `ready-for-agent` label, or one per issue they opened. Outsiders still get no reply. Before, the label was ignored silently.
- The dispatch summary warns about logins in `owners` or `reviewers` that no longer have write access to the repo.
- `/specwright:harness-configure`, and so `/specwright:harness-install`, now lists the repo's collaborators with write access or more and suggests them as owners or reviewers. On a re-run it shows only new collaborators and listed logins that lost write access.

## 0.1.19

No config change is needed.

### Changes
- A failed plan run now saves the plan as the run's `plan-issue-<N>` artifact: `brief.md`, `tasks.md` and `docs.diff` with the doc changes. Before, a first plan that failed its audit was lost, so you couldn't see what was rejected.

## 0.1.18

No config change is needed.

### Changes
- An audit retry no longer fails a plan for a missing "Changes since last review". The section is only for `revise` mode, and the template, planner and auditor now agree on that.

## 0.1.17

No config change is needed.

### Changes
- The `pipeline-doctor` skill is now `harness-doctor`, to match the other `harness-*` skills. Start it with `/specwright:harness-doctor`. `docs/harness/operations.md` and `docs/harness/troubleshooting.md` name the new skill.

## 0.1.16

### Config changes
- New optional key `features.review_manual_pr`: `off`, `command` or `auto`. Default `command`. PRs you open yourself, from branches in this repo into any base branch, can now get the agent review: an owner or reviewer comments `/review` on the PR. `auto` also runs it after CI passes, for PRs by owners or reviewers that aren't drafts. `off` turns it off. Forks are never reviewed. See "Your own PRs" in `docs/harness/operations.md`.

### Changes
- With the default `command`, nothing runs until someone comments `/review`. The review sets the `agent-review` check on the commit it reviewed and posts one comment with the findings, or a pass with any minor notes. It adds no labels and makes no fixes. On PRs into the target branch, `agent-checks` already required `agent-review`, so a passing review now satisfies it. Your own approval still can't count, so with no other owner you still use the admin merge.
- The review compares the PR with its own base branch, uses the default branch's skills, rules and config, and never runs the PR's code, so there are no screenshots. The spec is the PR description and the issues it closes, when written by owners or reviewers.
- `/specwright:harness-configure` now also asks about `features.review_manual_pr`, `medium_paths` and `high_paths`, `models`, `features.metrics`, and the use case ID pattern, each with a recommendation. Before, these kept the drafted values without a question.
- New workflow `agent-pr-review.yml`. `agent-router.yml` now also runs on `/review` comments and on every Agent CI run, not only agent branches. On other branches it stops at once unless `review_manual_pr` is `auto`.

## 0.1.15

No config change is needed.

### Changes
- Fixes `gates.code` merging a PR without your final review after the pipeline had stopped for you. `/resume` and Request changes remove `needs-human` before the agent review runs again, so once that review passed, a `skip-code-review` PR at or below `gates.code` merged unreviewed. This hit `/resume` after the third failed round, a failed guard check or an unfinished review, and Request changes on an implementation that stopped before every task passed. A PR that ever had `needs-human`, at any stage, now always comes back to you.
- `setup-repo.mjs` no longer deletes the `AGENT_REVIEWERS` and `CLAUDE_AUTH` repo variables that installs before 0.1.0 used. If an old install still has them, delete them by hand. Nothing reads them.

## 0.1.14

### Breaking changes
- The target branch's merge rules move from branch protection to two rulesets: `agent-checks` (the required checks) and `agent-approval` (an approval and code owner review, stale approvals dismissed on push). `--protect-default` writes an `agent-default-approval` ruleset instead of branch protection. Re-run `setup-repo.mjs`: it creates or updates the rulesets by name, then removes the old branch protection from those branches, which would otherwise still require an approval. Any other settings you added to that branch protection by hand go with it, so add them to a ruleset if you need them. The rules are otherwise the same, and repository admins may still bypass them.
- Fixes `gates.code` on repos owned by a personal account. `setup-repo.mjs` failed there with 422 "Only organization repositories can have users and team restrictions", because GitHub allows branch protection's review bypass only in organization repos. Rulesets work in both. With `gates.code` on, the App may bypass `agent-approval` to merge a PR, not to push, and can't bypass `agent-checks`.
- `--app-slug` is no longer needed: the bypass uses `--app-id`. It is still accepted and ignored.

### Changes
- On a private repo whose plan has no rulesets, `setup-repo.mjs` says that rulesets need GitHub Pro, Team or Enterprise.

## 0.1.13

### Config changes
- New optional key `gates.code`: `none`, `low`, `medium` or `high`. Default `none`, which changes nothing. When set, a PR merges without your final review if its issue has the new `skip-code-review` label, last added by an owner or reviewer, and the PR is rated at or below the level after coding. The PR gets `skipped:code` and a comment saying why. Your review is still requested for any issue or PR with `needs-approval` or `needs-human`, and always after you request changes to the code. With `merge.mode: manual`, the comment asks you to merge instead of requesting a review. See "Skipping code review" in `docs/harness/operations.md`.
- Turning `gates.code` on lets the GitHub App merge into the target branch without an approval: re-run `setup-repo.mjs` with `--app-slug <slug>`, which adds the App to the branch protection's review bypass. Required checks still apply. `setup-repo.mjs` stops if `gates.code` is on and `--app-slug` is missing, and re-running it with `gates.code: none` removes the bypass. Without it the merge fails and the PR asks for your review as before, saying why.

### Changes
- Re-run `setup-repo.mjs` to create the `skip-code-review` and `skipped:code` labels.
- The metrics record a skipped final review as `skipped_code_gate` on each closed PR.

## 0.1.12

No config change is needed.

### Changes
- Each issue has an owner: its assignees who are in `owners`, a module's `owners` or `reviewers`; without one, the owners of the modules the agent PR changes; otherwise the default `owners`. An assignee outside those lists is ignored, with one comment on the issue saying who is used instead, since only those people may approve. The owner is worked out again at every step, so reassigning an issue hands it over, even mid-flight. The agent PR is assigned to the owner when it is created and when the owner changes. See "The issue's owner" in `docs/harness/operations.md`.
- Plan and final review requests go to the issue's owner instead of every default owner. With no assignees and no module owners, that is still the default owners, so nothing changes until you assign issues or set module owners.
- Every stop that needs a person mentions the owner: the planner's questions, every `needs-human` stop (failed runs, "made no commits" and the other implementation stops, a failed guard check, the third failed round), the plan gate when it isn't skipped, and the final review request. Before, `needs-human` stops mentioned nobody, and when `gates.plan` skipped the plan gate the owner was never asked to review, so a stopped PR could notify nobody. Purely informational comments still mention nobody.
- The third failed CI or agent review round now posts a comment saying what to do, as other stops do.

## 0.1.11

### Changes
- When an agent PR merges into `target_branch`, dispatch closes its issue as completed and comments why. GitHub only closes issues from "Closes #N" on merges into the default branch, so with a separate target branch, merged issues stayed open and the issues they blocked never started. Issues that merged before this version and are still open need closing by hand.

## 0.1.10

### Config changes
- New optional key `gates.plan`: `none`, `low`, `medium` or `high`. Default `none`, which changes nothing. With `low`, a plan rated low goes straight to implementation once its audit passes, without waiting for your plan approval; `medium` also skips medium plans, and `high` skips every plan. The PR gets `skipped:plan` and a comment saying why. Your final approval of the code is still required. A revision you asked for always waits for you, and so does any issue or PR with `needs-approval`. See "Skipping the plan gate" in `docs/harness/operations.md`.

### Changes
- Re-run `setup-repo.mjs` to create the `needs-approval` and `skipped:plan` labels.
- The metrics record a skipped plan gate as `skipped_plan_gate` on each closed PR.

## 0.1.9

### Changes
- Issue priority: label an issue `priority:high`, `priority:medium` or `priority:low`, and dispatch starts queued issues highest priority first, oldest first within the same priority. An issue without a priority label counts as medium, so nothing changes until you add one. A running issue is never stopped, and a blocked issue is skipped as before. The dispatch run's summary shows each issue's priority. Re-run `setup-repo.mjs` to create the three labels, or create them by hand. See "Priority" in `docs/harness/operations.md`.

## 0.1.8

### Config changes
- `target_branch` can no longer be `agent` or start with `agent/`. Issue branches are named `agent/issue-<N>`, and git stores branches as paths, so with a branch named `agent` on GitHub every push of an issue branch failed with only "Could not push agent/issue-<N>". `check-config.mjs` now rejects such a name and suggests `agent-main`. If your target branch is `agent`, rename it (for example `gh api -X POST repos/<owner>/<repo>/branches/agent/rename -f new_name=agent-main`), set `target_branch` to the new name, make sure no branch named `agent` remains, and re-run `setup-repo.mjs`.

### Fixes
- A branch named `agent` is caught before it costs a run: `setup-repo.mjs` stops before creating or protecting anything, and prepare branch stops with the fix, whichever branch the config targets.
- A failed push now says why: the error includes git's output, with the token masked, and a one-line hint for a branch name conflict, a missing `workflows` permission, a protected branch or ruleset, push protection, or a file over 100 MB. `docs/harness/troubleshooting.md` has a row for each.
- `.agent-run/`, where a run writes its context and screenshots, is no longer committed to the agent branch. Prepare branch ignores it in the checkout, and untracks it on a branch where an earlier run committed it.

## 0.1.7

### Config changes
- New optional key `plans`: `keep` or `remove_merged`. Default `keep`, which changes nothing: each issue's `.agent/plans/issue-<N>/` stays in the target branch after its PR merges. With `remove_merged`, prepare branch deletes every other issue's plan from the issue branch in its own commit, so merged plans leave the target branch with the next agent PR; the issue's own plan is never touched. The PR description says in one line which plans the branch deletes. `/specwright:harness-configure` recommends `remove_merged`. To turn it on, add `plans: remove_merged` to `.agent/config.yml`.

### Changes
- Agent review ignores deleted plans of other issues instead of reporting them as unrequested scope.

## 0.1.6

### Config changes
New optional keys under `features.screenshots`, for UIs that aren't a static site opened at `/`. Without them, screenshots work as before.
- `entry`: the page to open instead of `/`, which may include a query string, such as `diagram.html?file=a`. Default `/`.
- `backend`: a command that starts the server the UI needs, in the foreground, such as `java -jar server/target/server.jar -p 8081`. For each side, the PR and then the target branch, it runs from that side's checkout before the screenshots and is stopped, with every process it started, afterwards.
- `backend_ready`: required with `backend`. The `host:port` the backend listens on, such as `localhost:8081`. The screenshots start once it accepts a TCP connection.
- `backend_timeout`: seconds to wait for `backend_ready`. Default 60. If the backend exits early or isn't ready in time, every screen of that side fails with the backend's last lines of output.

### Changes
- `/specwright:harness-configure` now offers screenshots for a UI that needs a server or opens on a page other than `/`, and asks for `backend`, `backend_ready` and `entry`.

### Fixes
- Screenshots are now taken only for PRs that change a path in `features.screenshots.ui_paths`. The check ignored the config and used `packages/web/` and `packages/content/`, so a repo whose UI lives elsewhere never got screenshots, and a repo with screenshots turned off still got them whenever a PR touched `packages/web/`. With `enabled: false`, agent review now never takes screenshots. If your `ui_paths` doesn't list every folder your UI lives in, add them.

## 0.1.5

### Changes
- Agent CI's time limit can be raised: set the repo variable `AGENT_CI_TIMEOUT_MINUTES` to a whole number of minutes, for example with `gh variable set AGENT_CI_TIMEOUT_MINUTES --body 30`. Unset, the `agent-verify` job keeps its 15-minute limit, so nothing changes unless you set it.

## 0.1.4

### Fixes
- Risk rating: a change to more than one module is now rated at least `medium` wherever the modules live. The check counted only folders under `packages/`, so in a repo whose modules sit elsewhere, such as at the root, a change spanning several modules was rated `low`. It now maps each file to the config module whose `path` holds it, the innermost one for nested modules. A root module (`path: "."`) counts only for files no other module holds, and files outside every module don't count.

## 0.1.3

### Fixes
- Agent runs no longer commit the `.agent/node_modules` link. `.agent/.gitignore` now says `node_modules` without the trailing slash, which matched only folders, and prepare branch also lists the link in the checkout's `.git/info/exclude`, so it stays out of commits whatever the branch's `.gitignore` says. The harness check skips the link, and a run on a branch that already has it committed removes it in its own commit, so a repo hit by this needs no manual fix: retry the stuck run once 0.1.3 is on the default branch (and the target branch). `agent-guard-harness` names the link and how to remove it if a PR still has it.
- Prepare branch: when the harness check fails, the error lists the differing files and says where the difference is. If the target branch differs from the default branch, it says to merge the default branch into the target branch. If the issue branch changed them, it says to remove them from `agent/issue-<N>`. It no longer reads "The harness on main differs from main" when the two branches are the same. The branch logic moved from the action into `.agent/scripts/prepare-branch.mjs`.
- A failed plan revision now returns the PR to `stage:plan-review` with `needs-human`, and its comment says to request changes on the PR again instead of requeueing the issue, which planned from scratch and dropped your review. The revision reads every change request on the plan's latest commit, so your earlier review is kept. A failed first plan keeps the issue-requeue advice.
- Request changes or `/replan` on a PR with `needs-human` at `stage:planning` now retries the revision too, which frees PRs that 0.1.2 left stuck there. Approval at plan review also clears `needs-human`.
- The router no longer ignores a review silently. When an owner's or reviewer's approval, change request or `/replan` starts nothing, the App comments once to say why and what to do instead. Comment-only reviews, such as thread replies, still start nothing and get no reply.

## 0.1.2

### Fixes
- Plan briefs: Architecture diagram nodes now hold only a name, such as `CM["model/consorts.ts"]` or `GS["GameState"]`, so GitHub no longer clips or badly wraps long node text, which was worst with Chinese, Japanese or Korean names. What each coloured part does or what changed goes in one short line per node under its module's diagram, above "Design choices:". Edge labels and Data flow message labels are kept to a few words. Every diagram starts with `%%{init: {"themeCSS": "foreignObject { overflow: visible; }"}}%%`, so a label is no longer cut off when the reader's font is wider than the one Mermaid measured with.
- Plan audit: rule 11 fails a node whose text holds more than a name, a coloured node with no line under its diagram, an edge or message label longer than a few words, and a diagram without the `themeCSS` line. Rule 7 doesn't count the per-node lines as long-winded if each is a single short line, and the top part of the brief (title to "Screenshots") may now be about one and a half screens instead of one. The template and planner say the same.

## 0.1.1

### Fixes
- Plan audit: plans for medium-sized issues no longer fail twice on brief length. The planner, auditor and brief template now share two definitions: **decisions to review** (behaviour, wording, values, placement, ordering and names someone could see from outside the code) stay under "Decisions to review", and **design choices** (storage shape, helpers, randomness handling, ID reuse) go under "Architecture", one line each under their module's diagram. Audit rule 11 checks both lists and the placement, and rule 7 fails bullets longer than one sentence in either.
- Plan audit: more than about six open decisions to review now means the planner asks questions instead of planning (rule 3). Design choices don't count.
- Plan audit: rule 6 no longer fails the final task that only runs `commands.verify` for naming no files to read.

## 0.1.0
First portable version, extracted from the repo where the pipeline was built.

### Config changes
- New file `.agent/config.yml` (format in `.agent/config.example.yml`) replaces `.agent/core-paths.yml`, `.agent/risk-rules.yml` and the repo variables `AGENT_REVIEWERS` and `CLAUDE_AUTH`.

### Breaking changes
- Workflows, actions and skills are renamed with `agent-` and `harness-` prefixes, and the required checks are now `agent-verify`, `agent-guard-harness` and `agent-guard-core-paths`. Re-run `setup-repo.mjs` to update branch protection.
