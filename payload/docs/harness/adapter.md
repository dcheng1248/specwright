# Agent adapter

Every agent run goes through one composite action, `.github/actions/agent-run`. It is the only place that knows which agent tool runs. Today it runs Claude Code through `anthropics/claude-code-action`. Supporting another tool means adding a branch for its `agent.runner` value there, and keeping this contract.

## Inputs
| Input | Meaning |
|---|---|
| `prompt` | What to do, usually "Use the harness-… skill for issue N". Everything else the agent needs is in `.agent-run/context.md` and the repo. |
| `schema` | Path to a JSON schema in `.agent/schemas/`. The run must return a result matching it. |
| `tools` | The tools the agent may use, in Claude Code's names, such as `Read,Edit,Bash(git diff:*)`. An adapter maps these to its tool's permissions. |
| `model` | The model for this role from the config, or empty for the tool's default. |
| `token`, `app-slug` | The GitHub App token and name. The agent never gets push rights: the scripts push. |
| `oauth-token`, `api-key` | Secrets for logins that use them. |

The adapter also reads `CONFIG_AGENT_RUNNER`, `CONFIG_AGENT_LOGIN`, `CONFIG_LOGIN_*` and the provider variables set by `agent-setup`.

## Outputs
| Output | Meaning |
|---|---|
| `structured-output` | The result as JSON matching `schema`. The `after-*` scripts act on it. |
| `execution-file` | The run log as a JSON list of messages in Claude Code's format. The scripts read it to count helpers (`lib/enforce.mjs`), find saved task progress (`lib/progress.mjs`) and record cost and tokens (`lib/metrics.mjs`). |

## What any adapter must guarantee
- The agent can read and edit the checkout, and run only the allowed tools. It cannot push, call `gh`, or fetch from the network.
- Skills in `.claude/skills/` are available to it by name, as the prompts assume.
- It can start helper agents, and they show up in the run log, because the implementer and reviewer are required to use them.
- The run ends only when the agent and its helpers have finished.

An adapter for a tool whose log format differs must also turn its log into Claude Code's format, or the helper checks will reject every run.
