# Pipeline architecture

How the pipeline is wired. For what you do day to day, see `operations.md`. When something is stuck, see `troubleshooting.md`.

## Parts
- **GitHub Actions workflows** in `.github/workflows/`. Each agent run happens in one of them.
- **Config** in `.agent/config.yml`: the repo's commands, spec docs, modules, owners, core and risk paths, models and optional features. Scripts read it directly; workflows get its values as `CONFIG_*` variables from `.github/actions/agent-setup`. `check-config.mjs` checks it.
- **Scripts** in `.agent/scripts/`, with their own dependencies in `.agent/package.json`, apart from the project's. They decide the next step and change labels, comments and branches. The decision logic is pure and tested (`lib/decide.mjs`, `lib/rules.mjs`).
- **Skills** in `.claude/skills/`. These are the instructions the agents follow: `harness-plan-issue`, `harness-audit-plan`, `harness-implement-plan`, `harness-review-code` and `harness-review-against-docs`.
- **The agent adapter**, `.github/actions/agent-run`: the one place that runs an agent tool and signs it in. See `adapter.md` and `auth.md`.
- **A GitHub App**, which every workflow acts as. It is why the pipeline's comments and review requests reach you as notifications.
- **State**, all kept on GitHub: labels, one bookkeeping comment per PR (`<!-- agent-state: … -->`), and the `agent-metrics` and `agent-screenshots` branches.

Every run copies `.agent/` from the **default branch** and bases the issue branch on the **target branch** (`target_branch` in the config), merging it in first (`.github/actions/agent-prepare-branch`). So agents always use the default branch's harness, and a harness change takes effect for the next run once merged.

GitHub runs issue, comment, schedule and `workflow_run` workflows only from the default branch, but pull request CI from the PR's base branch. So the harness must be on both branches. When the target branch is not the default branch, install and upgrade the harness on the default branch, then merge the default branch into the target branch. A run stops if the two copies differ.

## Events and workflows
```mermaid
flowchart LR
  subgraph you["You"]
    label["label ready-for-agent"]
    answer["comment /answer on the issue"]
    review["review the PR"]
    resume["comment /resume on the PR"]
    manual["comment /review on your own PR"]
  end
  subgraph wf["Workflows"]
    dispatch["agent-dispatch.yml (also hourly)"]
    router["agent-router.yml"]
    plan["agent-plan.yml: plan, audit, one retry"]
    implement["agent-implement.yml"]
    agentreview["agent-review.yml: agent review on Opus"]
    ci["agent-ci.yml: verify, agent-guard-harness, agent-guard-core-paths"]
    metrics["agent-metrics.yml"]
    prreview["agent-pr-review.yml: review of your own PR"]
  end
  label --> dispatch
  dispatch -->|"starts an issue"| plan
  answer --> router
  review --> router
  resume --> router
  manual --> router
  router -->|"/review, or CI passed with review_manual_pr: auto"| prreview
  router -->|"plan approved, or changes requested"| implement
  router -->|"/replan, or changes on the plan"| plan
  implement -->|"pushes commits"| ci
  ci -->|"workflow_run"| router
  router -->|"CI passed"| agentreview
  agentreview -->|"problems: next round"| implement
  agentreview -->|"passed: review requested"| you
  closed["PR merged or closed"] --> dispatch
  closed --> metrics
```

- **`agent-dispatch.yml`** (`dispatch.mjs`) starts queued issues within `MAX_ACTIVE_ISSUES` and respects "blocked by" links. When a PR closes, it frees the issue's slot, and if the PR merged into the target branch, it closes the issue as completed.
- **`agent-router.yml`** (`route.mjs` → `routeEvent` in `lib/decide.mjs`) turns your reviews, labels, `/answer`, `/resume` and `/review` comments, and finished CI runs into the next step. It ignores people outside the config's reviewer list (see "Owners and reviewers" in `operations.md`).
- **`agent-plan.yml`**: the planner writes `brief.md`, `tasks.md` and doc changes, and a fresh auditor checks them. On an audit failure the planner retries once. `after-plan.mjs` opens or updates the draft PR, or posts the questions.
- **`agent-implement.yml`**: the implementer works task by task, with helper agents. `after-implement.mjs` pushes what passed review and moves the PR to agent review.
- **`agent-review.yml`**: screenshots, then the agent review. `after-review.mjs` posts findings and starts another round, or moves the PR to your final review.
- **`agent-ci.yml`**: the config's `setup` and `verify` commands, `check-config` and `check-ids`, plus two guards. `agent-guard-harness` fails an agent PR that touches the harness. `agent-guard-core-paths` fails one that changes a core path its brief didn't declare.
- **`agent-metrics.yml`** (`record-pr.mjs`) records each closed PR on the `agent-metrics` branch.
- **`agent-pr-review.yml`**: the agent review of a PR you opened yourself (see "Your own PRs" in `operations.md`). `prepare-pr.mjs` checks out the commit to review and puts the default branch's `.claude`, `.agent`, `CLAUDE.md` and `AGENTS.md` in the working tree, so a PR can't change the rules that review it. It never runs the PR's code. `after-manual-review.mjs` sets the `agent-review` status and posts one comment.

## PR stages
Each agent PR carries exactly one `stage:` label. `needs-human` is added on top of a stage and pauses it.

```mermaid
stateDiagram-v2
  [*] --> planning: issue dispatched
  planning --> plan_review: plan published
  planning --> planning: questions, then /answer
  plan_review --> implementing: you approve
  plan_review --> planning: you request changes
  implementing --> agent_review: tasks pushed
  agent_review --> agent_review: CI passes, review runs
  agent_review --> implementing: CI or review problems (rounds 1-2)
  agent_review --> human_review: review passes
  human_review --> implementing: you request changes
  human_review --> planning: /replan
  human_review --> [*]: you approve, merge
```

States are the labels `stage:planning`, `stage:plan-review`, `stage:implementing`, `stage:agent-review` and `stage:human-review`.

**What pauses a PR with `needs-human`:**
- a guard check fails
- the third failed round
- an agent run fails or returns no verdict
- too few helper agents ran
- the plan audit fails twice. This one pauses the issue, because no PR exists yet.

While `needs-human` is on, the router ignores CI results.

**Who is told.** Each issue has an owner: its assignees who are owners or reviewers, else the owners of the modules its PR changes, else the default `owners` (`resolveOwner` in `lib/issue-owner.mjs`, pure and tested). Scripts resolve it afresh at each step, so reassigning the issue hands it over, and assign the agent PR to it. Dispatch assigns an issue without an allowed assignee to whoever queued it and its author (`queueAssignees`), so the owner is the person who handed it over rather than the default `owners`. Every comment that adds `needs-human` or `needs-clarification`, plus the plan gate and the final review request, goes through `stopForPerson` in `lib/actions.mjs`, which puts the owner's mentions first. Labels alone notify nobody. Review requests go to the owner too. `test/stops.test.mjs` fails if a script adds either label another way.

## Labels
- **On issues:** `ready-for-agent` (queue it), `agent:in-progress` (running), `needs-clarification` (waiting for `/answer`), `needs-human`. The issue's owner is mentioned whenever either of the last two is added.
- **On PRs:**
  - `stage:*`, `needs-human`, `risk:low|medium|high`
  - `review-round:N`, the failed rounds so far
  - `plan-approved`, which you add to approve a plan without a review
  - `plan-revised` and `code-revised`, which count revisions for metrics
  - `escape`, which you add when an important change got past review
