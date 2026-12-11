// Which human gates the pipeline may skip, by risk (`gates` in .agent/config.yml). No network or file access here.

/** A gate's threshold: it is skipped for PRs rated at or below it. `none` keeps it always. */
export const GATE_LEVELS = ['none', 'low', 'medium', 'high'];
export const GATES = ['plan', 'code'];
/** On an issue or its PR, keeps every gate whatever the config says. */
export const NEEDS_APPROVAL = 'needs-approval';
/** Marks a PR whose plan gate was skipped. */
export const SKIPPED_PLAN = 'skipped:plan';
/** On an issue, added by an owner or reviewer: lets `gates.code` merge its PR without your final review. */
export const SKIP_CODE_REVIEW = 'skip-code-review';
/** Marks a PR whose final review was skipped. */
export const SKIPPED_CODE = 'skipped:code';
/** On a PR whose code you sent back with a review. */
const CODE_REVISED = 'code-revised';

const within = (risk, threshold) => threshold !== 'none' && GATE_LEVELS.indexOf(risk) <= GATE_LEVELS.indexOf(threshold);

/**
 * Whether a published plan goes straight to implementation. `risk` is the plan's rating, `mode` the plan run's mode
 * (new, answer or revise), and `labels` the issue's and PR's labels together. Returns { skip, reason }.
 */
export function planGate({ threshold, risk, mode, labels }) {
  if (labels.includes(NEEDS_APPROVAL)) return { skip: false, reason: `The issue or PR has \`${NEEDS_APPROVAL}\`.` };
  // A revision answers your review, so you see what came of it.
  if (mode === 'revise') return { skip: false, reason: 'You asked for this revision, so it comes back to you.' };
  if (!within(risk, threshold)) {
    return { skip: false, reason: `The plan is rated ${risk}, above \`gates.plan\` (${threshold}).` };
  }
  return {
    skip: true,
    reason:
      `Plan gate skipped: the plan is rated ${risk}, and \`gates.plan\` in \`.agent/config.yml\` skips plan review up to ${threshold}. ` +
      `Implementation starts now; you still give final approval. To keep the plan gate for an issue, add \`${NEEDS_APPROVAL}\` to it before planning.`,
  };
}

/**
 * Who last added `label`, from an issue's events (GitHub issue event objects, oldest first). Null if nobody did,
 * or if it was removed since.
 */
export function labelAddedBy(events, label) {
  const last = events.filter((event) => ['labeled', 'unlabeled'].includes(event.event) && event.label?.name === label).at(-1);
  return last?.event === 'labeled' ? (last.actor?.login ?? null) : null;
}

/**
 * Whether a PR that passed agent review merges without your final review. `risk` is its rating after coding,
 * `issueLabels` and `prLabels` the labels now, `labeler` who added `skip-code-review` to the issue (see labelAddedBy),
 * and `reviewers` the logins the pipeline obeys. Returns { skip, reason }.
 */
export function codeGate({ threshold, risk, issueLabels, prLabels, labeler, reviewers }) {
  if (!issueLabels.includes(SKIP_CODE_REVIEW)) return { skip: false, reason: `The issue doesn't have \`${SKIP_CODE_REVIEW}\`.` };
  if (!labeler || !reviewers.some((login) => login.toLowerCase() === labeler.toLowerCase())) {
    return { skip: false, reason: `\`${SKIP_CODE_REVIEW}\` was not added by an owner or reviewer.` };
  }
  const labels = [...issueLabels, ...prLabels];
  if (labels.includes(NEEDS_APPROVAL)) return { skip: false, reason: `The issue or PR has \`${NEEDS_APPROVAL}\`.` };
  if (labels.includes('needs-human')) return { skip: false, reason: 'The issue or PR has `needs-human`.' };
  // A revision answers your review, so you see what came of it.
  if (prLabels.includes(CODE_REVISED)) return { skip: false, reason: 'You asked for changes to this code, so it comes back to you.' };
  if (!within(risk, threshold)) {
    return { skip: false, reason: `The PR is rated ${risk}, above \`gates.code\` (${threshold}).` };
  }
  return {
    skip: true,
    reason:
      `Code review skipped: ${labeler} added \`${SKIP_CODE_REVIEW}\` to the issue, the PR is rated ${risk} after coding and passed agent review, ` +
      `and \`gates.code\` in \`.agent/config.yml\` skips code review up to ${threshold}.`,
  };
}
