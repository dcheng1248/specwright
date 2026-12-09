import { describe, expect, it } from 'vitest';
import { validateConfig, parseConfig } from '../payload/.agent/scripts/lib/config.mjs';
import { planGate } from '../payload/.agent/scripts/lib/gates.mjs';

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
  it('defaults the plan gate to none', () => {
    expect(parseConfig(text()).gates).toEqual({ plan: 'none' });
  });

  it.each(['none', 'low', 'medium', 'high'])('accepts gates.plan: %s', (plan) => {
    expect(validateConfig(raw({ plan }))).toEqual([]);
    expect(parseConfig(text({ plan })).gates.plan).toBe(plan);
  });

  it('rejects an unknown level, an unknown gate and a non-mapping', () => {
    expect(validateConfig(raw({ plan: 'always' }))).toEqual(['gates.plan must be one of none, low, medium, high']);
    expect(validateConfig(raw({ code: 'low' }))).toEqual(['gates: unknown gate code. Gates are plan']);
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
