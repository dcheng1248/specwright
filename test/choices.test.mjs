import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The planner, the auditor and the brief template must define the two kinds of choices in the same words,
// or a plan can satisfy one and fail the other.
const files = [
  'payload/.claude/skills/harness-plan-issue/SKILL.md',
  'payload/.claude/skills/harness-audit-plan/SKILL.md',
  'payload/.agent/brief-template.md',
];
const definitions = [
  '**Decisions to review** are choices someone could see or judge from outside the code: behaviour, wording users or callers see, values, placement, ordering, and names users or callers see.',
  '**Design choices** are internal choices: storage shape, helper structure, seed or randomness handling, reuse of IDs, and the like.',
];

describe('choice definitions', () => {
  for (const file of files) {
    it(`${file} uses the shared wording`, () => {
      const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
      for (const definition of definitions) expect(text).toContain(definition);
    });
  }
});
