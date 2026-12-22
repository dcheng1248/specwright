import { appendFileSync, readFileSync } from 'node:fs';
import { decideDispatch, dispatchSummary, ignoredNotice, issueFromBranch, parseReviewers, shouldCloseIssue } from './lib/decide.mjs';
import { resolveIssueOwner } from './lib/actions.mjs';
import { queueAssignees } from './lib/issue-owner.mjs';
import {
  addLabels,
  api,
  apiList,
  closeIssueCompleted,
  comment,
  labelNames,
  ownersFromEnv,
  permissionOf,
  removeLabel,
  runWorkflow,
} from './lib/github.mjs';

function finishClosedPr() {
  if (process.env.GITHUB_EVENT_NAME !== 'pull_request') return;
  const { pull_request: pr } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const issue = issueFromBranch(pr.head.ref);
  if (issue === null) return;
  removeLabel(issue, 'agent:in-progress');
  if (!pr.merged) comment(issue, `PR #${pr.number} was closed without merging, so this issue is back in triage.`);
  const targetBranch = process.env.CONFIG_TARGET_BRANCH;
  const issueState = pr.merged ? api(`issues/${issue}`).state : null;
  if (shouldCloseIssue({ merged: pr.merged, baseBranch: pr.base.ref, targetBranch, issueState })) {
    comment(issue, `PR #${pr.number} merged into ${targetBranch}, so this issue is closed as completed.`);
    closeIssueCompleted(issue);
  }
}

function lastQueueLabel(number) {
  const events = apiList(`issues/${number}/events`).filter(
    (event) => event.event === 'labeled' && event.label?.name === 'ready-for-agent',
  );
  return events.at(-1);
}

// Tells a collaborator with write access, once per label or issue, why their issue was skipped.
function explainSkipped(skipped, issues) {
  const owners = ownersFromEnv();
  for (const item of skipped) {
    if (!item.kind) continue;
    try {
      const body = ignoredNotice({ kind: item.kind, actor: item.actor, permission: permissionOf(item.actor), owners });
      if (!body) continue;
      const key = item.kind === 'label' ? `label-${issues.find((issue) => issue.number === item.number)?.labelEventId}` : 'author';
      const marker = `<!-- agent-ignored: ${key} -->`;
      if (apiList(`issues/${item.number}/comments`).some((existing) => existing.body?.includes(marker))) continue;
      comment(item.number, `${body}\n\n${marker}`);
    } catch (error) {
      console.log(`Could not explain why #${item.number} was skipped: ${error.message}`);
    }
  }
}

// Before the plan run reads the owner, so the person who handed the issue over owns it from the start.
function assignQueuer(issue, reviewers) {
  const add = queueAssignees({ ...issue, reviewers });
  if (add.length === 0) return;
  try {
    api(`issues/${issue.number}/assignees`, { method: 'POST', body: { assignees: add } });
    console.log(`Assigned #${issue.number} to ${add.join(', ')}`);
  } catch (error) {
    console.log(`::warning::Could not assign #${issue.number} to ${add.join(', ')}: ${error.message}`);
  }
}

// Owners and reviewers whose write access GitHub reports as gone. A failed lookup counts as unknown, not stale.
function staleLogins() {
  return parseReviewers(process.env.CONFIG_REVIEWERS).filter((login) => {
    const permission = permissionOf(login);
    return permission === 'read' || permission === 'none';
  });
}

function loadIssues() {
  return apiList('issues?state=open')
    .filter((issue) => !issue.pull_request)
    .map((issue) => {
      const labels = labelNames(issue);
      const queued = labels.includes('ready-for-agent') && !labels.includes('agent:in-progress');
      const label = queued ? lastQueueLabel(issue.number) : undefined;
      return {
        number: issue.number,
        createdAt: issue.created_at,
        author: issue.user.login,
        assignees: (issue.assignees ?? []).map((user) => user.login),
        labels,
        labeledBy: label?.actor?.login ?? '',
        labelEventId: label?.id,
        blockers: queued
          ? apiList(`issues/${issue.number}/dependencies/blocked_by`).map((blocker) => ({
              number: blocker.number,
              state: blocker.state,
              stateReason: blocker.state_reason,
            }))
          : [],
      };
    });
}

if (!process.env.MAX_ACTIVE_ISSUES) {
  console.log('Repository setup has not run yet, so nothing is dispatched.');
  process.exit(0);
}

finishClosedPr();

const maxActive = Number(process.env.MAX_ACTIVE_ISSUES);
if (!Number.isInteger(maxActive) || maxActive < 1) throw new Error('MAX_ACTIVE_ISSUES must be a positive whole number');

const issues = loadIssues();
const reviewers = parseReviewers(process.env.CONFIG_REVIEWERS);
const decision = decideDispatch({ issues, maxActive, reviewers });

for (const number of decision.start) {
  assignQueuer(issues.find((issue) => issue.number === number), reviewers);
  addLabels(number, ['agent:in-progress']);
  removeLabel(number, 'ready-for-agent');
  runWorkflow('agent-plan.yml', { issue: String(number), mode: 'new', pr: '' });
  // Only notes an ignored assignee here; each later step resolves the owner again.
  resolveIssueOwner(number);
}

explainSkipped(decision.skipped, issues);

const summary = dispatchSummary(decision, issues, { staleLogins: staleLogins() });
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
