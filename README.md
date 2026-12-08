# specwright

A spec-driven agent pipeline for GitHub. You write an issue; agents plan it, update the spec, write the code and review it, and you approve at two gates: the plan and the final code.

> **Status: early (0.1.x).** It runs on real repos, but expect breaking changes between versions. `CHANGELOG.md` lists them, and `/specwright:harness-upgrade` walks you through each one.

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

## Install
In Claude Code, in your repo:
```
/plugin marketplace add dcheng1248/specwright
/plugin install specwright@specwright
/specwright:harness-install
```
The install copies the pipeline into your repo, writes `.agent/config.yml` with you (where your spec docs are, your modules, owners, core paths and commands), and walks you through creating the GitHub App and secrets. Everything it adds is yours to read and change; nothing calls back to this repo at run time.

| Skill | When |
|---|---|
| `/specwright:harness-install` | Once per repo |
| `/specwright:harness-configure` | When your modules, owners, core paths or commands change |
| `/specwright:harness-upgrade` | To move to a newer version, keeping your own edits |
| `/specwright:pipeline-doctor` | When an issue or PR is stuck |

Requirements: a GitHub repo, the `gh` CLI, Node 20 or later, and an Anthropic API key or another Claude Code login (see `payload/docs/harness/auth.md`). Your project can be in any language.

## License
MIT. Some skills are adapted from MIT-licensed projects; see `payload/.agent/licenses/THIRD_PARTY.md`.
