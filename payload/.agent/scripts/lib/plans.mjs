// Plans of other issues on an issue branch. Plans reach the target branch only through a merged PR, so with
// `plans: remove_merged` prepare-branch removes every other issue's plan from the branch, and the PR says so.
import { git } from './github.mjs';

export const PLANS_DIR = '.agent/plans';
const PLAN_PATH = /^\.agent\/plans\/issue-(\d+)(?:\/|$)/;

/** The issues, other than `issue`, whose plan folders these paths are in, in ascending order. */
export function otherPlanIssues(paths, issue) {
  const numbers = paths.map((path) => PLAN_PATH.exec(path)?.[1]).filter(Boolean).map(Number);
  return [...new Set(numbers)].filter((number) => number !== Number(issue)).sort((a, b) => a - b);
}

const issueList = (issues) => {
  const refs = issues.map((number) => `#${number}`);
  return refs.length > 1 ? `${refs.slice(0, -1).join(', ')} and ${refs.at(-1)}` : refs[0];
};

/** The issues, other than `issue`, whose plans `commit` deletes compared with the target branch. */
export const removedPlanIssues = (issue, commit = 'HEAD') =>
  otherPlanIssues(
    git(['diff', '--name-only', '--diff-filter=D', `origin/${process.env.CONFIG_TARGET_BRANCH}...${commit}`, '--', PLANS_DIR]).split('\n'),
    issue,
  );

/** The commit message for removing these issues' plans. */
export const removalMessage = (issues) => `chore: remove the ${plansOf(issues)}`;

const plansOf = (issues) => `${issues.length > 1 ? 'plans of merged issues' : 'plan of merged issue'} ${issueList(issues)}`;
const NOTE_MARKER = '<!-- agent-removed-plans -->';
const NOTE_LINE = new RegExp(`^${NOTE_MARKER}.*\\n*`, 'm');

/** The PR description's line about the plans the branch removes. Empty when it removes none. */
export function removedPlansNote(issues) {
  if (issues.length === 0) return '';
  return `${NOTE_MARKER} This branch also deletes the ${plansOf(issues)} from \`${PLANS_DIR}/\` (\`plans: remove_merged\`).`;
}

/** The PR description with its removed-plans line replaced by `note`, or added before "Closes #N". */
export function withRemovedPlansNote(body, note) {
  const text = body ?? '';
  if (NOTE_LINE.test(text)) return text.replace(NOTE_LINE, note ? `${note}\n\n` : '');
  if (!note) return text;
  const closes = /^Closes #\d+/m.exec(text);
  if (!closes) return `${text.replace(/\n*$/, '')}\n\n${note}\n`;
  return `${text.slice(0, closes.index)}${note}\n\n${text.slice(closes.index)}`;
}
