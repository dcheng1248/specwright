import { describe, expect, it } from 'vitest';
import { APPROVAL_RULESET, CHECKS_RULESET, DEFAULT_APPROVAL_RULESET, rulesetWrites, rulesets } from '../payload/.agent/scripts/lib/rulesets.mjs';

const base = { target: 'agent-main', defaultBranch: 'main', appId: 42, skipsCodeReview: false, protectDefault: false };
const byName = (list) => Object.fromEntries(list.map((item) => [item.name, item]));
const ADMIN = { actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' };
const APP = { actor_id: 42, actor_type: 'Integration', bypass_mode: 'pull_request' };

describe('rulesets', () => {
  it('splits the checks and the approval on the target branch', () => {
    const sets = byName(rulesets(base));
    expect(Object.keys(sets)).toEqual([CHECKS_RULESET, APPROVAL_RULESET]);
    for (const set of Object.values(sets)) {
      expect(set.target).toBe('branch');
      expect(set.enforcement).toBe('active');
      expect(set.conditions.ref_name.include).toEqual(['refs/heads/agent-main']);
    }
    expect(sets[CHECKS_RULESET].rules).toEqual([
      {
        type: 'required_status_checks',
        parameters: {
          strict_required_status_checks_policy: false,
          required_status_checks: [
            { context: 'agent-verify' },
            { context: 'agent-guard-harness' },
            { context: 'agent-guard-core-paths' },
            { context: 'agent-review', integration_id: 42 },
          ],
        },
      },
    ]);
    expect(sets[APPROVAL_RULESET].rules).toEqual([
      expect.objectContaining({
        type: 'pull_request',
        parameters: expect.objectContaining({ required_approving_review_count: 1, require_code_owner_review: true, dismiss_stale_reviews_on_push: true }),
      }),
    ]);
  });

  it('lets only admins bypass when gates.code is none', () => {
    for (const set of rulesets(base)) expect(set.bypass_actors).toEqual([ADMIN]);
  });

  it('lets the App merge past the approval, never the checks, when gates.code is on', () => {
    const sets = byName(rulesets({ ...base, skipsCodeReview: true }));
    expect(sets[APPROVAL_RULESET].bypass_actors).toEqual([ADMIN, APP]);
    expect(sets[CHECKS_RULESET].bypass_actors).toEqual([ADMIN]);
  });

  it('adds an approval ruleset for the default branch with --protect-default, without the App', () => {
    const sets = byName(rulesets({ ...base, skipsCodeReview: true, protectDefault: true }));
    const protectsDefault = sets[DEFAULT_APPROVAL_RULESET];
    expect(protectsDefault.conditions.ref_name.include).toEqual(['refs/heads/main']);
    expect(protectsDefault.rules.map((rule) => rule.type)).toEqual(['pull_request']);
    expect(protectsDefault.bypass_actors).toEqual([ADMIN]);
  });

  it('adds no default branch ruleset when it is the target branch', () => {
    const names = rulesets({ ...base, defaultBranch: 'agent-main', protectDefault: true }).map((set) => set.name);
    expect(names).toEqual([CHECKS_RULESET, APPROVAL_RULESET]);
  });
});

describe('rulesetWrites', () => {
  const wanted = rulesets(base);

  it('creates missing rulesets', () => {
    expect(rulesetWrites(wanted, []).map(({ method, path }) => [method, path])).toEqual([
      ['POST', 'rulesets'],
      ['POST', 'rulesets'],
    ]);
  });

  it('updates rulesets of the same name, so re-runs make no duplicates', () => {
    const existing = [
      { id: 7, name: CHECKS_RULESET, source_type: 'Repository' },
      { id: 8, name: APPROVAL_RULESET, source_type: 'Repository' },
      { id: 9, name: 'something-else', source_type: 'Repository' },
    ];
    expect(rulesetWrites(wanted, existing).map(({ method, path }) => [method, path])).toEqual([
      ['PUT', 'rulesets/7'],
      ['PUT', 'rulesets/8'],
    ]);
  });

  it('leaves a same-named organization ruleset alone', () => {
    const existing = [{ id: 3, name: CHECKS_RULESET, source_type: 'Organization' }];
    expect(rulesetWrites(wanted, existing)[0]).toMatchObject({ method: 'POST', path: 'rulesets' });
  });
});
