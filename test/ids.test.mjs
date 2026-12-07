import { describe, expect, it } from 'vitest';
import { checkIds, untestedIds } from '../payload/.agent/scripts/lib/ids.mjs';

const doc = (id, status) => `| ${id} | something | ${status} |\n`;

describe('checkIds', () => {
  it('accepts planned use cases without tests', () => {
    expect(checkIds([doc('UC-CORE-001', 'planned')], [])).toEqual([]);
  });

  it('requires a test for implemented use cases', () => {
    expect(checkIds([doc('UC-CORE-001', 'implemented')], [])).toHaveLength(1);
    expect(checkIds([doc('UC-CORE-001', 'implemented')], ["it('UC-CORE-001 works')"])).toEqual([]);
  });

  it('rejects unknown and duplicate IDs', () => {
    expect(checkIds([], ['UC-WEB-009'])).toHaveLength(1);
    expect(checkIds([doc('UC-CORE-001', 'planned'), doc('UC-CORE-001', 'planned')], [])).toHaveLength(1);
  });
});

describe('sub-cases', () => {
  const split = (status, extra = '') =>
    `${doc('UC-CORE-004', status)}\n- **UC-CORE-004a 賦閑:** rule.\n- **UC-CORE-004b 任命:** rule.\n${extra}`;

  it('requires a test for each sub-case of an implemented use case, not the parent', () => {
    expect(checkIds([split('implemented')], ['UC-CORE-004'])).toEqual([
      'UC-CORE-004a is implemented but no test references it',
      'UC-CORE-004b is implemented but no test references it',
    ]);
    expect(checkIds([split('implemented')], ['UC-CORE-004a', 'UC-CORE-004b'])).toEqual([]);
  });

  it('lets a sub-case stay planned under an implemented use case', () => {
    const doc = split('implemented', '- **UC-CORE-004c 罷免** (planned): rule.\n');
    expect(checkIds([doc], ['UC-CORE-004a', 'UC-CORE-004b'])).toEqual([]);
  });

  it('accepts sub-cases of a planned use case without tests', () => {
    expect(checkIds([split('planned')], [])).toEqual([]);
  });

  it('rejects unknown, duplicate and orphan sub-cases', () => {
    expect(checkIds([split('planned')], ['UC-CORE-004z'])).toHaveLength(1);
    expect(checkIds([split('planned', '- **UC-CORE-004a again:** rule.\n')], [])).toHaveLength(1);
    expect(checkIds(['- **UC-CORE-009a Orphan:** rule.\n'], [])).toEqual([
      'UC-CORE-009a has no use case UC-CORE-009 in the table',
    ]);
  });
});

describe('use cases stay out of architecture files', () => {
  it('rejects a use case table in an architecture file', () => {
    expect(checkIds([], [], [doc('UC-CORE-001', 'planned')])).toEqual([
      "UC-CORE-001 is listed in an architecture file. Use cases belong in the module's use case file",
    ]);
  });

  it('allows architecture files to mention an ID in prose', () => {
    expect(checkIds([doc('UC-CORE-001', 'planned')], [], ['See UC-CORE-001 in USE_CASES.md.'])).toEqual([]);
  });
});

describe('untested use cases', () => {
  it('accepts untested use cases without tests and lists them', () => {
    const docs = [`${doc('UC-CORE-001', 'untested')}\n${doc('UC-CORE-002', 'planned')}`];
    expect(checkIds(docs, [])).toEqual([]);
    expect(untestedIds(docs)).toEqual(['UC-CORE-001']);
  });

  it('lists untested sub-cases instead of their parent', () => {
    const docs = [`${doc('UC-CORE-004', 'untested')}\n- **UC-CORE-004a A:** rule.\n- **UC-CORE-004b B** (implemented): rule.\n`];
    expect(untestedIds(docs)).toEqual(['UC-CORE-004a']);
    expect(checkIds(docs, [])).toEqual(['UC-CORE-004b is implemented but no test references it']);
  });
});

describe('configured ID pattern', () => {
  const idPattern = 'REQ-{MODULE}-{NNN}';

  it('reads IDs in the configured pattern only', () => {
    const docs = [doc('REQ-API-001', 'implemented')];
    expect(checkIds(docs, ['REQ-API-001'], [], { idPattern })).toEqual([]);
    expect(checkIds(docs, [], [], { idPattern })).toEqual(['REQ-API-001 is implemented but no test references it']);
    expect(checkIds(docs, ['UC-API-001'], [], { idPattern })).toEqual(['REQ-API-001 is implemented but no test references it']);
  });
});
