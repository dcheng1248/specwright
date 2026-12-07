# Agent login

`agent.login` in `.agent/config.yml` picks how agents sign in. Secrets are GitHub secrets, never config. Non-secret IDs go under `agent.login_settings`, and provider variables under `agent.env`. Change the config through a normal PR; the next run uses it.

| `login` | Secret or setup | `login_settings` | Costs in metrics |
|---|---|---|---|
| `api` (default) | Secret `ANTHROPIC_API_KEY` from the Anthropic Console | none | billed |
| `oauth` | Secret `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token` | none | estimated |
| `federation` | A workload identity federation rule in the Anthropic Console, trusting this repo's GitHub OIDC tokens | `federation_rule_id`, `organization_id`; optional `service_account_id`, `workspace_id` | billed |
| `bedrock` | An AWS IAM role that trusts this repo's GitHub OIDC tokens and may call Bedrock | `role_to_assume`; `env.AWS_REGION` | billed |
| `vertex` | A Google Cloud workload identity provider and service account with Vertex AI access | `workload_identity_provider`, `service_account`; `env.ANTHROPIC_VERTEX_PROJECT_ID`, `env.CLOUD_ML_REGION` | billed |
| `foundry` | A Microsoft Entra app with a federated credential for this repo, and a Foundry resource | `client_id`, `tenant_id`, `subscription_id`; `env.ANTHROPIC_FOUNDRY_RESOURCE` or `env.ANTHROPIC_FOUNDRY_BASE_URL` | billed |

Setting a secret: `gh secret set ANTHROPIC_API_KEY --repo <owner>/<repo>`, then paste the value. Consider a spend limit on the key.

## Models on cloud providers
Bedrock, Vertex and Foundry name models differently, such as `anthropic.claude-…` on Bedrock. Put the provider's model IDs under `models` in the config, or set `env.ANTHROPIC_DEFAULT_OPUS_MODEL` and friends so aliases like `opus` resolve.

## Subscription tokens
Anthropic documents `claude setup-token` for CI: "For CI pipelines, scripts, or other environments where interactive browser login isn't available, generate a one-year OAuth token with `claude setup-token`." Its terms also say subscription logins are "designed to support ordinary use of Claude Code" and that plan limits "assume ordinary, individual usage" ([legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)). Use `oauth` only with your own subscription, for your own repos, and check your plan's terms. For a team, a company or anything you run for other people, use an API key or a cloud provider.

## Other agent tools
`agent.runner` names the tool that runs agents. Only `claude-code` exists so far. See `adapter.md` for what another tool's adapter must do.
