# Changelog

Each version lists what changed for installed repos. `/specwright:harness-upgrade` reads this file, so put breaking changes and config changes under their own headings.

## Unreleased
First portable version, extracted from the repo where the pipeline was built.

### Config changes
- New file `.agent/config.yml` (format in `.agent/config.example.yml`) replaces `.agent/core-paths.yml`, `.agent/risk-rules.yml` and the repo variables `AGENT_REVIEWERS` and `CLAUDE_AUTH`.

### Breaking changes
- Workflows, actions and skills are renamed with `agent-` and `harness-` prefixes, and the required checks are now `agent-verify`, `agent-guard-harness` and `agent-guard-core-paths`. Re-run `setup-repo.mjs` to update branch protection.
