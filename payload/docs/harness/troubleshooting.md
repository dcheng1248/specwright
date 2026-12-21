# Troubleshooting the pipeline

What to do when the pipeline is stuck or a run failed. To see how the parts fit together, read `architecture.md`. For the normal flow, read `operations.md`. To have Claude diagnose a problem locally, run the `harness-doctor` skill.

## Where to look
1. **The latest comment from the App** on the issue or PR. Every pause posts one, with a link to the run.
2. **The labels**: one `stage:*` label, plus `needs-human`, `needs-clarification` or `review-round:N`.
3. **Actions runs for the branch** `agent/issue-<N>`. Open the failed step. Agent steps end with a JSON result: `is_error`, `num_turns` and `permission_denials_count` tell you how the agent ended.
4. **Router runs.** Each decision is logged as `Action: {...}`. A run that shows "skipped" means its `if:` didn't match. That's normal for most events.
5. **Dispatch runs**, which list every queued issue it skipped and why.

## Slash commands
| Command | Where | Effect |
|---|---|---|
| `/answer` | A comment on the **issue**, starting the comment | Answers the planner's questions and restarts planning |
| `/replan` | On its own line in your **review summary** on the PR | Plans again from scratch |
| `/resume` | A comment on the **PR**, starting the comment | Continues a PR paused with `needs-human` at `stage:agent-review` |
| `/review` | A comment on **your own PR**, starting the comment | Runs the agent review on the PR's latest commit (see "Your own PRs" in `operations.md`) |

Only owners and reviewers in `.agent/config.yml` count. When you post a command from Git Bash with `gh`, set `MSYS_NO_PATHCONV=1` first. Otherwise Git Bash rewrites `/resume` into a Windows path.

## Symptoms
| Symptom | Likely cause | Fix |
|---|---|---|
| Issue has `ready-for-agent` but nothing starts | Another issue is running (`MAX_ACTIVE_ISSUES`), an open "blocked by" link, or the issue or label came from an account outside the config's owners and reviewers | The dispatch run log says which. A collaborator with write access who isn't listed also gets one comment per label. A paused issue (`needs-human`) still holds its slot. Dispatch also reruns every hour |
| Issue has `needs-clarification` | The planner has questions | Answer with `/answer`. If an answer changes the requirements, also edit the issue text so the reviewer sees the same thing |
| Issue has `needs-human` after "failed its audit twice" | The plan broke an audit rule twice. Sometimes the audit rule itself is wrong. The run's `plan-issue-<N>` artifact holds the rejected plan | If the plan is at fault, edit the issue to clear it up. If the rule is wrong, fix the harness and merge first. Then remove `needs-human` and `agent:in-progress`, and add `ready-for-agent` |
| "The plan run failed" (or audit, plan-retry, audit-retry) on the issue | A first plan: the agent crashed, hit a limit, or wrote no plan | Same retry as above. A retry plans from scratch |
| The plan revision failed: PR at `stage:plan-review` (or `stage:planning`, left by 0.1.2) with `needs-human`, "The plan run failed" or "failed its audit twice" | The plan revision failed. The PR keeps the plan you reviewed | Request changes on the PR again. Your earlier review on the same commit is kept, so the new one can be short. Approve instead to build the plan as it is |
| PR: "A guard check failed: agent-guard-core-paths" | The brief doesn't declare a core path the PR changed | Add the path under "## Core paths" in `.agent/plans/issue-<N>/brief.md` on the branch, push, then comment `/resume` |
| PR: "A guard check failed: agent-guard-harness" | The agent changed `.github/`, `.claude/`, `.agent/` (outside `plans/`), or the root `CLAUDE.md` or `AGENTS.md` | Run the commands in the comment: restore the files from the default branch on the agent branch, merge the target branch so the PR stops comparing against an older base, push, then `/resume`. To keep the change, make it on the default branch first and merge that into the target branch. Request changes doesn't help here: prepare branch refuses a branch whose harness differs |
| PR: "The agent review run failed" or "Agent review did not return a verdict" | Usually a one-off: the reviewer ended without its structured verdict | Comment `/resume`. It reruns only the review if CI passed. **Don't** request changes, which would send the code back to the implementer |
| PR: "too few helper agents" (review) | The reviewer skipped the required two helpers | `/resume` |
| PR: `needs-human` after the third failed round | CI or the agent review failed three times in a row | Read the findings. Request changes with guidance, or fix it yourself, push, and `/resume` |
| PR: "The implement run failed", or an implementation stopped | A crash, a limit, or a task that kept failing review. Tasks that passed are pushed | Request changes. The router picks `resume`, `plan` or `human` from the saved progress (`operations.md`, "Stopped implementations") |
| PR at `stage:agent-review`, no `needs-human`, nothing running | CI is still running, or CI ran on an older commit, so the router ignored it | Wait for CI. If it finished on the current head and no review started, rerun the latest CI run on the branch. Its result then reaches the router |
| PR at `stage:agent-review` with `needs-human`, and you've fixed the cause | The router ignores CI while `needs-human` is set | `/resume` |
| Your own PR: `/review` got a reply "did not start anything" | The reply says why: `features.review_manual_pr` is `off`, the PR is from a fork, it is an agent PR, or it is closed | Act on the reason. Agent PRs use `/resume` |
| Your own PR: `/review` got no reply at all | The comment didn't start with `/review`, or came from someone outside the config's owners and reviewers | Comment `/review` again as an owner or reviewer. The router run log shows what it saw |
| Your own PR into the target branch can't merge: `agent-review` is expected or pending after a push | The check belongs to a commit, so a new push needs a new review. A pending status with no running review means the run was cancelled or never started | Comment `/review`. With `review_manual_pr: auto`, it also runs once CI passes |
| A run failed in "prepare branch" at `git merge` | The issue branch conflicts with the target branch | Merge the target branch into `agent/issue-<N>` locally, resolve, and push. Then retry as the stage requires: `/resume` in agent review, otherwise request changes |
| A run failed in "prepare branch": "The harness on agent/issue-<N> differs from <default> in: …" | The issue branch changed the listed harness files | Remove them from `agent/issue-<N>` (`git checkout origin/<default> -- <path>`, or `git rm` for a file the default branch lacks), push, then retry |
| A run failed in "prepare branch": "The harness on <target> differs from <default> in: …" | The target branch and the default branch differ in the listed files, often after an upgrade merged into only one of them | Merge the default branch into the target branch, then retry |
| `.agent/node_modules` shows up in an agent PR, or in "prepare branch" on 0.1.2 | Up to 0.1.2, a run could commit the link to the harness's dependencies | From 0.1.3 the next run on the branch removes it. Or remove it yourself: `git rm --cached .agent/node_modules` on `agent/issue-<N>`, then push |
| A run failed in "prepare branch": "The target branch … does not exist" | `target_branch` in the config names a missing branch | Create it from the default branch, or re-run `setup-repo.mjs` |
| "Could not push agent/issue-<N>" with "cannot lock ref" or "'refs/heads/agent' exists; cannot create", or "prepare branch", `setup-repo.mjs` or `check-config.mjs` says the repo has a branch named `agent` or that `target_branch` can't be `agent` | A branch named `agent` exists, often the target branch. Git stores branches as paths, so GitHub can't create `agent/issue-<N>` next to it | Rename the target branch, for example to `agent-main` (`gh api -X POST repos/<owner>/<repo>/branches/agent/rename -f new_name=agent-main`), set `target_branch` in `.agent/config.yml` to the new name, make sure no branch named `agent` is left, then re-run `setup-repo.mjs` |
| "Could not push agent/issue-<N>" with "without `workflows` permission" | The push changes `.github/workflows/`, usually workflow changes merged in from the target branch, and the GitHub App lacks the Workflows permission | Give the App the Workflows (read and write) permission and accept it on the installation, then retry |
| `setup-repo.mjs` fails with 422 "Only organization repositories can have users and team restrictions" | Up to 0.1.13, `gates.code` let the App bypass the approval through branch protection, which GitHub allows only in organization repos | Upgrade the harness and re-run `setup-repo.mjs`. It now writes rulesets, which work in personal repos too |
| `setup-repo.mjs` says "Rulesets on a private repo need GitHub Pro, Team or Enterprise" | The repo is private on a free plan, which has no rulesets (nor branch protection) | Upgrade the plan or make the repo public, then re-run `setup-repo.mjs` |
| "Could not push agent/issue-<N>" with "Protected branch update failed" (GH006) or "Repository rule violations" (GH013) | A branch protection rule or ruleset matches `agent/issue-<N>` | Exclude `agent/**` from the rule or ruleset, or add the App to its bypass list, then retry |
| "Could not push agent/issue-<N>" with "Push cannot contain secrets" or "push protection" | Secret scanning found a secret in the agent's commits | Remove the secret from the branch's history and push, or, if it isn't a secret, allow it from the link in the run log. Then retry |
| "Could not push agent/issue-<N>" with "Large files detected" (GH001) | A commit adds a file over GitHub's 100 MB limit | Remove the file from the branch's history (or track it with Git LFS), push, then retry |
| `.agent-run/` shows up in an agent PR | Up to 0.1.7, a plan run could commit the run's context and screenshots | From 0.1.8 the next run on the branch removes it. Or remove it yourself: `git rm -r --cached .agent-run` on `agent/issue-<N>`, then push |
| You requested changes on a plan but it looks unchanged | The revision is still running, your page is stale, or the revision failed | Check the PR's commits and the brief's "Changes since last review". Reload. In "Files changed", view all commits. If the PR has `needs-human`, the revision failed: see "The plan revision failed" above |
| The App says your review "did not start anything" | The PR wasn't waiting for you: an agent was still working, or a paused PR got an approval, which only merges at `stage:human-review` | Do what the comment says. A comment-only review never starts anything |
| You approved but nothing merged | The approval was on an older commit, or checks are still running | Approve the latest commit. Auto-merge waits for the required checks |
| An owner got no notification for a stopped issue or PR | The issue is assigned to someone else, so they are its owner and the one mentioned. Or the owner's GitHub notification settings filter mentions, or the mail went to another address. Before 0.1.12, `needs-human` stops mentioned nobody, and a PR whose plan gate was skipped never asked the owner for review | Check the issue's assignees and the stop comment's `@` mentions; see "The issue's owner" in `operations.md`. Assign the issue to the person who should hear about it. To hear about everything in the repo, watch it (Watch → All Activity) |
| An assignee is "ignored" | They aren't in `owners`, a module's `owners` or `reviewers` in `.agent/config.yml`, so they can't approve | Add them to `reviewers`, or assign someone who is listed |
| A slash command did nothing | Wrong place, not at the start of the comment, an account outside the config's owners and reviewers, or the wrong stage | See the table above. `/resume` and `/replan` reply when they don't apply |
| A run hit the job's time limit | The work was too big for one run. Nothing is saved | Request changes to retry. If it keeps happening, split the issue |

## After fixing a harness bug
Harness changes apply to the next run once merged to the default branch (and the target branch, if different). Retry the stuck issue or PR after the merge, not before.
