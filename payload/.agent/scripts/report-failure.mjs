import { runUrl, setCommitStatus } from './lib/actions.mjs';
import { failureHint, planFailureStage } from './lib/decide.mjs';
import { addLabels, comment, labelNames, api, setStage } from './lib/github.mjs';

const { ISSUE: issue, PR: pr, STAGE_NAME: stage, REVIEWED_SHA: sha, MODE: mode } = process.env;
const target = pr || issue;
const labels = labelNames(api(`issues/${target}`));
if (!labels.includes('needs-human')) {
  addLabels(target, ['needs-human']);
  comment(
    target,
    `The ${stage} run failed and needs your attention. ${failureHint(stage, mode)} See \`docs/harness/troubleshooting.md\`.\n\nRun: ${runUrl()}`,
  );
}
// Only the plan workflow sets STAGE_NAME to plan; MODE there is new, answer or revise.
const back = stage === 'plan' ? planFailureStage(mode, pr) : null;
if (back) setStage(pr, back, labels);
if (sha) setCommitStatus(sha, 'failure', 'Agent review did not finish');
