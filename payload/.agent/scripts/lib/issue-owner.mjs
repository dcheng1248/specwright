// Who owns an issue and its agent PR: the person every stop mentions and every review request goes to.
// Pure logic, no network or file access here. Resolve the owner afresh at each step, so reassigning hands it over.
import { moduleOf } from './config.mjs';

/** The labels that stop the pipeline for a person. Add them only through the stop helper, which mentions the owner. */
export const STOP_LABELS = ['needs-human', 'needs-clarification'];

const PLANS_FOLDER = '.agent/plans/';
const IGNORED_MARKER = '<!-- agent-ignored-assignee:';

/** Logins without case-insensitive repeats, first spelling kept. */
function unique(logins) {
  const seen = new Set();
  return logins.filter((login) => {
    const key = login.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The issue's owner. `assignees` are the issue's assignee logins, `config` the normalized config, and `files` the
 * paths the agent PR changes, or null before there is one.
 * Owner: the assignees who are allowed people (`config.reviewers`: owners, module owners and reviewers); without one,
 * the owners of the modules the PR touches; without those, the default `owners`. Plans don't count as touching a module.
 * Returns { owners, source: 'assignee' | 'modules' | 'default', ignored }, where `ignored` are assignees who aren't
 * allowed people and so never own the issue.
 */
export function resolveOwner({ assignees = [], config, files = null }) {
  const allowed = new Set(config.reviewers.map((login) => login.toLowerCase()));
  const isAllowed = (login) => allowed.has(login.toLowerCase());
  const ignored = unique(assignees.filter((login) => !isAllowed(login)));
  const assigned = unique(assignees.filter(isAllowed));
  if (assigned.length > 0) return { owners: assigned, source: 'assignee', ignored };

  const touched = (files ?? []).filter((file) => !file.startsWith(PLANS_FOLDER));
  const modules = [...new Set(touched.map((file) => moduleOf(file, config.modules)).filter(Boolean))];
  const moduleOwners = unique(modules.flatMap((module) => module.owners));
  if (moduleOwners.length > 0) return { owners: moduleOwners, source: 'modules', ignored };
  return { owners: unique(config.owners), source: 'default', ignored };
}

/**
 * Who dispatch assigns when it starts an issue: whoever added `ready-for-agent` and the issue's author, when they are
 * allowed people (`reviewers`: lower-case logins of owners, module owners and reviewers). Nobody when an allowed person
 * is already assigned, so a retry keeps the owner and a hand-over by reassigning sticks.
 */
export function queueAssignees({ assignees = [], author, labeledBy, reviewers }) {
  const isAllowed = (login) => Boolean(login) && reviewers.includes(login.toLowerCase());
  if (assignees.some(isAllowed)) return [];
  return unique([labeledBy, author].filter(isAllowed));
}

export const mentions = (owners) => owners.map((login) => `@${login}`).join(' ');

/**
 * A stop comment: the owner's mentions first, so GitHub notifies them, then the message. A leading `<!-- marker -->`
 * line stays first, since other scripts find their comments by it.
 */
export function stopComment(owners, body) {
  if (owners.length === 0) return body;
  const marker = /^<!--[^\n]*?-->\n/.exec(body)?.[0] ?? '';
  return `${marker}${mentions(owners)} ${body.slice(marker.length)}`;
}

/** Ignored assignees not yet named in an earlier note, given the issue's comment bodies. Each is noted only once. */
export const unnotedIgnored = (ignored, commentBodies) =>
  ignored.filter((login) => !commentBodies.some((body) => body.includes(`${IGNORED_MARKER} ${login.toLowerCase()} -->`)));

/** The one-time note on the issue saying which assignees are ignored and who owns it instead. */
export function ignoredAssigneeComment(ignored, owners) {
  const markers = ignored.map((login) => `${IGNORED_MARKER} ${login.toLowerCase()} -->`).join('\n');
  const who = ignored.map((login) => `\`${login}\``).join(', ');
  const verb = ignored.length === 1 ? 'is' : 'are';
  return (
    `${markers}\n${who} ${verb} assigned but not in \`owners\` or \`reviewers\` in \`.agent/config.yml\`, so the pipeline ` +
    `ignores the assignment: only those people may approve. It notifies ${owners.map((login) => `\`${login}\``).join(', ')} instead. ` +
    'To change the owner, assign someone listed there.'
  );
}

/**
 * How to change a PR's assignees to follow the owner. `current` are the PR's assignees, `owners` the owner now, and
 * `previous` the owner the pipeline assigned last time. Only the pipeline's own earlier assignment is removed, so
 * people someone assigned by hand stay. Returns { add, remove }.
 */
export function assigneeChanges({ current = [], owners, previous = [] }) {
  const has = (list, login) => list.some((item) => item.toLowerCase() === login.toLowerCase());
  return {
    add: owners.filter((login) => !has(current, login)),
    remove: previous.filter((login) => has(current, login) && !has(owners, login)),
  };
}
