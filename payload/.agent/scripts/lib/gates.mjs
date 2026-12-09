// Which human gates the pipeline may skip, by risk (`gates` in .agent/config.yml). No network or file access here.

/** A gate's threshold: it is skipped for PRs rated at or below it. `none` keeps it always. */
export const GATE_LEVELS = ['none', 'low', 'medium', 'high'];
export const GATES = ['plan'];
/** On an issue or its PR, keeps every gate whatever the config says. */
export const NEEDS_APPROVAL = 'needs-approval';
/** Marks a PR whose plan gate was skipped. */
export const SKIPPED_PLAN = 'skipped:plan';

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
