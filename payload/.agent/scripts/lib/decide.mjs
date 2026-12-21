// Pure decision logic for the dispatcher and router. No network or file access here.
import { retryMode } from './progress.mjs';

export const STAGES = [
  'stage:planning',
  'stage:plan-review',
  'stage:implementing',
  'stage:agent-review',
  'stage:human-review',
];
export const MAX_REVIEW_ROUNDS = 3;
export const GUARD_JOBS = ['agent-guard-harness', 'agent-guard-core-paths'];

/** Issue priorities, highest first. Set with a `priority:<name>` label; dispatch starts higher ones first. */
export const PRIORITIES = ['high', 'medium', 'low'];
const DEFAULT_PRIORITY = 'medium';

/** An issue's priority: the highest of its `priority:*` labels, or medium without one. */
export const priorityOf = (labels) =>
  PRIORITIES.find((priority) => labels.includes(`priority:${priority}`)) ?? DEFAULT_PRIORITY;

export const parseReviewers =(value = '') =>
  value.split(',').map((name) => name.trim().toLowerCase()).filter(Boolean);

const isReviewer = (actor, reviewers) => reviewers.includes(String(actor).toLowerCase());

export { issueFromBranch } from './branches.mjs';

export const stageOf = (labels) => labels.find((label) => STAGES.includes(label)) ?? null;

export const roundOf = (labels) =>
  labels.reduce((max, label) => {
    const match = /^review-round:(\d+)$/.exec(label);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);

/**
 * Whether a closed agent PR should close its issue. GitHub only acts on "Closes #N" for merges into the default
 * branch, so the harness closes the issue itself once its PR merges into the target branch.
 */
export const shouldCloseIssue = ({ merged, baseBranch, targetBranch, issueState }) =>
  merged && baseBranch === targetBranch && issueState === 'open';

const blockerOpen =(blocker) => !(blocker.state === 'closed' && blocker.stateReason === 'completed');

export function decideDispatch({ issues, maxActive, reviewers }) {
  const active = issues.filter((issue) => issue.labels.includes('agent:in-progress'));
  const skipped = [];
  const eligible = [];
  const queued = issues
    .filter((issue) => issue.labels.includes('ready-for-agent') && !issue.labels.includes('agent:in-progress'))
    .sort(
      (a, b) =>
        PRIORITIES.indexOf(priorityOf(a.labels)) - PRIORITIES.indexOf(priorityOf(b.labels)) ||
        Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
        a.number - b.number,
    );

  for (const issue of queued) {
    const blockers = issue.blockers.filter(blockerOpen).map((blocker) => blocker.number);
    if (!isReviewer(issue.author, reviewers)) {
      skipped.push({ number: issue.number, reason: 'author is not an allowed reviewer', actor: issue.author, kind: 'author' });
    } else if (!isReviewer(issue.labeledBy, reviewers)) {
      skipped.push({ number: issue.number, reason: 'label was not added by an allowed reviewer', actor: issue.labeledBy, kind: 'label' });
    } else if (blockers.length > 0) {
      skipped.push({ number: issue.number, reason: `blocked by #${blockers.join(', #')}` });
    } else {
      eligible.push(issue.number);
    }
  }

  const slots = Math.max(0, maxActive - active.length);
  return { start: eligible.slice(0, slots), waiting: eligible.slice(slots), skipped };
}

/** Whether a permission from GitHub's collaborator API is write or more. The API reports maintain as write. */
export const canWrite = (permission) => permission === 'admin' || permission === 'write';

/**
 * The comment that tells a collaborator with write access why dispatch skipped their issue, or null.
 * Outsiders get no reply, so the pipeline gives them no channel.
 */
export function ignoredNotice({ kind, actor, permission, owners }) {
  if (!actor || !canWrite(permission)) return null;
  const ask = `Ask an owner (${owners.map((owner) => `@${owner}`).join(', ')}) to`;
  return kind === 'author'
    ? `@${actor} The pipeline won't plan this issue: it only plans issues opened by owners or reviewers in \`.agent/config.yml\`. ${ask} open it, or to add you to \`reviewers\`.`
    : `@${actor} The pipeline ignored your \`ready-for-agent\` label: only owners and reviewers in \`.agent/config.yml\` can queue issues. ${ask} add the label again, or to add you to \`reviewers\`.`;
}

/** The dispatch run's summary: what started, what waits, each with its priority, and what was skipped and why. */
export function dispatchSummary(decision, issues, { staleLogins = [] } = {}) {
  const priorities = new Map(issues.map((issue) => [issue.number, priorityOf(issue.labels)]));
  const list = (numbers) => numbers.map((number) => `#${number} (${priorities.get(number) ?? DEFAULT_PRIORITY})`).join(', ') || 'none';
  return [
    `Started: ${list(decision.start)}`,
    `Waiting for a free slot: ${list(decision.waiting)}`,
    ...decision.skipped.map((item) => `Skipped #${item.number}: ${item.reason}`),
    ...staleLogins.map((login) => `Warning: ${login} is in owners or reviewers but has no write access to this repo`),
  ].join('\n\n');
}

const hasReplan = (body = '') => /^\s*\/replan\b/m.test(body);

const replan = () => [
  { type: 'clearRounds' },
  { type: 'removeLabel', label: 'needs-human' },
  { type: 'addLabel', label: 'plan-revised' },
  { type: 'bump', field: 'planRevisions' },
  { type: 'setStage', stage: 'stage:planning' },
  { type: 'runPlan', mode: 'revise' },
];

const approvePlan = () => [
  { type: 'removeLabel', label: 'plan-approved' },
  { type: 'removeLabel', label: 'needs-human' },
  { type: 'setStage', stage: 'stage:implementing' },
  { type: 'runImplement', mode: 'plan' },
];

/** One comment saying why an owner's review started nothing and what to do instead, so no review is ignored silently. */
function ignoredReview(stage, needsHuman, state) {
  const what = state === 'approved' ? 'This approval' : 'This review';
  let why;
  if (!stage) {
    why = 'the PR has no `stage:*` label, so the router cannot tell what it is waiting for. Add the right stage label, then review again.';
  } else if (!needsHuman) {
    why = `the agent is still working on this PR (\`${stage}\`). Review again once it asks for your review.`;
  } else if (stage === 'stage:agent-review') {
    why = 'the PR is paused with `needs-human` at `stage:agent-review`, where approval does not merge. Fix the cause and comment `/resume`, or request changes.';
  } else {
    why = `the PR is paused with \`needs-human\` at \`${stage}\`, where approval does not merge. Request changes to retry.`;
  }
  return [{ type: 'comment', body: `${what} did not start anything: ${why} See \`docs/harness/troubleshooting.md\`.` }];
}

function routeReview({ pr, review, actor, reviewers }) {
  if (!pr.isAgent || !isReviewer(actor, reviewers)) return [];
  const stage = stageOf(pr.labels);
  const needsHuman = pr.labels.includes('needs-human');
  const { state, body, commitId } = review;
  // A failed plan revision waits at plan review. A PR an older version left at stage:planning is treated the same.
  const atPlanGate = stage === 'stage:plan-review' || (needsHuman && stage === 'stage:planning');
  // A stopped run also waits at the code gate, so you can send it back with Request changes.
  const atCodeGate =
    stage === 'stage:human-review' ||
    (needsHuman && (stage === 'stage:agent-review' || stage === 'stage:implementing'));
  // A comment-only review, such as a reply in a thread, asks for nothing, so it needs no answer.
  const isRequest = state === 'approved' || state === 'changes_requested' || hasReplan(body);

  if (atPlanGate) {
    if (state === 'approved') return approvePlan();
    if (state === 'changes_requested' || hasReplan(body)) return replan();
    return [];
  }
  if (!atCodeGate) return isRequest ? ignoredReview(stage, needsHuman, state) : [];
  if (hasReplan(body) && state !== 'approved') return replan();
  if (state === 'changes_requested') {
    // A run that stopped before every task passed review continues the plan instead of revising code.
    const mode = retryMode(pr.progress);
    if (mode !== 'human') {
      return [
        { type: 'clearRounds' },
        { type: 'removeLabel', label: 'needs-human' },
        { type: 'setStage', stage: 'stage:implementing' },
        { type: 'runImplement', mode },
      ];
    }
    return [
      { type: 'clearRounds' },
      { type: 'removeLabel', label: 'needs-human' },
      { type: 'addLabel', label: 'code-revised' },
      { type: 'bump', field: 'codeRevisions' },
      { type: 'setStage', stage: 'stage:implementing' },
      { type: 'runImplement', mode: 'human' },
    ];
  }
  if (state === 'approved' && stage === 'stage:human-review' && !needsHuman) {
    if (commitId !== pr.headSha) {
      return [{ type: 'comment', body: 'This approval is for an older commit, so auto-merge was not enabled.' }];
    }
    return [{ type: 'enableAutoMerge', sha: pr.headSha }];
  }
  return isRequest ? ignoredReview(stage, needsHuman, state) : [];
}

/**
 * The reviews a revision acts on: every change request or `/replan` on the same commit as the latest one, oldest first.
 * So a review given again after a failed run, which pushed nothing, keeps the earlier one.
 * `reviews` are GitHub review objects, oldest first.
 */
export function reviewsToAddress(reviews) {
  const requests = reviews.filter((item) => item.state === 'CHANGES_REQUESTED' || hasReplan(item.body ?? ''));
  const latest = requests.at(-1);
  return latest ? requests.filter((item) => item.commit_id === latest.commit_id) : [];
}

/** A failed CI or agent review round: retry, or stop for the owner after the last one. `mode` is `ci` or `review`. */
export function failedRound(labels, mode) {
  const next = roundOf(labels) + 1;
  const actions = [{ type: 'setRound', round: next }, { type: 'bump', field: 'reviewRounds' }];
  if (next >= MAX_REVIEW_ROUNDS) {
    const what = mode === 'ci' ? 'CI' : 'Agent review';
    const body =
      `${what} failed in round ${next} of ${MAX_REVIEW_ROUNDS}, so the agent stopped retrying and this needs your decision. ` +
      failureHint('agent review');
    return [...actions, { type: 'stop', label: 'needs-human', body }, { type: 'requestReview' }];
  }
  return [...actions, { type: 'setStage', stage: 'stage:implementing' }, { type: 'runImplement', mode }];
}

/**
 * The stop comment for a failed guard. For agent-guard-harness, `harness` is { files, branch, base, defaultBranch }:
 * the protected files the PR changes, the agent branch, the PR's base and the default branch. Null when unknown.
 * Request changes can't clear such a stop, since prepare branch refuses a branch whose harness differs.
 */
export function guardStopBody(failedJobs, harness = null) {
  const generic = `A guard check failed: ${failedJobs.join(', ')}. This needs your decision.`;
  if (!failedJobs.includes('agent-guard-harness')) return generic;
  if (!harness?.files?.length) return `${generic} See "agent-guard-harness" in \`docs/harness/troubleshooting.md\`.`;
  const { files, branch, base, defaultBranch } = harness;
  const others = failedJobs.filter((job) => job !== 'agent-guard-harness');
  const names = files.map((file) => `\`${file}\``).join(', ');
  return [
    `**This PR changes ${names}, which agent branches can't change**, so agent-guard-harness stopped it.` +
      (others.length ? ` ${others.join(', ')} failed too.` : ''),
    `Take ${files.length === 1 ? 'it' : 'them'} off \`${branch}\`: restore from \`origin/${defaultBranch}\`, ` +
      `merge \`origin/${base}\` (or the guard fails again), push, comment \`/resume\`. ` +
      `To keep the change, make it on \`${defaultBranch}\` first. Details: \`docs/harness/troubleshooting.md\`.`,
  ].join('\n\n');
}

function routeCi({ pr, sha, conclusion, failedJobs, harness }) {
  if (!pr.isAgent || stageOf(pr.labels) !== 'stage:agent-review') return [];
  if (pr.labels.includes('needs-human') || sha !== pr.headSha) return [];
  if (conclusion === 'success') return [{ type: 'runReview' }];
  if (conclusion === 'cancelled' || conclusion === 'skipped') return [];
  if (failedJobs.some((job) => GUARD_JOBS.includes(job))) {
    return [{ type: 'stop', label: 'needs-human', body: guardStopBody(failedJobs, harness) }, { type: 'requestReview' }];
  }
  return failedRound(pr.labels, 'ci');
}

const hasResume = (body = '') => /^\s*\/resume\b/.test(body);

/**
 * `/resume` on a PR paused with `needs-human` in `stage:agent-review`, after you fixed the cause.
 * `headCi` is the latest CI run on the PR's head commit: { status, conclusion, failedJobs }, or null.
 */
function routeResume({ pr, actor, body, reviewers, headCi }) {
  if (!pr.isAgent || !hasResume(body) || !isReviewer(actor, reviewers)) return [];
  if (!pr.labels.includes('needs-human') || stageOf(pr.labels) !== 'stage:agent-review') {
    return [{
      type: 'comment',
      body: '`/resume` only continues a PR paused with `needs-human` at `stage:agent-review`. Nothing was changed.',
    }];
  }
  if (!headCi || headCi.status !== 'completed') {
    return [
      { type: 'removeLabel', label: 'needs-human' },
      { type: 'comment', body: 'Resumed. The agent review starts when CI passes on the latest commit.' },
    ];
  }
  if (headCi.conclusion === 'success') {
    return [{ type: 'removeLabel', label: 'needs-human' }, { type: 'runReview' }];
  }
  const jobs = headCi.failedJobs.length ? headCi.failedJobs.join(', ') : headCi.conclusion;
  return [{
    type: 'comment',
    body: `CI on the latest commit did not pass (${jobs}), so the PR stays paused. Fix it, then comment \`/resume\` again.`,
  }];
}

const hasReview = (body = '') => /^\s*\/review\b/.test(body);

/**
 * Why a PR can't get a manual agent review, or null if it can. Any base branch qualifies; the head must be in this repo,
 * because the review runs with the pipeline's credentials.
 */
function manualReviewProblem(pr) {
  if (pr.isAgent) {
    return 'this is an agent PR, which the pipeline reviews itself. To rerun its agent review, comment `/resume` while it is paused at `stage:agent-review`.';
  }
  if (pr.isFork) return 'the PR comes from a fork. Only PRs from branches in this repo are reviewed, because the review runs with the pipeline\'s credentials.';
  if (!pr.open) return 'the PR is closed.';
  return null;
}

/** `/review` on a PR you opened yourself. `mode` is `features.review_manual_pr`. */
function routeReviewCommand({ pr, actor, body, reviewers, mode }) {
  if (!hasReview(body) || !isReviewer(actor, reviewers)) return [];
  const reply = (why) => [{ type: 'comment', body: `\`/review\` did not start anything: ${why}` }];
  if (mode === 'off') return reply('`features.review_manual_pr` is `off` in `.agent/config.yml`.');
  const problem = manualReviewProblem(pr);
  return problem ? reply(problem) : [{ type: 'runManualReview', sha: pr.headSha }];
}

/** CI finished on a PR that isn't an agent PR. With `features.review_manual_pr: auto`, a pass starts the review. */
function routeManualCi({ pr, sha, conclusion, reviewers, mode }) {
  if (mode !== 'auto' || conclusion !== 'success' || sha !== pr.headSha) return [];
  if (manualReviewProblem(pr) || pr.draft || !isReviewer(pr.author, reviewers)) return [];
  return [{ type: 'runManualReview', sha }];
}

export function routeEvent(event) {
  const { kind, actor, reviewers } = event;
  if (kind === 'review-command') return routeReviewCommand(event);
  if (kind === 'manual-ci') return routeManualCi(event);
  if (kind === 'answer') {
    const { issue, body } = event;
    const ready =
      /^\/answer\b/.test(body.trimStart()) &&
      isReviewer(actor, reviewers) &&
      issue.labels.includes('needs-clarification') &&
      issue.labels.includes('agent:in-progress');
    return ready
      ? [{ type: 'removeIssueLabel', label: 'needs-clarification' }, { type: 'runPlan', mode: 'answer' }]
      : [];
  }
  if (kind === 'review') return routeReview(event);
  if (kind === 'resume') return routeResume(event);
  if (kind === 'label') {
    const { pr, label } = event;
    const allowed =
      label === 'plan-approved' &&
      pr.isAgent &&
      isReviewer(actor, reviewers) &&
      stageOf(pr.labels) === 'stage:plan-review';
    return allowed ? approvePlan() : [];
  }
  if (kind === 'ci') return routeCi(event);
  return [];
}

/** Where a failed plan run leaves its PR: a failed revision waits at plan review, as a stopped implementation waits at the code gate. */
export const planFailureStage = (mode, pr) => (mode === 'revise' && pr ? 'stage:plan-review' : null);

/**
 * What to do after a failed run, by the workflow's STAGE_NAME and run mode. Matches docs/harness/troubleshooting.md.
 * A failed plan revision is retried from the PR, which keeps the review. Only a failed first plan is requeued from the issue.
 */
export function failureHint(stage, mode) {
  if (stage === 'agent review' || stage === 'review') {
    return 'To rerun only the agent review, comment `/resume` on this PR. To send the code back to the implementer, request changes.';
  }
  if (stage === 'implement') return 'To retry, request changes on this PR.';
  if (mode === 'revise') return 'To retry, request changes on this PR again; your review is kept.';
  return 'To retry, remove `needs-human` and `agent:in-progress` from the issue, then add `ready-for-agent`.';
}
