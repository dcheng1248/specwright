// The names of the pipeline's issue branches, and the branch names that would collide with them.
// No network or file access here. agent-router.yml matches the same prefix in its `if:`.

/** Every issue branch is this prefix followed by the issue number. */
export const ISSUE_BRANCH_PREFIX = 'agent/issue-';
/** The folder issue branches live in under refs/heads/. A branch with exactly this name blocks all of them. */
export const ISSUE_BRANCH_FOLDER = ISSUE_BRANCH_PREFIX.slice(0, ISSUE_BRANCH_PREFIX.indexOf('/'));
/** A suggested target branch name that does not collide. */
export const SUGGESTED_TARGET = `${ISSUE_BRANCH_FOLDER}-main`;

export const issueBranch = (issue) => `${ISSUE_BRANCH_PREFIX}${issue}`;

/** The issue number of an issue branch name, or null. */
export function issueFromBranch(ref = '') {
  if (!ref.startsWith(ISSUE_BRANCH_PREFIX)) return null;
  const number = ref.slice(ISSUE_BRANCH_PREFIX.length);
  return /^\d+$/.test(number) ? Number(number) : null;
}

/** Whether a branch with this name would block issue branches, or be taken for one. */
export const collidesWithIssueBranches = (name) =>
  name === ISSUE_BRANCH_FOLDER || name.startsWith(`${ISSUE_BRANCH_FOLDER}/`);

/** Why a target branch with this name can't work. */
export const targetBranchProblem = (name) =>
  `target_branch must not be ${ISSUE_BRANCH_FOLDER} or start with ${ISSUE_BRANCH_FOLDER}/: issue branches are named ` +
  `${ISSUE_BRANCH_PREFIX}<N>, and git cannot hold a branch ${ISSUE_BRANCH_FOLDER} next to branches inside ${ISSUE_BRANCH_FOLDER}/. ` +
  `Use another name, such as ${SUGGESTED_TARGET} (got ${name})`;

/** What to do when the repo has a branch named exactly ISSUE_BRANCH_FOLDER. */
export const folderBranchProblem = () =>
  `The repo has a branch named ${ISSUE_BRANCH_FOLDER}. Issue branches are named ${ISSUE_BRANCH_PREFIX}<N>, and GitHub ` +
  `cannot create them while refs/heads/${ISSUE_BRANCH_FOLDER} exists, so every push of an issue branch would fail. ` +
  `If ${ISSUE_BRANCH_FOLDER} is your target branch, rename it (for example to ${SUGGESTED_TARGET}) and set target_branch ` +
  `in .agent/config.yml to the new name. Then delete the ${ISSUE_BRANCH_FOLDER} branch and re-run setup-repo.mjs.`;
