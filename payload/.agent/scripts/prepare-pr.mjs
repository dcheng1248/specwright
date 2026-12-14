// Checks out a PR you opened yourself for its agent review: detaches at the commit `/review` (or CI) asked about,
// puts the default branch's harness and agent instructions in the working tree, and links .agent/node_modules.
// Runs from the copy in $HARNESS. Needs PR, SHA, HARNESS and DEFAULT_BRANCH. Writes head-sha and base to $GITHUB_OUTPUT.
import { appendFileSync } from 'node:fs';
import { api, git } from './lib/github.mjs';
import { linkHarnessModules } from './lib/harness-link.mjs';

const { PR: number, SHA: sha, HARNESS: harness, DEFAULT_BRANCH: defaultBranch } = process.env;
// What the reviewer reads as instructions and rules. The PR's own versions stay in its commits, which is what it reviews.
const INSTRUCTION_PATHS = ['.claude', '.agent', 'CLAUDE.md', 'AGENTS.md'];

const fail = (message) => {
  console.log(`::error::${message}`);
  process.exit(1);
};
const exists = (ref) => {
  try {
    git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    return true;
  } catch {
    return false;
  }
};
const inTree = (ref, path) => git(['ls-tree', '--name-only', ref, '--', path]) !== '';

const pr = api(`pulls/${number}`);
if (pr.head.repo?.full_name !== pr.base.repo.full_name) fail(`PR #${number} comes from a fork, so it is not reviewed.`);
const base = pr.base.ref;
if (!exists(`origin/${base}`)) fail(`The base branch ${base} of PR #${number} was not found.`);
if (!exists(sha)) fail(`Commit ${sha} of PR #${number} was not found. It may have been force-pushed away. Comment /review again.`);

git(['switch', '--detach', sha]);
// Only the working tree changes, so `git diff origin/<base>...HEAD` still shows everything the PR changes here.
// Files the PR adds under these paths are removed too, so a PR can't add a skill that reviews it.
const source = `origin/${defaultBranch}`;
const paths = INSTRUCTION_PATHS.filter((path) => inTree(source, path) || inTree('HEAD', path));
if (paths.length > 0) git(['restore', `--source=${source}`, '--worktree', '--', ...paths]);
linkHarnessModules(harness);

if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `head-sha=${sha}\nbase=${base}\n`);
console.log(`On ${sha} of PR #${number}, reviewing against ${base}, with ${defaultBranch}'s instructions in the working tree.`);
