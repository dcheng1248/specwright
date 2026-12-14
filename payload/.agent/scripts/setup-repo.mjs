// Safe to re-run. Usage: GITHUB_REPOSITORY=owner/repo node .agent/scripts/setup-repo.mjs --app-id <id> [--protect-default]
// With gates.code on, the App may merge into the target branch without an approval.
// Reviewers and owners come from .agent/config.yml, not from repo variables.
import { folderBranchProblem, ISSUE_BRANCH_FOLDER } from './lib/branches.mjs';
import { loadConfig } from './lib/config.mjs';
import { api, apiList, gh, repo } from './lib/github.mjs';
import { rulesetWrites, rulesets } from './lib/rulesets.mjs';
import { METRICS_BRANCH, ensureBranch } from './lib/store.mjs';

const optional = (name) => {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 ? process.argv[index + 1] : undefined;
};
const option = (name) => {
  const value = optional(name);
  if (!value) throw new Error(`Missing --${name}`);
  return value;
};
const appId = Number(option('app-id'));
// Up to 0.1.13, gates.code needed the App's slug. The rulesets use its ID, so the slug is accepted and ignored.
if (optional('app-slug')) console.log('Ignoring --app-slug: it is no longer needed, as the rulesets use --app-id.');

// Checks that change nothing come first, so a problem stops the setup before it creates or protects anything.
// A branch named `agent` blocks every issue branch, agent/issue-<N>, whichever branch the config targets.
if (apiList(`git/matching-refs/heads/${ISSUE_BRANCH_FOLDER}`).some((ref) => ref.ref === `refs/heads/${ISSUE_BRANCH_FOLDER}`)) {
  console.error(folderBranchProblem());
  process.exit(1);
}
const config = loadConfig();
// The code gate merges without your approval, so the App may bypass the approval ruleset.
const skipsCodeReview = config.gates.code !== 'none';

const LABELS = {
  'ready-for-agent': ['0e8a16', 'Queued for the pipeline'],
  'agent:in-progress': ['1d76db', 'Issue the pipeline is working on'],
  'needs-clarification': ['d93f0b', 'Planner is waiting for /answer'],
  'stage:planning': ['c5def5', 'Planner working'],
  'stage:plan-review': ['fbca04', 'Waiting for plan review'],
  'stage:implementing': ['c5def5', 'Implementer working'],
  'stage:agent-review': ['c5def5', 'CI and agent review'],
  'stage:human-review': ['fbca04', 'Waiting for final approval'],
  'plan-approved': ['0e8a16', 'Approves the plan at plan review'],
  'needs-approval': ['d93f0b', 'Keeps every human gate for this issue'],
  'skipped:plan': ['ededed', 'The plan gate was skipped by risk'],
  'skip-code-review': ['d4c5f9', 'Lets gates.code merge this issue without your final review'],
  'skipped:code': ['ededed', 'Merged without human code review'],
  'needs-human': ['b60205', 'The pipeline stopped and needs you'],
  'risk:low': ['c2e0c6', 'Low risk'],
  'risk:medium': ['fef2c0', 'Medium risk'],
  'risk:high': ['f9d0c4', 'High risk'],
  'priority:high': ['b60205', 'Dispatch starts it before medium and low'],
  'priority:medium': ['fbca04', 'Dispatch starts it before low; the default'],
  'priority:low': ['c2e0c6', 'Dispatch starts it last'],
  'plan-revised': ['ededed', 'Plan was revised after review'],
  'code-revised': ['ededed', 'Code was revised after review'],
  'review-round:1': ['ededed', 'Failed agent review rounds'],
  'review-round:2': ['ededed', 'Failed agent review rounds'],
  'review-round:3': ['ededed', 'Failed agent review rounds'],
  escape: ['b60205', 'Important change first noticed at merge'],
};

for (const [name, [color, description]] of Object.entries(LABELS)) {
  gh(['label', 'create', name, '--repo', repo(), '--color', color, '--description', description, '--force']);
}

for (const [name, value] of Object.entries({ MAX_ACTIVE_ISSUES: '1' })) {
  gh(['variable', 'set', name, '--repo', repo(), '--body', value]);
}

// Older installs kept reviewers and the login in variables. The config replaces them.
for (const name of ['AGENT_REVIEWERS', 'CLAUDE_AUTH']) {
  try {
    gh(['variable', 'delete', name, '--repo', repo()]);
  } catch {
    // Not set.
  }
}

const target = config.target_branch;
const defaultBranch = api(`/repos/${repo()}`).default_branch;

const MERGE_SETTING = { squash: 'allow_squash_merge', merge: 'allow_merge_commit', rebase: 'allow_rebase_merge' };
api(`/repos/${repo()}`, { method: 'PATCH', body: { allow_auto_merge: true, [MERGE_SETTING[config.merge.method]]: true } });

if (config.features.metrics) ensureBranch(METRICS_BRANCH, '# Agent metrics\n\nWritten by the pipeline.\n');

// The target branch starts as a copy of the default branch, so it has the same harness.
try {
  api(`git/ref/heads/${target}`);
} catch {
  const sha = api(`git/ref/heads/${defaultBranch}`).object.sha;
  api('git/refs', { method: 'POST', body: { ref: `refs/heads/${target}`, sha } });
  console.log(`Created ${target} from ${defaultBranch}.`);
}

// The merge rules are rulesets, found and updated by name, so re-runs create no duplicates. See lib/rulesets.mjs for
// why they are not branch protection. Re-running with gates.code none removes the App's bypass.
// With a separate target branch, --protect-default also protects the default branch: PRs only, with an approval.
// Moving work from the target branch to it stays a manual PR.
const protectDefault = process.argv.includes('--protect-default') && defaultBranch !== target;
const wanted = rulesets({ target, defaultBranch, appId, skipsCodeReview, protectDefault });
try {
  for (const { method, path, body } of rulesetWrites(wanted, apiList('rulesets'))) {
    api(path, { method, body });
    console.log(`${method === 'POST' ? 'Created' : 'Updated'} ruleset ${body.name}.`);
  }
} catch (error) {
  if (api(`/repos/${repo()}`).private) {
    console.error('Could not write the rulesets. Rulesets on a private repo need GitHub Pro, Team or Enterprise: upgrade the plan or make the repo public, then re-run.');
  }
  throw error;
}
if (skipsCodeReview) console.log(`The App (ID ${appId}) may merge into ${target} without an approval, for gates.code. Required checks still apply.`);

// Up to 0.1.13 these rules were branch protection. Branch protection and rulesets both apply, so its approval rule
// would still block the App. Removed only now, so the branch is never left without rules.
for (const branch of protectDefault ? [target, defaultBranch] : [target]) {
  const protection = `branches/${encodeURIComponent(branch)}/protection`;
  try {
    api(protection);
  } catch {
    continue; // Not protected.
  }
  // Not caught: if this fails, the old approval rule still applies, so setup must not report success.
  api(protection, { method: 'DELETE' });
  console.log(`Removed the branch protection on ${branch}: the rulesets replace it.`);
}
console.log('Repository setup is complete.');
