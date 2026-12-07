# Changelog

Each version lists what changed for installed repos. `/specwright:harness-upgrade` reads this file, so put breaking changes and config changes under their own headings.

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
