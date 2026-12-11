# Pipeline setup

The `specwright` Claude Code plugin does all of this for you: run `/specwright:harness-install`. These are the same steps by hand. Below, `<repo>` is `owner/name`.

## 1. Copy the files and configure
1. Copy everything in the plugin's `payload/` folder into the repo, and create `.agent/harness.lock` with `node <plugin>/scripts/install.mjs --repo .`, which also refuses to overwrite your files.
2. Run `npm ci --prefix .agent`.
3. Write `.agent/config.yml` from `.agent/config.example.yml`. Run `node .agent/scripts/check-config.mjs` until it passes.
4. Run `node .agent/scripts/codeowners.mjs print`, check the result, then `write`.
5. Merge all of it into the default branch through a PR.

## 2. Create the GitHub App
1. Open <https://github.com/settings/apps/new> (for an organization, its settings page).
2. Name it anything unique. Use the repo URL as the homepage. Untick **Webhook > Active**.
3. Under **Repository permissions**, set these to **Read and write**: Actions, Commit statuses, Contents, Issues, Pull requests. Do not grant Workflows.
4. Create it, note the **App ID**, generate a private key, and install the App on this repo only.

## 3. Add the secrets
```
gh secret set APP_ID --repo <repo>
gh secret set APP_PRIVATE_KEY --repo <repo> < path/to/private-key.pem
```
Then the agent login's secret, from `auth.md`. Delete the local key file afterwards.

## 4. Configure the repo
```
GITHUB_REPOSITORY=<repo> node .agent/scripts/setup-repo.mjs --app-id <APP_ID>
```
This reads `.agent/config.yml` and sets labels, variables, the merge method, the `agent-metrics` branch, the target branch and its protection. Add `--protect-default` to also protect the default branch when it differs from the target branch. When `gates.code` is on, add `--app-slug <slug>` (the end of the App's page URL) so the App may merge without an approval. It is safe to re-run.

## 5. Write issues
Label an issue `ready-for-agent` to queue it. Use GitHub's "blocked by" links for dependencies; a "Blocked by" line in the issue text is ignored. The `mattpocock-skills` plugin's `/grill-me` and `/to-tickets` are one way to write good issues. See `operations.md`.
