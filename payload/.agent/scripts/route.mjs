import { readFileSync } from 'node:fs';
import { applyActions, resolveIssueOwner } from './lib/actions.mjs';
import { issueBranch } from './lib/branches.mjs';
import { issueFromBranch, parseReviewers, routeEvent } from './lib/decide.mjs';
import { api, apiList, defaultBranch, getState, labelNames, prFiles, prForBranch } from './lib/github.mjs';
import { protectedChanges } from './lib/rules.mjs';

const payload = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
const reviewers = parseReviewers(process.env.CONFIG_REVIEWERS);
// features.review_manual_pr: off, command or auto.
const manualMode = process.env.CONFIG_REVIEW_MANUAL_PR || 'command';

const describePr = (raw) => ({
  isAgent: issueFromBranch(raw.head.ref) !== null,
  labels: labelNames(raw),
  headSha: raw.head.sha,
  // A deleted fork has no head repo, so it counts as a fork.
  isFork: raw.head.repo?.full_name !== raw.base.repo.full_name,
  open: raw.state === 'open',
  draft: Boolean(raw.draft),
  author: raw.user.login,
});

const failedJobsOf = (runId) =>
  apiList(`actions/runs/${runId}/jobs`)
    .flatMap((page) => page.jobs ?? page)
    .filter((job) => job.conclusion === 'failure')
    .map((job) => job.name);

/** The latest CI run on a commit, as { status, conclusion, failedJobs }, or null if there is none. */
function latestCi(sha) {
  const ci = api(`actions/workflows/agent-ci.yml/runs?head_sha=${sha}&per_page=1`).workflow_runs?.[0];
  if (!ci) return null;
  return { status: ci.status, conclusion: ci.conclusion, failedJobs: ci.status === 'completed' ? failedJobsOf(ci.id) : [] };
}

// What agent-guard-harness found, for the stop comment. Null if it can't be read, so the comment falls back to the runbook.
function harnessChange(raw) {
  try {
    return { files: protectedChanges(prFiles(raw.number)), branch: raw.head.ref, base: raw.base.ref, defaultBranch: defaultBranch() };
  } catch (error) {
    console.log(`::warning::Could not list the harness files PR #${raw.number} changes: ${error.message}`);
    return null;
  }
}

function run(event, raw) {
  const pr = describePr(raw);
  if (event.kind === 'review' && pr.isAgent) {
    const { tasksDone, tasksTotal } = getState(raw.number);
    pr.progress = { tasksDone, tasksTotal };
  }
  const actions = routeEvent({ ...event, pr, reviewers, mode: manualMode });
  if (actions.length === 0) return;
  const issue = issueFromBranch(raw.head.ref);
  // Resolved afresh on every routed event, so a reassigned issue hands its PR to the new owner. A manual PR has no issue.
  const owner = issue === null ? [] : resolveIssueOwner(issue, { pr: raw.number });
  applyActions(actions, { issue, pr: raw.number, labels: pr.labels, owner });
}

switch (process.env.GITHUB_EVENT_NAME) {
  case 'issue_comment': {
    if (payload.issue.pull_request) {
      const raw = api(`pulls/${payload.issue.number}`);
      const { body, user } = payload.comment;
      if (/^\s*\/review\b/.test(body)) run({ kind: 'review-command', actor: user.login, body }, raw);
      else run({ kind: 'resume', actor: user.login, body, headCi: latestCi(raw.head.sha) }, raw);
      break;
    }
    const issue = api(`issues/${payload.issue.number}`);
    const labels = labelNames(issue);
    const actions = routeEvent({
      kind: 'answer',
      actor: payload.comment.user.login,
      body: payload.comment.body,
      issue: { labels },
      reviewers,
    });
    if (actions.length === 0) break;
    const pr = prForBranch(issueBranch(issue.number));
    const owner = resolveIssueOwner(issue.number, { pr: pr?.number });
    applyActions(actions, { issue: issue.number, pr: pr?.number, labels, owner });
    break;
  }
  case 'pull_request_review': {
    const { review } = payload;
    run(
      {
        kind: 'review',
        actor: review.user.login,
        review: { state: review.state.toLowerCase(), body: review.body ?? '', commitId: review.commit_id },
      },
      api(`pulls/${payload.pull_request.number}`),
    );
    break;
  }
  case 'pull_request':
    run({ kind: 'label', actor: payload.sender.login, label: payload.label.name }, api(`pulls/${payload.pull_request.number}`));
    break;
  case 'workflow_run': {
    const { workflow_run: ci } = payload;
    if (issueFromBranch(ci.head_branch) === null) {
      // A PR you opened yourself. GitHub lists no PRs here for forks, so they never get this far.
      const number = ci.pull_requests?.[0]?.number;
      if (manualMode !== 'auto' || !number) break;
      run({ kind: 'manual-ci', sha: ci.head_sha, conclusion: ci.conclusion }, api(`pulls/${number}`));
      break;
    }
    const raw = prForBranch(ci.head_branch);
    if (!raw) break;
    const full = api(`pulls/${raw.number}`);
    const failedJobs = failedJobsOf(ci.id);
    const harness = failedJobs.includes('agent-guard-harness') ? harnessChange(full) : null;
    run({ kind: 'ci', sha: ci.head_sha, conclusion: ci.conclusion, failedJobs, harness }, full);
    break;
  }
  default:
    throw new Error(`Unsupported event: ${process.env.GITHUB_EVENT_NAME}`);
}
