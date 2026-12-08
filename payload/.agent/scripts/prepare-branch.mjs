// Switches to agent/issue-<N> based on the config's target branch, merges the target branch in, checks that the
// branch's harness matches the default branch's, removes merged issues' plans if the config says so, and links the
// harness's dependencies into .agent/node_modules. Runs from the copy in $HARNESS, so a branch cannot change it.
// Needs ISSUE, HARNESS, CONFIG_TARGET_BRANCH and DEFAULT_BRANCH; reads CONFIG_PLANS.
import { appendFileSync, lstatSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { folderBranchProblem, ISSUE_BRANCH_FOLDER, issueBranch } from './lib/branches.mjs';
import { git } from './lib/github.mjs';
import { otherPlanIssues, PLANS_DIR, removalMessage } from './lib/plans.mjs';
import { DEPENDENCY_LINK as LINK } from './lib/rules.mjs';

const { ISSUE: issue, HARNESS: harness, CONFIG_TARGET_BRANCH: targetBranch, DEFAULT_BRANCH: defaultBranch } = process.env;
// Where gather-context and the screenshot scripts write. Never part of the branch.
const RUN_DIR = '.agent-run';
// The harness paths an agent branch may not change. Plans are the agent's own output, and the link is made by this script.
const HARNESS_PATHS = ['.github', '.claude', 'CLAUDE.md', 'AGENTS.md', '.agent', ':(exclude).agent/plans', `:(exclude)${LINK}`];

const fail = (message) => {
  // An annotation keeps its line breaks only when they are encoded.
  console.log(`::error::${message.trim().replaceAll('%', '%25').replaceAll('\n', '%0A')}`);
  process.exit(1);
};
const exists = (ref) => {
  try {
    git(['rev-parse', '--verify', '--quiet', ref]);
    return true;
  } catch {
    return false;
  }
};
const harnessDiff = (from, to) => git(['diff', '--name-only', from, to, '--', ...HARNESS_PATHS]).split('\n').filter(Boolean);
const list = (files) => files.map((file) => `  ${file}`).join('\n');

const target = `origin/${targetBranch}`;
const base = `origin/${defaultBranch}`;
const branch = issueBranch(issue);
// GitHub can't create the issue branch next to this one, so the push at the end of the run would fail.
if (exists(`refs/remotes/origin/${ISSUE_BRANCH_FOLDER}`)) fail(folderBranchProblem());
if (!exists(target)) fail(`The target branch ${targetBranch} in .agent/config.yml does not exist.`);

git(['switch', '-c', branch, exists(`origin/${branch}`) ? `origin/${branch}` : target]);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `head-sha=${git(['rev-parse', 'HEAD'])}\n`);
try {
  git(['merge', '--no-edit', target]);
} catch (error) {
  fail(`Merging ${targetBranch} into ${branch} failed, usually from a conflict. Merge it locally, resolve, push, then retry.\n${error.stdout ?? ''}`);
}

// Ignore these in this checkout whatever the branch's .gitignore says, so `git add -A` never commits them: the link,
// and the run's own files.
const IGNORED = [
  { path: LINK, message: `chore: stop tracking the ${LINK} link` },
  { path: RUN_DIR, message: `chore: stop tracking ${RUN_DIR}/` },
];
const exclude = resolve(git(['rev-parse', '--git-path', 'info/exclude']));
let excluded = '';
try {
  excluded = readFileSync(exclude, 'utf8');
} catch {
  // No exclude file yet.
}
const missing = IGNORED.map(({ path }) => `/${path}`).filter((line) => !excluded.split('\n').includes(line));
if (missing.length > 0) appendFileSync(exclude, `${excluded && !excluded.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);

// Versions up to 0.1.2 committed the link, and up to 0.1.7 the run folder. Untrack them, so the branch recovers
// without a manual fix.
for (const { path, message } of IGNORED) {
  if (git(['ls-files', '--', path])) {
    git(['rm', '-r', '--cached', '--quiet', '--', path]);
    git(['commit', '--quiet', '-m', message]);
  }
}

if (targetBranch !== defaultBranch) {
  const drift = harnessDiff(base, target);
  if (drift.length > 0) {
    fail(
      `The harness on ${targetBranch} differs from ${defaultBranch} in:\n${list(drift)}\n` +
        `Merge ${defaultBranch} into ${targetBranch} to sync it, then retry.`,
    );
  }
}
const changed = harnessDiff(base, 'HEAD');
if (changed.length > 0) {
  fail(
    `The harness on ${branch} differs from ${defaultBranch} in:\n${list(changed)}\n` +
      `Agent branches may not change the harness. Remove these changes from ${branch} ` +
      `(for example \`git checkout ${base} -- <path>\`, or \`git rm\` for a file ${defaultBranch} does not have), push, then retry.`,
  );
}

// With `plans: remove_merged`, remove every other issue's plan. Plans reach the target branch only through a merged PR,
// so those issues are done, and the removal lands in the target branch with this PR. Plans this branch already removed
// are gone from HEAD, and the target branch never changes a merged plan, so a merge does not bring them back.
if (process.env.CONFIG_PLANS === 'remove_merged') {
  const folders = git(['ls-tree', '-d', '--name-only', 'HEAD', '--', `${PLANS_DIR}/`]).split('\n').filter(Boolean);
  const stale = otherPlanIssues(folders, issue);
  if (stale.length > 0) {
    git(['rm', '-r', '--quiet', '--', ...stale.map((number) => `${PLANS_DIR}/issue-${number}`)]);
    git(['commit', '--quiet', '-m', removalMessage(stale)]);
    console.log(`Removed the plans of merged issues: ${stale.map((number) => `#${number}`).join(', ')}.`);
  }
}

// Lets agents run the harness checks, such as check-ids, in the working tree.
const current = lstatSync(LINK, { throwIfNoEntry: false });
if (!(current?.isDirectory() && !current.isSymbolicLink())) {
  // Removes an old link, or the plain file a committed link becomes where links are off. Never follows a link.
  rmSync(LINK, { recursive: true, force: true });
  // The 'junction' type matters only on Windows, where it needs no extra rights.
  symlinkSync(join(harness, 'node_modules'), LINK, 'junction');
}
console.log(`On ${branch}, with ${targetBranch} merged in and the harness matching ${defaultBranch}.`);
