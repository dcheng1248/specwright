---
name: harness-upgrade
description: Upgrade the specwright pipeline in the current repo to this plugin's version, merging the repo's own edits, and open the upgrade PR.
disable-model-invocation: true
---

# Upgrade the pipeline

You work with the repo owner on their machine. The plugin root is two folders above this skill's base directory; below, `<plugin>` means that path. Ask before pushing or opening a PR.

## 1. Compare versions
Read `version` and `source` from `.agent/harness.lock` and `version` from `<plugin>/.claude-plugin/plugin.json`. If they match, say the repo is up to date and stop. Read `<plugin>/CHANGELOG.md` for every version after the installed one, and tell the owner what changes, the breaking changes and config changes first.

Done when the owner has seen the changes and wants to go ahead.

## 2. Fetch the installed version
Clone the installed version into a temporary folder: `git clone --depth 1 --branch v<installed> https://github.com/<source> <tmp>`. Its `payload/` folder is the base for merging. If the clone fails (the source moved or is gone), ask the owner for another source, such as their fork, or agree to continue with `--base none`, which leaves every file they edited for them to compare by hand.

Done when you have a base folder or the owner chose `none`.

## 3. Apply the upgrade
On a new branch `specwright/upgrade-<new version>` from the default branch, run `node <plugin>/scripts/upgrade.mjs --repo . --base <tmp>/payload` (or `--base none`). It prints a report and exits with 2 when files need a person:
- **CONFLICT**: resolve the conflict markers with the owner, file by file.
- **REVIEW**: compare the file with its `.specwright-new` twin, agree on the result with the owner, and delete the twin.

Done when no conflict markers or `.specwright-new` files remain (`git grep -n '<<<<<<<'` and `git status` show none).

## 4. Update the config
Apply each config change the changelog lists, editing `.agent/config.yml` with the owner. Then run `npm ci --prefix .agent`, `node .agent/scripts/check-config.mjs`, and `node .agent/scripts/codeowners.mjs print`. Show the CODEOWNERS result and any owners it replaces; write it with `codeowners.mjs write` once the owner agrees.

Done when `check-config.mjs` and `codeowners.mjs check` pass.

## 5. Open the upgrade PR
Commit, push and open a PR to the default branch with the upgrade report and the config changes in the body. If `target_branch` differs from the default branch, tell the owner that after merging they must merge the default branch into the target branch, or every agent run stops until they do.

Done when the PR is open and its link is given to the owner.
