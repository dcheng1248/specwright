---
name: harness-configure
description: Write or update the specwright pipeline's .agent/config.yml, with the spec docs, rule files and CODEOWNERS it needs. Use during install, or when the repo's modules, owners, core paths or commands change.
---

# Configure the pipeline

You work with the repo owner on their machine. The plugin root is two folders above this skill's base directory; below, `<plugin>` means that path. The harness files are already in the repo, with `npm ci --prefix .agent` run.

Read `.agent/config.example.yml` (every setting, with comments) and `docs/harness/spec.md` (the spec format) first. The config is the single source of truth for the repo's layout: whatever you learn goes there, not into other docs.

**Draft, then confirm.** You draft from what the repo shows; the owner decides. Ask in short rounds, a few related questions at a time, each with your recommended answer, and ask only what the repo cannot tell you.

## 1. Draft
If `.agent/config.yml` exists, it is the draft: this is a re-run, so ask only about what the owner wants to change. Otherwise run `node <plugin>/scripts/detect.mjs --repo .`. It prints a draft config as JSON and `notes`: the guesses to confirm and the gaps to fill.

Done when you have a draft and a list of open points from the notes.

## 2. Settle the open points
Work through every note, plus these, which only the owner can decide:
- **Commands.** Run the setup and verify commands once to show they work here.
- **Modules.** Names, paths, and each module's `depends_on`. Check the dependencies against the imports in the code and point out any import that breaks them.
- **Core paths.** Walk through the guesses one by one: a core path is one where a change needs the plan to say so and an owner to approve it. Most repos keep architecture docs, public entry points, and schemas or data models.
- **Risk paths.** `medium_paths` make any PR that touches them at least medium risk; walk through the drafted ones (usually dependency manifests, lock files and build config). `high_paths` make it high whatever the change: recommend leaving it empty unless a path is risky on any edit, such as a migrations folder or deploy config. Risk decides which PRs `gates.plan` and `gates.code` may skip (`docs/harness/risk-rules.md`).
- **Use case IDs.** Confirm `spec.id_pattern` (default `UC-{MODULE}-{NNN}`), or keep the repo's own scheme if it has one, and `spec.tests`, the files scanned for IDs.
- **Owners and reviewers.** List who has write access or more: `gh api --paginate repos/<owner/name>/collaborators -q '.[] | select(.permissions.push) | "\(.login) \(.role_name)"'`. Suggest each person as an owner or a reviewer, and skip bots and shared or service accounts. Recommend few owners: they approve core paths and harness changes at merge. Reviewers can queue issues and approve plans, which starts agents writing code, so suggest only people who should. On a re-run, show only collaborators not yet listed, and listed logins that lost write access. Owners per module where different people own different modules. Individual GitHub logins only.
- **Branches and merging.** `target_branch` (another branch than the default means the harness must be kept on both; see `docs/harness/architecture.md`). It can't be `agent` or start with `agent/`: issue branches are `agent/issue-<N>`, and git can't hold a branch `agent` next to them. When it should differ from the default branch, recommend `agent-main`. Then `merge.mode` and `merge.method`. And `plans`: recommend `remove_merged`, so merged issues' plans don't pile up in the target branch where later readers may take them for the current design; `keep` leaves them there. And `gates.plan`: recommend `none` for a new install, and explain that once the scorecard's low-risk streak meets the bar in `docs/harness/risk-rules.md`, `low` lets low-risk plans go straight to implementation. `needs-approval` on an issue keeps the gate for that issue. And `gates.code`: recommend `none` for a new install. When set, a PR whose issue an owner or reviewer labelled `skip-code-review` merges without final review if its risk after coding is at or below the level; say that this lets the App bypass the approval requirement, and that `setup-repo.mjs` must be re-run whenever it is turned on or off.
- **Agent login.** `agent.login` and its settings, from `docs/harness/auth.md`. Recommend `api` unless the owner runs it on their own subscription for their own repo.
- **Models.** `models` per role: planner, auditor, implementer and reviewer; empty uses Claude Code's default. Recommend `opus` for planner and reviewer, where judgement matters most, and `sonnet` for auditor and implementer. Mention that stronger models cost more per run.
- **Metrics.** `features.metrics`: recommend `true`. The scorecard it writes is how the owner decides when to turn on `gates.plan` or `gates.code`. Say that the `agent-metrics` branch is as visible as the repo, so on a public repo it is public, though it holds only numbers and short labels.
- **Review of manual PRs.** `features.review_manual_pr`: whether PRs people open themselves, from branches in this repo into any base branch, get the agent review. Recommend `command` (the default): an owner or reviewer comments `/review`. `auto` also runs it after every CI pass on PRs by owners or reviewers that aren't drafts, which costs a review per push. `off` turns it off. Forks are never reviewed. On PRs into `target_branch`, the merge needs a passing review, so with `off` those PRs can only merge through the admin bypass. See "Your own PRs" in `docs/harness/operations.md`.
- **Rules.** Rules reviewers should enforce that no linter can, such as the language of user-facing text or a domain rule. Write them as short sentences in `.agent/project-rules.md`. Planning rules, such as "any change to stored data needs a migration", go in `.agent/plan-rules.md`. Leave a rules file out if there are none.
- **Screenshots.** Only for a UI whose build is a static web bundle: the build output folder, the scenario file and the UI paths. If the first screen isn't at `/`, set `entry` to its page, such as `diagram.html`. If the UI needs a server, set `backend` to the command that starts it in the foreground from the repo root, and `backend_ready` to the `host:port` it listens on. Make sure `commands.build` builds the server too, and that screenshot `setup` installs its runtime, such as Java. See `docs/harness/operations.md`.

Write `.agent/config.yml` from the example's layout and comments, filled with the agreed values. Done when `node .agent/scripts/check-config.mjs` reports only missing spec files, which step 3 creates.

## 3. Spec docs
- **Missing architecture docs.** Draft them from the code: the root doc gets the module diagram from `depends_on`, a data flow diagram, and the "What goes where" table from `docs/harness/spec.md`. A module's doc gets its main parts and how they connect. Structure only, in plain words. Show each draft to the owner.
- **Missing use case files.** Create each with a heading and an empty table, in the format from `docs/harness/spec.md`.
- **Backfill.** Ask: "Write use cases for existing behaviour now? None, one module, or all modules." With none, the files start empty and grow with each issue. Otherwise, for each chosen module: write one use case per behaviour a user or caller can see, split into one-rule sub-cases. Where an existing test covers one, add the ID to that test's name or a comment and mark it `implemented`; mark the rest `untested`. Show the owner each module's list before moving on.

Done when `check-config.mjs` passes and `node .agent/scripts/check-ids.mjs` passes.

## 4. CODEOWNERS
Run `node .agent/scripts/codeowners.mjs print`. Show the owner the generated block, and every "Replaces owners" line: each one is a path where the repo's own CODEOWNERS lines named someone else, and the block now wins. For each, ask whether to keep the block's owners or add the earlier owner to the module's or the default `owners`. Then run `codeowners.mjs write`.

Done when `codeowners.mjs check` passes.

## 5. Point agents at the config
In `AGENTS.md`, or `CLAUDE.md` if that is what the repo uses, add this block once (replace it on a re-run):

```markdown
<!-- specwright -->
## Agent pipeline
Issues labelled `ready-for-agent` are planned, built and reviewed by the pipeline. `.agent/config.yml` describes this repo's modules, spec docs, core paths and commands; `docs/harness/spec.md` the spec format; `docs/harness/operations.md` how to work with it.
<!-- /specwright -->
```

## 6. Check
Run `check-config.mjs`, `check-ids.mjs`, `codeowners.mjs check` and the verify command. Done when all four pass. Summarize the config choices for the owner in a few lines.
