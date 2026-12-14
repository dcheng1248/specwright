import { describe, expect, it } from 'vitest';
import { validateConfig, parseConfig } from '../payload/.agent/scripts/lib/config.mjs';
import { codeGate, labelAddedBy, labelEverAdded, planGate } from '../payload/.agent/scripts/lib/gates.mjs';

const raw = (gates) => ({
  version: 1,
  target_branch: 'main',
  commands: { verify: 'make check' },
  spec: { architecture: 'ARCHITECTURE.md', id_pattern: 'REQ-{MODULE}-{NNN}', tests: ['tests/**'] },
  owners: ['alice'],
  modules: [{ name: 'app', path: '.', use_cases: 'USE_CASES.md' }],
  ...(gates === undefined ? {} : { gates }),
});
const text = (gates) => JSON.stringify(raw(gates));

describe('gates config', () => {
  it('defaults both gates to none', () => {
    expect(parseConfig(text()).gates).toEqual({ plan: 'none', code: 'none' });
  });

  it.each(['none', 'low', 'medium', 'high'])('accepts gates.code: %s', (code) => {
    expect(validateConfig(raw({ code }))).toEqual([]);
    expect(parseConfig(text({ code })).gates).toEqual({ plan: 'none', code });
  });

  it.each(['none', 'low', 'medium', 'high'])('accepts gates.plan: %s', (plan) => {
    expect(validateConfig(raw({ plan }))).toEqual([]);
    expect(parseConfig(text({ plan })).gates.plan).toBe(plan);
  });

  it('rejects an unknown level, an unknown gate and a non-mapping', () => {
    expect(validateConfig(raw({ plan: 'always' }))).toEqual(['gates.plan must be one of none, low, medium, high']);
    expect(validateConfig(raw({ code: 'always' }))).toEqual(['gates.code must be one of none, low, medium, high']);
    expect(validateConfig(raw({ final: 'low' }))).toEqual(['gates: unknown gate final. Gates are plan, code']);
    expect(validateConfig(raw('low'))).toEqual(['gates must be a mapping']);
  });
});

describe('planGate', () => {
  const gate = (extra) => planGate({ threshold: 'low', risk: 'low', mode: 'new', labels: [], ...extra });

  it('skips at or below the threshold', () => {
    expect(gate().skip).toBe(true);
    expect(gate({ threshold: 'medium', risk: 'medium' }).skip).toBe(true);
    expect(gate({ threshold: 'high', risk: 'high' }).skip).toBe(true);
    expect(gate({ threshold: 'high', risk: 'low' }).skip).toBe(true);
  });

  it('keeps the gate above the threshold, and always with none', () => {
    expect(gate({ risk: 'medium' }).skip).toBe(false);
    expect(gate({ threshold: 'medium', risk: 'high' }).skip).toBe(false);
    expect(gate({ threshold: 'none', risk: 'low' }).skip).toBe(false);
  });

  it('skips a plan made after /answer', () => {
    expect(gate({ mode: 'answer' }).skip).toBe(true);
  });

  it('keeps the gate for a revision you asked for', () => {
    expect(gate({ mode: 'revise' })).toEqual({ skip: false, reason: 'You asked for this revision, so it comes back to you.' });
  });

  it('keeps the gate when the issue or PR has needs-approval', () => {
    expect(gate({ labels: ['bug', 'needs-approval'] })).toEqual({ skip: false, reason: 'The issue or PR has `needs-approval`.' });
  });

  it('explains a skip', () => {
    expect(gate().reason).toBe(
      'Plan gate skipped: the plan is rated low, and `gates.plan` in `.agent/config.yml` skips plan review up to low. ' +
        'Implementation starts now; you still give final approval. To keep the plan gate for an issue, add `needs-approval` to it before planning.',
    );
  });
});

describe('labelAddedBy', () => {
  const event = (kind, name, login) => ({ event: kind, label: { name }, actor: { login } });

  it('returns who last added the label', () => {
    const events = [event('labeled', 'skip-code-review', 'mallory'), event('labeled', 'bug', 'bob'), event('labeled', 'skip-code-review', 'alice')];
    expect(labelAddedBy(events, 'skip-code-review')).toBe('alice');
  });

  it('returns null when the label was never added, or removed since', () => {
    expect(labelAddedBy([], 'skip-code-review')).toBeNull();
    expect(labelAddedBy([event('labeled', 'skip-code-review', 'alice'), event('unlabeled', 'skip-code-review', 'alice')], 'skip-code-review')).toBeNull();
  });

  it('ignores other events', () => {
    expect(labelAddedBy([event('labeled', 'skip-code-review', 'alice'), { event: 'commented', actor: { login: 'bob' } }], 'skip-code-review')).toBe('alice');
  });
});

describe('labelEverAdded', () => {
  const event = (kind, name) => ({ event: kind, label: { name }, actor: { login: 'agent' } });

  it('is true once the label was added, even if removed since', () => {
    expect(labelEverAdded([event('labeled', 'needs-human'), event('unlabeled', 'needs-human')], 'needs-human')).toBe(true);
  });

  it('is false when the label was never added', () => {
    expect(labelEverAdded([], 'needs-human')).toBe(false);
    expect(labelEverAdded([event('labeled', 'bug'), { event: 'commented' }], 'needs-human')).toBe(false);
  });
});

describe('codeGate', () => {
  const gate = (extra) =>
    codeGate({ threshold: 'low', risk: 'low', issueLabels: ['skip-code-review'], prLabels: [], labeler: 'alice', reviewers: ['alice', 'bob'], ...extra });

  it('skips at or below the threshold', () => {
    expect(gate().skip).toBe(true);
    expect(gate({ threshold: 'medium', risk: 'medium' }).skip).toBe(true);
    expect(gate({ threshold: 'high', risk: 'high' }).skip).toBe(true);
  });

  it('keeps the review above the threshold, and always with none', () => {
    expect(gate({ risk: 'medium' })).toEqual({ skip: false, reason: 'The PR is rated medium, above `gates.code` (low).' });
    expect(gate({ threshold: 'none' }).skip).toBe(false);
  });

  it('keeps the review without the label on the issue', () => {
    expect(gate({ issueLabels: [] }).skip).toBe(false);
    expect(gate({ issueLabels: [], prLabels: ['skip-code-review'] }).skip).toBe(false);
  });

  it('keeps the review when someone other than an owner or reviewer added the label', () => {
    expect(gate({ labeler: 'mallory' })).toEqual({ skip: false, reason: '`skip-code-review` was not added by an owner or reviewer.' });
    expect(gate({ labeler: null }).skip).toBe(false);
    expect(gate({ labeler: 'ALICE' }).skip).toBe(true);
  });

  it('keeps the review with needs-approval or needs-human on the issue or PR', () => {
    expect(gate({ issueLabels: ['skip-code-review', 'needs-approval'] }).skip).toBe(false);
    expect(gate({ prLabels: ['needs-approval'] }).skip).toBe(false);
    expect(gate({ prLabels: ['needs-human'] }).skip).toBe(false);
  });

  it('keeps the review for a PR that was paused with needs-human, after /resume or Request changes removed it', () => {
    expect(gate({ paused: true })).toEqual({
      skip: false,
      reason: 'The pipeline stopped for you on this PR (`needs-human`), so it comes back to you.',
    });
  });

  it('keeps the review for code you asked to change', () => {
    expect(gate({ prLabels: ['code-revised'] })).toEqual({ skip: false, reason: 'You asked for changes to this code, so it comes back to you.' });
  });

  it('explains a skip', () => {
    expect(gate().reason).toBe(
      'Code review skipped: alice added `skip-code-review` to the issue, the PR is rated low after coding and passed agent review, ' +
        'and `gates.code` in `.agent/config.yml` skips code review up to low.',
    );
  });
});
