import { describe, expect, it } from 'vitest';
import {
  canWrite,
  decideDispatch,
  dispatchSummary,
  ignoredNotice,
  failedRound,
  failureHint,
  guardStopBody,
  issueFromBranch,
  parseReviewers,
  planFailureStage,
  priorityOf,
  reviewsToAddress,
  routeEvent,
  shouldCloseIssue,
} from '../payload/.agent/scripts/lib/decide.mjs';

const reviewers = ['owner'];
const issue = (number, extra = {}) => ({
  number,
  createdAt: `2026-01-0${number}T00:00:00Z`,
  author: 'owner',
  labeledBy: 'owner',
  labels: ['ready-for-agent'],
  blockers: [],
  ...extra,
});
const pr = (labels, extra = {}) => ({ isAgent: true, labels, headSha: 'head', ...extra });
const types = (actions) => actions.map((action) => action.type);
const review = (labels, state, extra = {}) =>
  routeEvent({ kind: 'review', actor: 'owner', reviewers, pr: pr(labels), review: { state, body: '', commitId: 'head', ...extra } });

describe('decideDispatch', () => {
  it('starts the oldest eligible issue up to the limit', () => {
    const result = decideDispatch({ issues: [issue(2), issue(1)], maxActive: 1, reviewers });
    expect(result.start).toEqual([1]);
    expect(result.waiting).toEqual([2]);
  });

  it('starts nothing while the limit is reached', () => {
    const active = issue(1, { labels: ['agent:in-progress', 'needs-clarification'] });
    expect(decideDispatch({ issues: [active, issue(2)], maxActive: 1, reviewers }).start).toEqual([]);
  });

  it('honours a higher limit', () => {
    expect(decideDispatch({ issues: [issue(1), issue(2)], maxActive: 2, reviewers }).start).toEqual([1, 2]);
  });

  it.each([
    [{ state: 'open', stateReason: null }, false],
    [{ state: 'closed', stateReason: 'not_planned' }, false],
    [{ state: 'closed', stateReason: 'duplicate' }, false],
    [{ state: 'closed', stateReason: 'completed' }, true],
  ])('handles blocker %o', (blocker, starts) => {
    const blocked = issue(1, { blockers: [{ number: 9, ...blocker }] });
    expect(decideDispatch({ issues: [blocked], maxActive: 1, reviewers }).start).toEqual(starts ? [1] : []);
  });

  it('moves past a blocked issue to the next eligible one', () => {
    const blocked = issue(1, { blockers: [{ number: 9, state: 'open', stateReason: null }] });
    expect(decideDispatch({ issues: [blocked, issue(2)], maxActive: 1, reviewers }).start).toEqual([2]);
  });

  it('rejects issues from outsiders', () => {
    const issues = [issue(1, { author: 'stranger' }), issue(2, { labeledBy: 'stranger' })];
    const result = decideDispatch({ issues, maxActive: 1, reviewers });
    expect(result.start).toEqual([]);
    expect(result.skipped).toEqual([
      { number: 1, reason: 'author is not an allowed reviewer', actor: 'stranger', kind: 'author' },
      { number: 2, reason: 'label was not added by an allowed reviewer', actor: 'stranger', kind: 'label' },
    ]);
  });

  describe('priority', () => {
    const labelled = (number, ...priorities) => issue(number, { labels: ['ready-for-agent', ...priorities.map((p) => `priority:${p}`)] });
    const order = (issues) => {
      const result = decideDispatch({ issues, maxActive: 1, reviewers });
      return [...result.start, ...result.waiting];
    };

    it('starts high before medium before low, oldest first within each', () => {
      expect(order([labelled(1, 'low'), labelled(2, 'medium'), labelled(3, 'high'), labelled(4, 'high')])).toEqual([3, 4, 2, 1]);
    });

    it('ranks an issue without a priority label as medium', () => {
      expect(order([labelled(1, 'low'), issue(2), labelled(3, 'medium'), labelled(4, 'high')])).toEqual([4, 2, 3, 1]);
    });

    it('counts the highest of several priority labels', () => {
      expect(order([labelled(1, 'medium'), labelled(2, 'low', 'high')])).toEqual([2, 1]);
    });

    it('starts the next runnable issue when a higher one is blocked', () => {
      const blocked = issue(1, { labels: ['ready-for-agent', 'priority:high'], blockers: [{ number: 9, state: 'open', stateReason: null }] });
      expect(decideDispatch({ issues: [blocked, labelled(2, 'low')], maxActive: 1, reviewers }).start).toEqual([2]);
    });

    it('never displaces a running issue', () => {
      const active = issue(1, { labels: ['agent:in-progress', 'priority:low'] });
      const result = decideDispatch({ issues: [active, labelled(2, 'high')], maxActive: 1, reviewers });
      expect(result.start).toEqual([]);
      expect(result.waiting).toEqual([2]);
    });

    it('shows each issue\'s priority in the summary', () => {
      const issues = [labelled(1, 'low'), issue(2), labelled(3, 'high'), issue(4, { author: 'stranger' })];
      const summary = dispatchSummary(decideDispatch({ issues, maxActive: 1, reviewers }), issues);
      expect(summary).toBe(
        'Started: #3 (high)\n\nWaiting for a free slot: #2 (medium), #1 (low)\n\nSkipped #4: author is not an allowed reviewer',
      );
      expect(dispatchSummary({ start: [], waiting: [], skipped: [] }, [])).toBe('Started: none\n\nWaiting for a free slot: none');
    });

    it('warns about listed logins without write access', () => {
      expect(dispatchSummary({ start: [], waiting: [], skipped: [] }, [], { staleLogins: ['gone'] })).toBe(
        'Started: none\n\nWaiting for a free slot: none\n\nWarning: gone is in owners or reviewers but has no write access to this repo',
      );
    });
  });
});

describe('canWrite', () => {
  it('accepts admin and write, which includes maintain', () => {
    expect(['admin', 'write', 'read', 'none', null].map(canWrite)).toEqual([true, true, false, false, false]);
  });
});

describe('ignoredNotice', () => {
  const notice = (extra) => ignoredNotice({ kind: 'label', actor: 'newcomer', permission: 'write', owners: ['owner'], ...extra });

  it('explains an ignored label to a collaborator with write access', () => {
    expect(notice()).toBe(
      '@newcomer The pipeline ignored your `ready-for-agent` label: only owners and reviewers in `.agent/config.yml` can queue issues. Ask an owner (@owner) to add the label again, or to add you to `reviewers`.',
    );
  });

  it('explains an issue opened by a collaborator who is not listed', () => {
    expect(notice({ kind: 'author', permission: 'admin' })).toContain("won't plan this issue: it only plans issues opened by owners or reviewers");
  });

  it.each(['read', 'none', null])('stays silent for permission %s', (permission) => {
    expect(notice({ permission })).toBeNull();
  });
});

describe('priorityOf', () => {
  it('reads the highest priority label, medium by default', () => {
    expect(priorityOf(['priority:low'])).toBe('low');
    expect(priorityOf(['priority:low', 'priority:high'])).toBe('high');
    expect(priorityOf(['bug', 'priority:urgent'])).toBe('medium');
    expect(priorityOf([])).toBe('medium');
  });
});

describe('routeEvent: clarification', () => {
  const open = { labels: ['agent:in-progress', 'needs-clarification'] };
  const answer = (actor, body, target = open) => routeEvent({ kind: 'answer', actor, reviewers, issue: target, body });

  it('resumes planning on /answer from a reviewer', () => {
    expect(answer('owner', '/answer use option A').at(-1)).toEqual({ type: 'runPlan', mode: 'answer' });
  });

  it('ignores other accounts, other comments and issues not waiting', () => {
    expect(answer('stranger', '/answer hi')).toEqual([]);
    expect(answer('owner', 'thanks')).toEqual([]);
    expect(answer('owner', '/answer hi', { labels: ['agent:in-progress'] })).toEqual([]);
  });
});

describe('routeEvent: plan gate', () => {
  it('starts coding on approval and never merges', () => {
    const actions = review(['stage:plan-review'], 'approved');
    expect(types(actions)).toContain('runImplement');
    expect(types(actions)).not.toContain('enableAutoMerge');
  });

  it('accepts the plan-approved label only from a reviewer at plan review', () => {
    const event = { kind: 'label', label: 'plan-approved', reviewers, pr: pr(['stage:plan-review']) };
    expect(types(routeEvent({ ...event, actor: 'owner' }))).not.toContain('enableAutoMerge');
    expect(types(routeEvent({ ...event, actor: 'owner' }))).toContain('runImplement');
    expect(routeEvent({ ...event, actor: 'stranger' })).toEqual([]);
    expect(routeEvent({ ...event, actor: 'owner', pr: pr(['stage:human-review']) })).toEqual([]);
  });

  it('sends requested changes back to the planner', () => {
    expect(review(['stage:plan-review'], 'changes_requested')).toContainEqual({ type: 'runPlan', mode: 'revise' });
  });

  it('retries a failed revision when you request changes again', () => {
    for (const stage of ['stage:plan-review', 'stage:planning']) {
      const actions = review([stage, 'needs-human'], 'changes_requested');
      expect(actions).toContainEqual({ type: 'runPlan', mode: 'revise' });
      expect(actions).toContainEqual({ type: 'removeLabel', label: 'needs-human' });
      expect(actions).toContainEqual({ type: 'setStage', stage: 'stage:planning' });
    }
    expect(review(['stage:planning', 'needs-human'], 'commented', { body: '/replan' })).toContainEqual({ type: 'runPlan', mode: 'revise' });
  });

  it('lets you approve the plan as it is after a failed revision', () => {
    const actions = review(['stage:plan-review', 'needs-human'], 'approved');
    expect(actions).toContainEqual({ type: 'removeLabel', label: 'needs-human' });
    expect(actions).toContainEqual({ type: 'runImplement', mode: 'plan' });
  });

  it('explains a review sent while the plan is still being revised', () => {
    const actions = review(['stage:planning'], 'changes_requested');
    expect(types(actions)).toEqual(['comment']);
    expect(actions[0].body).toContain('still working');
    expect(actions[0].body).toContain('stage:planning');
  });

  it('ignores reviews from other accounts', () => {
    const event = { kind: 'review', actor: 'stranger', reviewers, pr: pr(['stage:plan-review']), review: { state: 'approved', body: '', commitId: 'head' } };
    expect(routeEvent(event)).toEqual([]);
  });
});

describe('routeEvent: final gate', () => {
  it('enables auto-merge only for approval of the latest commit', () => {
    expect(review(['stage:human-review'], 'approved')).toEqual([{ type: 'enableAutoMerge', sha: 'head' }]);
    expect(types(review(['stage:human-review'], 'approved', { commitId: 'old' }))).toEqual(['comment']);
  });

  it('does not merge from other stages', () => {
    for (const stage of ['stage:planning', 'stage:implementing', 'stage:agent-review']) {
      expect(types(review([stage], 'approved'))).not.toContain('enableAutoMerge');
    }
    expect(types(review(['stage:agent-review', 'needs-human'], 'approved'))).not.toContain('enableAutoMerge');
  });

  it('sends code changes to implement and resets rounds', () => {
    const actions = review(['stage:human-review', 'review-round:2'], 'changes_requested');
    expect(types(actions)).toContain('clearRounds');
    expect(actions).toContainEqual({ type: 'runImplement', mode: 'human' });
  });

  it('sends /replan to the planner', () => {
    const actions = review(['stage:human-review'], 'changes_requested', { body: 'Rethink.\n/replan' });
    expect(actions).toContainEqual({ type: 'runPlan', mode: 'revise' });
    expect(types(actions)).toContain('clearRounds');
    expect(types(actions)).not.toContain('runImplement');
  });

  it('lets you redirect a PR that gave up', () => {
    expect(review(['stage:agent-review', 'needs-human'], 'changes_requested')).toContainEqual({ type: 'runImplement', mode: 'human' });
  });

  it('lets you restart an implementation that was stopped, but not one still running', () => {
    expect(review(['stage:implementing', 'needs-human'], 'changes_requested')).toContainEqual({ type: 'runImplement', mode: 'human' });
    expect(types(review(['stage:implementing'], 'changes_requested'))).toEqual(['comment']);
    expect(types(review(['stage:implementing', 'needs-human'], 'approved'))).not.toContain('enableAutoMerge');
  });

  const retry = (progress) =>
    routeEvent({
      kind: 'review',
      actor: 'owner',
      reviewers,
      pr: pr(['stage:implementing', 'needs-human'], { progress }),
      review: { state: 'changes_requested', body: '', commitId: 'head' },
    });

  it('continues a plan that stopped part way instead of revising code', () => {
    const actions = retry({ tasksDone: 4, tasksTotal: 6 });
    expect(actions).toContainEqual({ type: 'runImplement', mode: 'resume' });
    expect(actions).toContainEqual({ type: 'removeLabel', label: 'needs-human' });
    expect(types(actions)).not.toContain('bump');
    expect(actions).not.toContainEqual({ type: 'addLabel', label: 'code-revised' });
  });

  it('restarts a plan when no task was saved', () => {
    expect(retry({ tasksDone: 0, tasksTotal: 6 })).toContainEqual({ type: 'runImplement', mode: 'plan' });
  });

  it('revises code once every task is on the branch', () => {
    expect(retry({ tasksDone: 6, tasksTotal: 6 })).toContainEqual({ type: 'runImplement', mode: 'human' });
  });
});

describe('routeEvent: ignored reviews', () => {
  it('comments once when an owner review starts nothing', () => {
    for (const [labels, state] of [
      [['stage:implementing'], 'changes_requested'],
      [['stage:agent-review'], 'approved'],
      [['stage:agent-review', 'needs-human'], 'approved'],
      [['stage:implementing', 'needs-human'], 'approved'],
      [[], 'changes_requested'],
    ]) {
      const actions = review(labels, state);
      expect(types(actions), labels.join()).toEqual(['comment']);
      expect(actions[0].body).toContain('did not start anything');
    }
  });

  it('says how to continue a paused PR', () => {
    expect(review(['stage:agent-review', 'needs-human'], 'approved')[0].body).toContain('/resume');
    expect(review(['stage:implementing', 'needs-human'], 'approved')[0].body).toContain('Request changes');
    expect(review([], 'approved')[0].body).toContain('stage:*');
  });

  it('stays quiet for comment-only reviews, strangers and non-agent PRs', () => {
    expect(review(['stage:implementing'], 'commented')).toEqual([]);
    expect(review(['stage:human-review'], 'commented')).toEqual([]);
    expect(review(['stage:plan-review'], 'commented')).toEqual([]);
    const event = { kind: 'review', reviewers, review: { state: 'changes_requested', body: '', commitId: 'head' } };
    expect(routeEvent({ ...event, actor: 'stranger', pr: pr(['stage:implementing']) })).toEqual([]);
    expect(routeEvent({ ...event, actor: 'owner', pr: pr(['stage:implementing'], { isAgent: false }) })).toEqual([]);
  });
});

describe('routeEvent: CI', () => {
  const ci = (labels, conclusion, extra = {}) =>
    routeEvent({ kind: 'ci', pr: pr(labels), sha: 'head', conclusion, failedJobs: [], ...extra });

  it('starts review when CI passes on the latest commit', () => {
    expect(ci(['stage:agent-review'], 'success')).toEqual([{ type: 'runReview' }]);
    expect(ci(['stage:agent-review'], 'success', { sha: 'old' })).toEqual([]);
    expect(ci(['stage:implementing'], 'success')).toEqual([]);
  });

  it('counts a failure as a round', () => {
    expect(ci(['stage:agent-review'], 'failure')).toContainEqual({ type: 'runImplement', mode: 'ci' });
  });

  it('escalates guard failures instead of retrying', () => {
    const actions = ci(['stage:agent-review'], 'failure', { failedJobs: ['agent-guard-core-paths'] });
    expect(actions).toContainEqual(expect.objectContaining({ type: 'stop', label: 'needs-human' }));
    expect(actions.find((action) => action.type === 'stop').body).toContain('agent-guard-core-paths');
    expect(types(actions)).not.toContain('runImplement');
  });

  it('explains a harness guard failure with the files and how to clear it', () => {
    const harness = { files: ['AGENTS.md'], branch: 'agent/issue-7', base: 'agent-main', defaultBranch: 'main' };
    const actions = ci(['stage:agent-review'], 'failure', { failedJobs: ['agent-guard-harness'], harness });
    const body = actions.find((action) => action.type === 'stop').body;
    expect(body.split('\n')[0]).toBe(
      "**This PR changes `AGENTS.md`, which agent branches can't change**, so agent-guard-harness stopped it.",
    );
    expect(body).toContain('restore from `origin/main`');
    expect(body).toContain('merge `origin/agent-main` (or the guard fails again)');
    expect(body).toContain('`/resume`');
    expect(types(actions)).not.toContain('runImplement');
  });
});

describe('guardStopBody', () => {
  const harness = { files: ['AGENTS.md'], branch: 'agent/issue-7', base: 'agent-main', defaultBranch: 'main' };

  it('keeps the short message for the core paths guard', () => {
    expect(guardStopBody(['agent-guard-core-paths'], harness)).toBe(
      'A guard check failed: agent-guard-core-paths. This needs your decision.',
    );
  });

  it('points to the runbook when the files are unknown', () => {
    expect(guardStopBody(['agent-guard-harness'], null)).toContain('docs/harness/troubleshooting.md');
    expect(guardStopBody(['agent-guard-harness'], { ...harness, files: [] })).toContain('docs/harness/troubleshooting.md');
  });

  it('names every file, and the other guard when both failed', () => {
    const body = guardStopBody(['agent-guard-harness', 'agent-guard-core-paths'], { ...harness, files: ['AGENTS.md', '.github/x.yml'] });
    expect(body).toContain('changes `AGENTS.md`, `.github/x.yml`,');
    expect(body).toContain('agent-guard-core-paths failed too.');
    expect(body).toContain('Take them off `agent/issue-7`');
  });
});

describe('routeEvent: /resume', () => {
  const paused = ['stage:agent-review', 'needs-human'];
  const passed = { status: 'completed', conclusion: 'success', failedJobs: [] };
  const resume = (labels, headCi, extra = {}) =>
    routeEvent({ kind: 'resume', actor: 'owner', body: '/resume', reviewers, pr: pr(labels), headCi, ...extra });

  it('starts the agent review when CI already passed on the latest commit', () => {
    expect(resume(paused, passed)).toEqual([{ type: 'removeLabel', label: 'needs-human' }, { type: 'runReview' }]);
  });

  it('unpauses and waits when CI is still running', () => {
    const actions = resume(paused, { status: 'in_progress', conclusion: null, failedJobs: [] });
    expect(actions).toContainEqual({ type: 'removeLabel', label: 'needs-human' });
    expect(types(actions)).not.toContain('runReview');
  });

  it('stays paused when CI still fails, naming the failed jobs', () => {
    const actions = resume(paused, { status: 'completed', conclusion: 'failure', failedJobs: ['agent-guard-core-paths'] });
    expect(types(actions)).toEqual(['comment']);
    expect(actions[0].body).toContain('agent-guard-core-paths');
  });

  it('explains instead of acting outside a paused agent review', () => {
    expect(types(resume(['stage:agent-review'], passed))).toEqual(['comment']);
    expect(types(resume(['stage:human-review', 'needs-human'], passed))).toEqual(['comment']);
  });

  it('ignores strangers, other comments and non-agent PRs', () => {
    expect(resume(paused, passed, { actor: 'stranger' })).toEqual([]);
    expect(resume(paused, passed, { body: 'please /resume' })).toEqual([]);
    expect(resume(paused, passed, { pr: pr(paused, { isAgent: false }) })).toEqual([]);
  });
});

describe('helpers', () => {
  it('gives up after three failed rounds', () => {
    expect(types(failedRound(['review-round:1'], 'review'))).toContain('runImplement');
    const actions = failedRound(['review-round:2'], 'review');
    expect(actions).toContainEqual(expect.objectContaining({ type: 'stop', label: 'needs-human' }));
    expect(actions.find((action) => action.type === 'stop').body).toContain('/resume');
    expect(failedRound(['review-round:2'], 'ci').find((action) => action.type === 'stop').body).toMatch(/^CI failed/);
    expect(types(actions)).not.toContain('runImplement');
  });

  it('parses branches and reviewer lists', () => {
    expect(issueFromBranch('agent/issue-12')).toBe(12);
    expect(issueFromBranch('feature/x')).toBeNull();
    expect(parseReviewers(' Owner, other ,')).toEqual(['owner', 'other']);
  });
});

describe('failureHint', () => {
  it('points a failed agent review at /resume, not at a code revision', () => {
    expect(failureHint('agent review')).toContain('/resume');
    expect(failureHint('review')).toContain('/resume');
  });

  it('points a failed implementation at a change request and a failed plan at relabelling the issue', () => {
    expect(failureHint('implement')).toContain('request changes');
    expect(failureHint('plan')).toContain('ready-for-agent');
    expect(failureHint('audit-retry')).toContain('ready-for-agent');
    expect(failureHint('plan', 'new')).toContain('ready-for-agent');
  });

  it('retries a failed plan revision from the PR, keeping the review', () => {
    const hint = failureHint('plan', 'revise');
    expect(hint).toBe('To retry, request changes on this PR again; your review is kept.');
    expect(hint).not.toContain('ready-for-agent');
    expect(failureHint('implement', 'human')).toBe('To retry, request changes on this PR.');
  });

  it('returns only a failed revision to plan review', () => {
    expect(planFailureStage('revise', '12')).toBe('stage:plan-review');
    expect(planFailureStage('new', '')).toBeNull();
    expect(planFailureStage('answer', '')).toBeNull();
  });
});

describe('reviewsToAddress', () => {
  const r = (id, state, commit, body = '') => ({ id, state, commit_id: commit, body });

  it('keeps every change request on the latest reviewed commit', () => {
    const reviews = [r(1, 'CHANGES_REQUESTED', 'a'), r(2, 'CHANGES_REQUESTED', 'b'), r(3, 'COMMENTED', 'b'), r(4, 'CHANGES_REQUESTED', 'b', 'again')];
    expect(reviewsToAddress(reviews).map((item) => item.id)).toEqual([2, 4]);
  });

  it('counts /replan and ignores approvals', () => {
    expect(reviewsToAddress([r(1, 'COMMENTED', 'a', '/replan'), r(2, 'APPROVED', 'a')]).map((item) => item.id)).toEqual([1]);
    expect(reviewsToAddress([r(1, 'APPROVED', 'a')])).toEqual([]);
  });
});

describe('shouldCloseIssue', () => {
  const base = { merged: true, baseBranch: 'agent-main', targetBranch: 'agent-main', issueState: 'open' };

  it('closes an open issue whose PR merged into the target branch', () => {
    expect(shouldCloseIssue(base)).toBe(true);
  });

  it('skips an issue that is already closed', () => {
    expect(shouldCloseIssue({ ...base, issueState: 'closed' })).toBe(false);
  });

  it('skips a PR merged into another branch', () => {
    expect(shouldCloseIssue({ ...base, baseBranch: 'other' })).toBe(false);
  });

  it('skips a PR closed without merging', () => {
    expect(shouldCloseIssue({ ...base, merged: false, issueState: null })).toBe(false);
  });
});

describe('routeEvent: manual PR review', () => {
  const manual = (extra = {}) => ({ isAgent: false, isFork: false, open: true, draft: false, author: 'owner', labels: [], headSha: 'head', ...extra });
  const command = (extra = {}) =>
    routeEvent({ kind: 'review-command', actor: 'owner', body: '/review', reviewers, mode: 'command', pr: manual(), ...extra });
  const ci = (extra = {}) =>
    routeEvent({ kind: 'manual-ci', sha: 'head', conclusion: 'success', reviewers, mode: 'auto', pr: manual(), ...extra });
  const reply = (actions) => {
    expect(types(actions)).toEqual(['comment']);
    return actions[0].body;
  };

  it('starts a review of the head commit on /review, in command and auto mode', () => {
    expect(command()).toEqual([{ type: 'runManualReview', sha: 'head' }]);
    expect(command({ mode: 'auto' })).toEqual([{ type: 'runManualReview', sha: 'head' }]);
    expect(command({ body: '  /review please' })).toEqual([{ type: 'runManualReview', sha: 'head' }]);
  });

  it('reviews drafts and PRs by anyone on /review from an owner or reviewer', () => {
    expect(types(command({ pr: manual({ draft: true, author: 'stranger' }) }))).toEqual(['runManualReview']);
  });

  it('explains why /review started nothing', () => {
    expect(reply(command({ mode: 'off' }))).toContain('`features.review_manual_pr` is `off`');
    expect(reply(command({ pr: manual({ isFork: true }) }))).toContain('fork');
    expect(reply(command({ pr: manual({ isAgent: true }) }))).toContain('/resume');
    expect(reply(command({ pr: manual({ open: false }) }))).toContain('closed');
  });

  it('ignores strangers and other comments', () => {
    expect(command({ actor: 'stranger' })).toEqual([]);
    expect(command({ body: 'please /review' })).toEqual([]);
    expect(command({ body: '/reviewing' })).toEqual([]);
  });

  it('starts a review after CI passes only in auto mode', () => {
    expect(ci()).toEqual([{ type: 'runManualReview', sha: 'head' }]);
    expect(ci({ mode: 'command' })).toEqual([]);
    expect(ci({ mode: 'off' })).toEqual([]);
  });

  it('skips CI results that are not a pass on the head commit', () => {
    expect(ci({ conclusion: 'failure' })).toEqual([]);
    expect(ci({ sha: 'old' })).toEqual([]);
  });

  it('skips drafts, forks, agent PRs, closed PRs and other authors after CI', () => {
    expect(ci({ pr: manual({ draft: true }) })).toEqual([]);
    expect(ci({ pr: manual({ isFork: true }) })).toEqual([]);
    expect(ci({ pr: manual({ isAgent: true }) })).toEqual([]);
    expect(ci({ pr: manual({ open: false }) })).toEqual([]);
    expect(ci({ pr: manual({ author: 'stranger' }) })).toEqual([]);
  });

  it('leaves agent PR CI to the agent pipeline', () => {
    expect(routeEvent({ kind: 'ci', pr: manual(), sha: 'head', conclusion: 'success', failedJobs: [] })).toEqual([]);
  });
});
