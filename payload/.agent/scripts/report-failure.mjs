import { resolveIssueOwner, runUrl, setCommitStatus, stopForPerson } from './lib/actions.mjs';
import { failureHint, planFailureStage } from './lib/decide.mjs';
import { comment, labelNames, api, setStage } from './lib/github.mjs';

const { ISSUE: issue, PR: pr, STAGE_NAME: stage, REVIEWED_SHA: sha, MODE: mode } = process.env;

if (!issue) {
  // A manual PR review: no issue, owner or needs-human. after-manual-review.mjs may already have said what failed.
  if (!process.env.REVIEW_REPORTED) {
    comment(pr, `The agent review run failed, so the \`agent-review\` check failed. Comment \`/review\` to try again.\n\nRun: ${runUrl()}`);
  }
  if (sha) setCommitStatus(sha, 'failure', 'Agent review did not finish');
  process.exit(0);
}

const target = pr || issue;
const labels = labelNames(api(`issues/${target}`));
if (!labels.includes('needs-human')) {
  stopForPerson(
    target,
    `The ${stage} run failed and needs your attention. ${failureHint(stage, mode)} See \`docs/harness/troubleshooting.md\`.\n\nRun: ${runUrl()}`,
    { owner: resolveIssueOwner(issue, { pr: pr || undefined }), label: 'needs-human' },
  );
}
// Only the plan workflow sets STAGE_NAME to plan; MODE there is new, answer or revise.
const back = stage === 'plan' ? planFailureStage(mode, pr) : null;
if (back) setStage(pr, back, labels);
if (sha) setCommitStatus(sha, 'failure', 'Agent review did not finish');
