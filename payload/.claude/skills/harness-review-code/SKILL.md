---
name: harness-review-code
description: Review an agent branch against its target branch along separate standards and spec axes, using two helper reviewers, for the unattended pipeline.
---

# Review code

Background and the code-smell list are in `upstream-code-review.md` in this folder. Where it conflicts with this file, this file wins.

## Required method
You must **start two helper reviewers with the Agent tool, in the same message**, so they run in parallel. A script counts them. With fewer than two, the review is rejected and the PR is marked `needs-human`, even if your verdict is correct.

Run both in the foreground: never set `run_in_background`. This run ends when you return your verdict, and a helper still working is killed with it.

1. Pin the fixed point: `origin/<target>`, where `<target>` is `target_branch` in `.agent/config.yml`. Confirm `git diff origin/<target>...HEAD` is not empty.
2. **Standards helper.** Give it the diff command, `git log origin/<target>..HEAD --oneline`, the standards sources (`CLAUDE.md` or `AGENTS.md`, the project rules file named by `rules.project` in `.agent/config.yml`, and each affected module's `architecture` file from the config), and the full smell baseline from `upstream-code-review.md`. Use that file's Standards brief.
3. **Spec helper.** Give it the same diff command and commit list, plus the spec: `.agent-run/context.md`, `.agent/plans/issue-<N>/brief.md` and `tasks.md`, the affected modules' use case files, and the architecture docs (all named in `.agent/config.yml`). Use that file's Spec brief.
4. Wait for both. Turn their reports into findings for the combined verdict.

**A PR a person opened.** When `.agent-run/context.md` says `Mode: manual-review`, `<target>` is the base branch it names, not `target_branch`. There is no `brief.md` or `tasks.md`: the spec helper's spec is the context file, plus the use case and architecture docs. A missing plan is not a finding. Such a PR may change the harness (`.github`, `.claude`, `.agent`, `CLAUDE.md`, `AGENTS.md`); review those changes like any code. The working tree has the default branch's copies of those files, so tell both helpers to read the PR's versions with `git show HEAD:<path>`.

## Overrides
- Nobody can answer questions, so never ask. Do not use an issue tracker.
- Change nothing, and do not post anything.
- Severity:
  - `critical`: wrong behaviour, data loss, or a missing requirement.
  - `important`: a breach of a documented standard, or scope nobody asked for.
  - `minor`: a judgement call, including every code-smell finding.
- Use axis `standards` or `spec`.
- Deleted `.agent/plans/issue-<M>/` folders of other issues, from a `chore: remove the plan… of merged issue…` commit, are the pipeline's own cleanup (`plans: remove_merged`), not scope. Never report them, and tell both helpers so.

The verdict is `changes` if any finding is `critical` or `important`. Otherwise it is `pass`.
