# specwright

A spec-driven agent pipeline for GitHub. You write an issue; agents plan it, update the spec, write the code and review it, and you approve at two gates: the plan and the final code.

> **Status: early.** The pipeline is being made portable. Until `v0.1.0`, the files in `payload/` are still set up for the repo they came from, and the install, configure and upgrade skills don't exist yet.

## How it works
- **Spec:** architecture docs describe structure; each module's use case file describes behaviour, with IDs that tests reference.
- **Pipeline:** GitHub Actions workflows and scripts move each issue through plan, audit, implement, CI, agent review and your approval. All state lives in GitHub labels and comments.
- **Agents:** Claude Code, running the skills in `payload/.claude/skills/`.

## Layout
| Path | What it is |
|---|---|
| `payload/` | Files copied into your repo on install |
| `skills/` | Claude Code skills for you: install, configure, upgrade, and `pipeline-doctor` |
| `test/` | Tests for the pipeline scripts |
| `.claude-plugin/` | Plugin and marketplace manifests |

## Install (planned)
```
/plugin marketplace add dcheng1248/specwright
/plugin install specwright@specwright
```
Then run `/specwright:harness-install` in your repo.

## License
MIT. Some skills are adapted from MIT-licensed projects; see `payload/.agent/licenses/THIRD_PARTY.md`.
