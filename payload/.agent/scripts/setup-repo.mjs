// Safe to re-run. Usage: GITHUB_REPOSITORY=owner/repo node .agent/scripts/setup-repo.mjs --app-id <id> [--protect-default]
// Reviewers and owners come from .agent/config.yml, not from repo variables.
import { folderBranchProblem, ISSUE_BRANCH_FOLDER } from './lib/branches.mjs';
import { loadConfig } from './lib/config.mjs';
import { api, apiList, gh, repo } from './lib/github.mjs';
import { METRICS_BRANCH, ensureBranch } from './lib/store.mjs';

const option = (name) => {
  const index = process.argv.indexOf(`--${name}`);
  const value = index > 0 ? process.argv[index + 1] : undefined;
  if (!value) throw new Error(`Missing --${name}`);
  return value;
};
const appId = Number(option('app-id'));

// Checks that change nothing come first, so a problem stops the setup before it creates or protects anything.
// A branch named `agent` blocks every issue branch, agent/issue-<N>, whichever branch the config targets.
if (apiList(`git/matching-refs/heads/${ISSUE_BRANCH_FOLDER}`).some((ref) => ref.ref === `refs/heads/${ISSUE_BRANCH_FOLDER}`)) {
  console.error(folderBranchProblem());
  process.exit(1);
}
const config = loadConfig();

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

api(`branches/${encodeURIComponent(target)}/protection`, {
  method: 'PUT',
  body: {
    required_status_checks: {
      strict: false,
      checks: [
        { context: 'agent-verify' },
        { context: 'agent-guard-harness' },
        { context: 'agent-guard-core-paths' },
        { context: 'agent-review', app_id: appId },
      ],
    },
    enforce_admins: false,
    required_pull_request_reviews: {
      required_approving_review_count: 1,
      require_code_owner_reviews: true,
      dismiss_stale_reviews: true,
    },
    restrictions: null,
  },
});
console.log(`Protected ${target}.`);

// With a separate target branch, the default branch can be protected too: PRs only, with an approval.
// Moving work from the target branch to it stays a manual PR.
if (process.argv.includes('--protect-default') && defaultBranch !== target) {
  api(`branches/${encodeURIComponent(defaultBranch)}/protection`, {
    method: 'PUT',
    body: {
      required_status_checks: null,
      enforce_admins: false,
      required_pull_request_reviews: { required_approving_review_count: 1, require_code_owner_reviews: true, dismiss_stale_reviews: true },
      restrictions: null,
    },
  });
  console.log(`Protected ${defaultBranch}.`);
}
console.log('Repository setup is complete.');
