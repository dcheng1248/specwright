import { existsSync, readFileSync } from 'node:fs';
import { applyActions, askForReview, resolveIssueOwner, runUrl, setCommitStatus, stopForPerson } from './lib/actions.mjs';
import { failedRound, failureHint } from './lib/decide.mjs';
import { REQUIRED_REVIEW_HELPERS, checkHelpers } from './lib/enforce.mjs';
import { summarizeExecution } from './lib/metrics.mjs';
import { addLabels, api, comment, gh, getState, labelNames, prFiles, removeLabel, repo, setStage, updateState } from './lib/github.mjs';
import { loadConfig } from './lib/config.mjs';
import { classifyRisk, maxRisk, riskOptions } from './lib/rules.mjs';

const { ISSUE: issue, PR: pr, REVIEWED_SHA: sha, VERDICT: raw, EXECUTION_FILE } = process.env;
const current = api(`pulls/${pr}`);
const labels = labelNames(current);

if (current.head.sha !== sha) {
  console.log('The PR moved on during review, so this verdict is ignored.');
  process.exit(0);
}

// Before reading the state below, so the assignment this records isn't overwritten.
const owner = resolveIssueOwner(issue, { pr });

let verdict = null;
try {
  verdict = JSON.parse(raw);
} catch {
  // Handled below.
}

const messages = EXECUTION_FILE && existsSync(EXECUTION_FILE) ? JSON.parse(readFileSync(EXECUTION_FILE, 'utf8')) : [];
const shortfall = checkHelpers(summarizeExecution(messages).subagent_calls, REQUIRED_REVIEW_HELPERS, 'review');
const problem = !['pass', 'changes'].includes(verdict?.verdict) ? 'Agent review did not return a verdict.' : shortfall;
if (problem) {
  setCommitStatus(sha, 'failure', 'Agent review did not finish');
  stopForPerson(pr, `${problem}\n\n${failureHint('agent review')}\n\nRun: ${runUrl()}`, { owner, label: 'needs-human' });
  process.exit(1);
}

const floor = classifyRisk(prFiles(pr), riskOptions(loadConfig()));
const labelled = labels.find((name) => name.startsWith('risk:'))?.slice(5) ?? 'low';
const state = getState(pr);
const risk = maxRisk(maxRisk(labelled, floor.level), verdict.risk ?? 'low');
if (risk !== labelled) {
  removeLabel(pr, `risk:${labelled}`);
  addLabels(pr, [`risk:${risk}`]);
  comment(pr, `Risk raised from ${labelled} to ${risk} after coding: ${floor.reasons.join(', ') || 'agent review'}.`);
}
updateState(pr, { ...state, riskAfterCode: risk });

if (verdict.verdict === 'pass') {
  setCommitStatus(sha, 'success', 'Agent review passed');
  if (current.draft) gh(['pr', 'ready', pr, '--repo', repo()]);
  setStage(pr, 'stage:human-review', labels);
  const finish = process.env.CONFIG_MERGE_MODE === 'manual' ? 'Approve it, then merge it' : 'Approve it to merge it';
  stopForPerson(pr, `Agent review passed, so this PR is ready for your final review. ${finish}, or request changes to send it back.`, { owner });
  askForReview(pr, owner);
} else {
  setCommitStatus(sha, 'failure', 'Agent review found problems');
  const findings = (verdict.findings ?? [])
    .map((item) => `- **${item.severity} / ${item.axis}** \`${item.file ?? 'general'}\`: ${item.summary}`)
    .join('\n');
  comment(pr, `<!-- agent-findings -->\nAgent review found problems.\n\n${findings}`);
  applyActions(failedRound(labels, 'review'), { issue: Number(issue), pr: Number(pr), labels, owner });
}
