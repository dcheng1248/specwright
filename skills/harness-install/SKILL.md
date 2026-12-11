---
name: harness-install
description: Install the specwright agent pipeline into the current GitHub repo, configure it, and walk the owner through the one-time GitHub setup.
disable-model-invocation: true
---

# Install the pipeline

You work with the repo owner on their machine. The plugin root is two folders above this skill's base directory; below, `<plugin>` means that path. Its scripts are in `<plugin>/scripts/`.

Changes to GitHub (secrets, the App, branch protection, pushes, PRs) are outward-facing: say what each command does and get a yes before running it. Secret values never pass through this conversation: the owner runs those commands with the `!` prefix.

## 1. Check the starting point
- The repo has a GitHub remote, `gh auth status` succeeds, Node 20 or later is installed, and the working tree is clean.
- `.agent/harness.lock` is absent. If it exists, the harness is installed: point the owner to `/specwright:harness-upgrade` and stop.
- Note `owner/name` and the default branch (`gh repo view --json nameWithOwner,defaultBranchRef`).

Done when every check passes or the owner has fixed what failed.

## 2. Copy the files
On a new branch `specwright/install` from the default branch, run `node <plugin>/scripts/install.mjs --repo .`. If it lists clashing files, show them and agree with the owner how to move them, then rerun. Then run `npm ci --prefix .agent`.

Done when the script prints "Installed specwright".

## 3. Configure
Use the `harness-configure` skill. It writes `.agent/config.yml`, any missing spec docs, the rules files and `.github/CODEOWNERS`, with the owner reviewing each.

Done when `node .agent/scripts/check-config.mjs` passes.

## 4. Open the install PR
Commit everything, push, and open a PR to the default branch. The body lists what was installed, the config choices, and the setup still to do (step 5). The owner merges it; branch protection is not on yet, so a normal merge works.

Done when the PR is merged.

## 5. One-time GitHub setup
Do these in order, after the merge:
1. **GitHub App.** Run `node <plugin>/scripts/app-manifest.mjs --repo <owner/name>` and give the owner the page it writes. They open it, create the App, and paste back the `code` from the address bar. Run `node <plugin>/scripts/app-from-code.mjs --repo <owner/name> --code <code>`: it stores `APP_ID` and `APP_PRIVATE_KEY` as secrets and prints the App ID and an install link. The owner installs the App on this repo only.
2. **Agent login.** Read `agent.login` in the config and `docs/harness/auth.md`. For `api`, the owner runs `! gh secret set ANTHROPIC_API_KEY --repo <owner/name>` and pastes the key at the prompt. For `oauth`, they run `! claude setup-token`, then `! gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo <owner/name>`. Cloud logins follow the table in `auth.md`.
3. **Repo settings.** Run `GITHUB_REPOSITORY=<owner/name> node .agent/scripts/setup-repo.mjs --app-id <id>` on the default branch. Add `--protect-default` if `target_branch` differs from the default branch and the owner wants it protected. If `gates.code` isn't `none`, add `--app-slug <slug>` (the App's slug, from its page URL `github.com/apps/<slug>`). It creates the target branch from the default branch when missing.
4. **Issue intake.** The pipeline picks up issues labelled `ready-for-agent` by an owner or reviewer, and waits on GitHub's "blocked by" links. Suggest the `mattpocock-skills` plugin's `/grill-me` and `/to-tickets` for writing them, as one option.

Done when the secrets exist (`gh secret list`), the App is installed, and `setup-repo.mjs` prints "Repository setup is complete."

## 6. Hand over
Tell the owner how to start: label an issue `ready-for-agent`. Point them to `docs/harness/operations.md` for the review gates and `/specwright:pipeline-doctor` for when something is stuck.
