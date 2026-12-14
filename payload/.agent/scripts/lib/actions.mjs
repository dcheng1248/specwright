import { addLabels, api, apiList, bumpState, comment, getState, gh, ownersFromEnv, prFiles, removeLabel, requestReview, runWorkflow, setStage, updateState } from './github.mjs';
import { loadConfig } from './config.mjs';
import { STOP_LABELS, assigneeChanges, ignoredAssigneeComment, resolveOwner, stopComment, unnotedIgnored } from './issue-owner.mjs';

const warn = (what, error) => console.log(`::warning::${what}: ${error.message}`);

/**
 * The issue's owner now, as logins (see resolveOwner in issue-owner.mjs). Also notes ignored assignees once on the
 * issue, and makes the PR's assignees follow the owner. `files` are the PR's changed paths; when left out they are read
 * from `pr`, if given. Never throws: on an error it falls back to the default owners.
 */
export function resolveIssueOwner(issue, { pr, files } = {}) {
  let owner;
  try {
    const assignees = (api(`issues/${issue}`).assignees ?? []).map((user) => user.login);
    owner = resolveOwner({ assignees, config: loadConfig(), files: files ?? (pr ? prFiles(pr) : null) });
  } catch (error) {
    warn('Could not resolve the issue owner, so the default owners are used', error);
    return ownersFromEnv();
  }
  console.log(`Owner of #${issue}: ${owner.owners.join(', ')} (${owner.source})`);
  if (owner.ignored.length > 0) noteIgnoredAssignees(issue, owner);
  if (pr) assignPr(pr, owner.owners);
  return owner.owners;
}

function noteIgnoredAssignees(issue, { ignored, owners }) {
  try {
    const unnoted = unnotedIgnored(ignored, apiList(`issues/${issue}/comments`).map((item) => item.body ?? ''));
    if (unnoted.length > 0) comment(issue, ignoredAssigneeComment(unnoted, owners));
  } catch (error) {
    warn('Could not note the ignored assignees', error);
  }
}

/** Gives the PR the owner as assignees, replacing only the owner the pipeline assigned before. */
function assignPr(pr, owners) {
  try {
    const current = (api(`issues/${pr}`).assignees ?? []).map((user) => user.login);
    const { add, remove } = assigneeChanges({ current, owners, previous: getState(pr).assigned ?? [] });
    if (remove.length > 0) api(`issues/${pr}/assignees`, { method: 'DELETE', body: { assignees: remove } });
    if (add.length > 0) api(`issues/${pr}/assignees`, { method: 'POST', body: { assignees: add } });
    if (add.length > 0 || remove.length > 0) updateState(pr, { assigned: owners });
  } catch (error) {
    warn(`Could not assign PR #${pr} to ${owners.join(', ')}`, error);
  }
}

/**
 * Every stop that needs a person goes through here: posts `body` on issue or PR `number` with the owner's mentions
 * first, so GitHub notifies them, and adds `label` (needs-human or needs-clarification) when given.
 * `owner` is the logins from resolveIssueOwner.
 */
export function stopForPerson(number, body, { owner, label } = {}) {
  if (label !== undefined && !STOP_LABELS.includes(label)) {
    throw new Error(`stopForPerson only adds ${STOP_LABELS.join(' or ')}, not ${label}`);
  }
  if (label) addLabels(number, [label]);
  comment(number, stopComment(owner ?? [], body));
}

/** Requests the owner's review. `owner` is the logins from resolveIssueOwner. */
export function askForReview(pr, owner) {
  try {
    requestReview(pr, owner);
  } catch {
    console.log('Could not request review. It may already be requested.');
  }
}

/**
 * Applies decisions from decide.mjs. `target` is { issue, pr }, and `labels` are the PR's or issue's current labels.
 * `owner`, if the caller already resolved it this run, saves resolving it again.
 */
export function applyActions(actions, { issue, pr, labels, owner: known = null }) {
  let current = [...labels];
  // Resolved on first use, so actions that need no person cost no calls.
  let resolved = known;
  const owner = () => (resolved ??= resolveIssueOwner(issue, { pr }));
  const clearRounds = () => {
    for (const label of current.filter((name) => name.startsWith('review-round:'))) removeLabel(pr, label);
    current = current.filter((name) => !name.startsWith('review-round:'));
  };

  for (const action of actions) {
    console.log(`Action: ${JSON.stringify(action)}`);
    switch (action.type) {
      case 'addLabel':
        if (STOP_LABELS.includes(action.label)) throw new Error(`Add ${action.label} with a stop action, which mentions the owner`);
        addLabels(pr, [action.label]);
        current.push(action.label);
        break;
      case 'removeLabel':
        removeLabel(pr, action.label);
        current = current.filter((name) => name !== action.label);
        break;
      case 'removeIssueLabel':
        removeLabel(issue, action.label);
        break;
      case 'setStage':
        setStage(pr, action.stage, current);
        current = [...current.filter((name) => !name.startsWith('stage:')), action.stage];
        break;
      case 'clearRounds':
        clearRounds();
        break;
      case 'setRound':
        clearRounds();
        addLabels(pr, [`review-round:${action.round}`]);
        current.push(`review-round:${action.round}`);
        break;
      case 'bump':
        bumpState(pr, action.field);
        break;
      case 'comment':
        comment(pr ?? issue, action.body);
        break;
      case 'stop':
        stopForPerson(pr ?? issue, action.body, { owner: owner(), label: action.label });
        if (action.label) current.push(action.label);
        break;
      case 'requestReview':
        askForReview(pr, owner());
        break;
      case 'runPlan':
        runWorkflow('agent-plan.yml', { issue: String(issue), mode: action.mode, pr: pr ? String(pr) : '' });
        break;
      case 'runImplement':
        runWorkflow('agent-implement.yml', { issue: String(issue), pr: String(pr), mode: action.mode });
        break;
      case 'runReview':
        runWorkflow('agent-review.yml', { issue: String(issue), pr: String(pr) });
        break;
      case 'runManualReview':
        // Shows the review on the PR at once. The required check stays pending until the review sets it.
        setCommitStatus(action.sha, 'pending', 'Agent review running');
        runWorkflow('agent-pr-review.yml', { pr: String(pr), sha: action.sha });
        break;
      case 'enableAutoMerge':
        if (process.env.CONFIG_MERGE_MODE === 'manual') {
          comment(pr, 'Approved. Merging is manual in `.agent/config.yml`, so merge this PR when you are ready.');
        } else {
          const method = process.env.CONFIG_MERGE_METHOD || 'squash';
          gh(['pr', 'merge', String(pr), '--repo', process.env.GITHUB_REPOSITORY, '--auto', `--${method}`, '--match-head-commit', action.sha]);
        }
        break;
      default:
        throw new Error(`Unknown action: ${action.type}`);
    }
  }
}

export const runUrl = () =>
  `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`;

export const setCommitStatus = (sha, state, description) =>
  api(`statuses/${sha}`, { method: 'POST', body: { state, context: 'agent-review', description, target_url: runUrl() } });
