import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { applyActions, askForReview, resolveIssueOwner, runUrl, stopForPerson } from './lib/actions.mjs';
import { addLabels, api, comment, getState, git, labelNames, pushBranch, removeLabel, setStage, updateState } from './lib/github.mjs';
import { auditFeedback } from './lib/audit.mjs';
import { issueBranch } from './lib/branches.mjs';
import { failureHint, planFailureStage } from './lib/decide.mjs';
import { planGate, SKIPPED_PLAN } from './lib/gates.mjs';
import { summarizeExecution } from './lib/metrics.mjs';
import { loadConfig } from './lib/config.mjs';
import { removedPlanIssues, removedPlansNote, withRemovedPlansNote } from './lib/plans.mjs';
import { classifyRisk, maxRisk, riskOptions } from './lib/rules.mjs';

const { ISSUE: issue, PR: existingPr, MODE: mode, PLAN_OUTPUT: planJson, AUDIT_OUTPUT: auditJson, EXECUTION_FILE } = process.env;
const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
const output = (name, value) => appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
const plan = parse(planJson);
const branch = issueBranch(issue);
const planDir = `.agent/plans/issue-${issue}`;

function needsHuman(message) {
  const target = existingPr || issue;
  const owner = resolveIssueOwner(issue, { pr: existingPr || undefined });
  stopForPerson(target, `${message}\n\n${failureHint('plan', mode)}\n\nRun: ${runUrl()}`, { owner, label: 'needs-human' });
  const back = planFailureStage(mode, existingPr);
  if (back) setStage(existingPr, back, labelNames(api(`issues/${existingPr}`)));
}

function askQuestions() {
  // Before the first plan there is no PR, so only an assignee or the default owners can own the issue.
  const owner = resolveIssueOwner(issue, { pr: existingPr || undefined });
  const questions = plan.questions.map((question, index) => `${index + 1}. ${question}`).join('\n');
  stopForPerson(
    issue,
    `<!-- agent-questions -->\nThe planner needs answers before it can continue.\n\n${questions}\n\nReply with a comment starting \`/answer\`.`,
    { owner, label: 'needs-clarification' },
  );
}

function publish() {
  for (const file of ['brief.md', 'tasks.md']) {
    if (!existsSync(`${planDir}/${file}`)) throw new Error(`Planner did not write ${planDir}/${file}`);
  }
  git(['add', '-A']);
  if (git(['status', '--porcelain'])) git(['commit', '-m', `docs(plan): plan issue #${issue}`]);
  pushBranch(branch);

  const brief = readFileSync(`${planDir}/brief.md`, 'utf8');
  const body = withRemovedPlansNote(`${brief}\n\nCloses #${issue}\n`, removedPlansNote(removedPlanIssues(issue)));
  const pr = existingPr
    ? api(`pulls/${existingPr}`, { method: 'PATCH', body: { body } })
    : api('pulls', { method: 'POST', body: { title: plan.pr_title, head: branch, base: process.env.CONFIG_TARGET_BRANCH, body, draft: true } });

  const files = git(['diff', '--name-only', `origin/${process.env.CONFIG_TARGET_BRANCH}...HEAD`]).split('\n').filter(Boolean);
  const config = loadConfig();
  const floor = classifyRisk(files, riskOptions(config));
  const risk = maxRisk(plan.risk, floor.level);
  const labels = labelNames(pr);
  for (const label of labels.filter((name) => name.startsWith('risk:') && name !== `risk:${risk}`)) removeLabel(pr.number, label);
  addLabels(pr.number, [`risk:${risk}`]);
  const gate = planGate({ threshold: config.gates.plan, risk, mode, labels: [...labels, ...labelNames(api(`issues/${issue}`))] });
  console.log(`Plan gate: ${gate.reason}`);
  updateState(pr.number, { ...getState(pr.number), riskPlan: risk, ...(gate.skip ? { skippedPlanGate: true } : {}) });
  // After the state update above, which would otherwise overwrite the PR assignment this records.
  const owner = resolveIssueOwner(issue, { pr: pr.number, files });

  for (const reply of plan.thread_replies ?? []) {
    api(`pulls/${pr.number}/comments/${reply.comment_id}/replies`, { method: 'POST', body: { body: reply.body } });
  }
  if (gate.skip) {
    addLabels(pr.number, [SKIPPED_PLAN]);
    comment(pr.number, gate.reason);
    applyActions(
      [{ type: 'setStage', stage: 'stage:implementing' }, { type: 'runImplement', mode: 'plan' }],
      { issue: Number(issue), pr: pr.number, labels },
    );
  } else {
    setStage(pr.number, 'stage:plan-review', labels);
    stopForPerson(
      pr.number,
      `The plan is ready for your review.${config.gates.plan === 'none' ? '' : ` ${gate.reason}`} Approve this PR to start implementation, or request changes to revise the plan.`,
      { owner },
    );
    askForReview(pr.number, owner);
  }
  output('pr', pr.number);
}

switch (process.argv[2]) {
  case 'status': {
    const missing = ['brief.md', 'tasks.md'].filter((file) => !existsSync(`${planDir}/${file}`));
    if (plan?.status === 'ready' && missing.length > 0) {
      const messages = EXECUTION_FILE && existsSync(EXECUTION_FILE) ? JSON.parse(readFileSync(EXECUTION_FILE, 'utf8')) : [];
      const denied = summarizeExecution(messages).denied_tools;
      needsHuman(
        `The planner reported a finished plan but did not write ${missing.join(' or ')}, so nothing was audited or published.` +
          (denied ? ` These tools were denied to it: ${denied}.` : ''),
      );
      output('status', 'failed-reported');
      break;
    }
    output('status', ['ready', 'questions'].includes(plan?.status) ? plan.status : 'failed');
    break;
  }
  case 'questions':
    askQuestions();
    break;
  case 'check-audit': {
    // First failure: hand the problems to the planner for one retry. The publish step handles a second failure.
    const feedback = auditFeedback(parse(auditJson));
    if (feedback) appendFileSync('.agent-run/context.md', `\n${feedback}\n`);
    output('audit', feedback ? 'retry' : 'pass');
    break;
  }
  case 'publish': {
    const audit = parse(auditJson);
    if (audit?.pass !== true) {
      const problems = (audit?.problems ?? ['The audit returned no result.']).map((item) => `- ${item}`).join('\n');
      needsHuman(`The plan failed its audit twice, including one automatic retry, so it was not published. The rejected plan is in the run's \`plan-issue-${issue}\` artifact. Problems from the last audit:\n\n${problems}`);
      process.exit(1);
    }
    publish();
    break;
  }
  default:
    throw new Error('Expected status, questions, check-audit or publish');
}
