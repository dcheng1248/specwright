---
name: harness-review-against-docs
description: Check that an agent branch matches the architecture docs, use case IDs, brief and project rules.
---

# Review against docs

Change nothing and post nothing. The target branch is `target_branch` in `.agent/config.yml`; below, `<target>` stands for it. Compare `git diff origin/<target>...HEAD` with the docs, and report each problem as a finding with axis `docs` or `project`. `.agent/config.yml` names the docs: the root architecture doc, each module's architecture and use case files, the use case ID pattern, the screenshot settings and the rule files.

Ignore deleted `.agent/plans/issue-<M>/` folders of other issues: the pipeline removes merged issues' plans itself (`plans: remove_merged`).

**A PR a person opened.** When `.agent-run/context.md` says `Mode: manual-review`, `<target>` is the base branch it names. There is no brief, so skip rule 4 and check instead that the change does nothing important the PR description doesn't mention. There are no screenshots, so skip rule 7. Harness changes are allowed; check them against the docs like any code, reading the PR's versions with `git show HEAD:<path>`.

Report `important` or higher if:
1. Code behaves differently from the architecture docs or a module's use case file, or a module depends on a module outside its `depends_on` in the config.
2. Data flow or class diagrams no longer match the code.
3. A use case is marked `implemented` without a test that references its ID, or new behaviour has no use case.
4. The change does something important that `.agent/plans/issue-<N>/brief.md` does not mention.
5. The change breaks a rule in the project rules file (`rules.project`), if the config names one. Use axis `project`.
6. Screenshots are enabled and the change adds or changes a screen, but the `features.screenshots.scenarios` file has no scenario that shows it.
7. A changed or new screen looks broken. `.agent-run/screenshots/result.json` lists each screen's status. Look at every `changed` and `new` screen in `after/` with the Read tool, and for `changed` ones compare it with `before/`. Report missing text or images, overlapping or cut-off content, a layout that contradicts the docs, a change the brief does not explain, and every `failed` screen. Skip `unchanged` screens. Use axis `docs`.

Report `minor` if a doc change adds exact values (numbers, colours, sizes, wording, element IDs) instead of naming where they live in code, or edits an architecture file without a structural change.

Also rate risk from `docs/harness/risk-rules.md` and return it as `risk` in the combined verdict. Rate it from what the diff really does, not from the brief.
