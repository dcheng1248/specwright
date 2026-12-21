import { execFileSync } from 'node:child_process';
import { ISSUE_BRANCH_FOLDER, ISSUE_BRANCH_PREFIX } from './branches.mjs';
import { STAGES } from './decide.mjs';

export const repo = () => {
  const value = process.env.GITHUB_REPOSITORY;
  if (!value) throw new Error('GITHUB_REPOSITORY is not set');
  return value;
};

export const gh = (args, input) =>
  execFileSync('gh', args, { encoding: 'utf8', input, maxBuffer: 50 * 1024 * 1024, stdio: ['pipe', 'pipe', 'inherit'] });

export const git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 }).trim();

export function api(path, { method = 'GET', body } = {}) {
  const args = ['api', '-X', method, path.startsWith('/') ? path : `repos/${repo()}/${path}`];
  if (body !== undefined) args.push('--input', '-');
  const output = gh(args, body === undefined ? undefined : JSON.stringify(body));
  return output.trim() ? JSON.parse(output) : null;
}

export function apiList(path) {
  const separator = path.includes('?') ? '&' : '?';
  const output = gh(['api', '--paginate', '--slurp', `repos/${repo()}/${path}${separator}per_page=100`]);
  return JSON.parse(output).flat();
}

export const labelNames = (item) => item.labels.map((label) => (typeof label === 'string' ? label : label.name));

export const addLabels = (number, labels) => api(`issues/${number}/labels`, { method: 'POST', body: { labels } });

export function removeLabel(number, label) {
  try {
    api(`issues/${number}/labels/${encodeURIComponent(label)}`, { method: 'DELETE' });
  } catch {
    // The label was not present.
  }
}

export function setStage(number, stage, currentLabels) {
  for (const label of currentLabels.filter((name) => STAGES.includes(name) && name !== stage)) removeLabel(number, label);
  addLabels(number, [stage]);
}

export const comment = (number, body) => api(`issues/${number}/comments`, { method: 'POST', body: { body } });

export const closeIssueCompleted = (number) =>
  api(`issues/${number}`, { method: 'PATCH', body: { state: 'closed', state_reason: 'completed' } });

/** The repo's default branch, where the workflows and the harness live. */
export const defaultBranch = () => process.env.DEFAULT_BRANCH || api(`/repos/${repo()}`).default_branch;

export const runWorkflow = (file, inputs) =>
  api(`actions/workflows/${file}/dispatches`, { method: 'POST', body: { ref: defaultBranch(), inputs } });

export const prFiles = (number) => apiList(`pulls/${number}/files`).map((file) => file.filename);

export const requestReview = (number, reviewers) =>
  api(`pulls/${number}/requested_reviewers`, { method: 'POST', body: { reviewers } });

export function prForBranch(branch) {
  const [owner] = repo().split('/');
  return apiList(`pulls?state=open&head=${owner}:${encodeURIComponent(branch)}`)[0] ?? null;
}

const STATE_MARKER = '<!-- agent-state:';

function stateComment(number) {
  return apiList(`issues/${number}/comments`).find((item) => item.user.type === 'Bot' && item.body.startsWith(STATE_MARKER)) ?? null;
}

export function getState(number) {
  const found = stateComment(number);
  if (!found) return {};
  return JSON.parse(found.body.slice(STATE_MARKER.length, found.body.indexOf('-->')).trim());
}

export function updateState(number, change) {
  const found = stateComment(number);
  const current = found ? JSON.parse(found.body.slice(STATE_MARKER.length, found.body.indexOf('-->')).trim()) : {};
  const next = { ...current, ...change };
  const body = `${STATE_MARKER} ${JSON.stringify(next)} -->\nPipeline bookkeeping. Please leave this comment in place.`;
  if (found) api(`issues/comments/${found.id}`, { method: 'PATCH', body: { body } });
  else comment(number, body);
  return next;
}

export function bumpState(number, field) {
  const state = getState(number);
  return updateState(number, { [field]: (state[field] ?? 0) + 1 });
}

/** Hides the token in text from git: the value itself and any credentials in a URL. */
export function maskToken(text, token) {
  let masked = String(text ?? '').replace(/x-access-token:[^@\s'"]*@/g, 'x-access-token:***@');
  if (token) masked = masked.replaceAll(token, '***');
  return masked;
}

/** Known causes of a failed push, by what git prints. The first match wins. */
const PUSH_HINTS = [
  [
    /cannot lock ref|exists; cannot create/i,
    `A branch name blocks the issue branch, usually a branch named ${ISSUE_BRANCH_FOLDER}. Rename or delete it; see "Could not push ${ISSUE_BRANCH_PREFIX}<N>" in docs/harness/troubleshooting.md.`,
  ],
  [
    /without [`']?workflows?[`']? permission/i,
    'The push changes .github/workflows/, which needs the GitHub App\'s Workflows (read and write) permission.',
  ],
  [
    /push protection|GH009|secret scanning|cannot contain secrets/i,
    'Push protection found a secret in the commits. Remove it from the branch\'s history, or bypass the block in GitHub if it is not a secret.',
  ],
  [
    /protected branch|GH006|GH013|repository rule violations/i,
    'A branch protection rule or ruleset blocks this push. Exclude the issue branches from it.',
  ],
  [
    /GH001|large files detected|exceeds GitHub's file size limit/i,
    'A commit adds a file over GitHub\'s 100 MB limit. Remove it from the branch\'s history, or track it with Git LFS.',
  ],
];

/** The error for a failed push of `branch`: git's output with the token masked, and a hint for a known cause. */
export function pushError(branch, output, token) {
  const text = maskToken(output, token).trim();
  const hint = PUSH_HINTS.find(([pattern]) => pattern.test(text))?.[1];
  return new Error([`Could not push ${branch}.`, hint && `Hint: ${hint}`, text && `git said:\n${text}`].filter(Boolean).join('\n'));
}

export function pushBranch(branch, commit = 'HEAD') {
  const token = process.env.GH_TOKEN;
  const remote = `https://x-access-token:${token}@github.com/${repo()}.git`;
  try {
    execFileSync('git', ['push', remote, `${commit}:refs/heads/${branch}`], { stdio: 'pipe' });
  } catch (error) {
    throw pushError(branch, `${error.stderr ?? ''}${error.stdout ?? ''}` || error.message, token);
  }
}

/** The default owners from the config: an issue's owner when no assignee or module owner applies (see issue-owner.mjs). */
/** A login's permission on this repo: admin, write, read or none. Null when the lookup fails. */
export function permissionOf(login) {
  try {
    return api(`collaborators/${encodeURIComponent(login)}/permission`).permission;
  } catch {
    return null;
  }
}

export const ownersFromEnv = () =>
  (process.env.CONFIG_OWNERS ?? '').split(',').map((name) => name.trim()).filter(Boolean);
