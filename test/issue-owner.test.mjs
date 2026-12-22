import { describe, expect, it } from 'vitest';
import {
  assigneeChanges,
  ignoredAssigneeComment,
  queueAssignees,
  resolveOwner,
  stopComment,
  unnotedIgnored,
} from '../payload/.agent/scripts/lib/issue-owner.mjs';
import { sampleConfig } from './fixture.mjs';

// Default owner `owner`; `bob` owns core, `carol` owns web, `dave` is a reviewer. content keeps the default owners.
const config = () => {
  const value = sampleConfig();
  value.modules.find((module) => module.name === 'core').owners = ['bob'];
  value.modules.find((module) => module.name === 'web').owners = ['carol'];
  value.reviewers = ['owner', 'bob', 'carol', 'dave'];
  return value;
};

describe('resolveOwner', () => {
  it('uses the default owners before anything is known', () => {
    expect(resolveOwner({ config: config() })).toEqual({ owners: ['owner'], source: 'default', ignored: [] });
  });

  it('uses allowed assignees, whatever their case, keeping their spelling', () => {
    const result = resolveOwner({ assignees: ['Dave', 'BOB'], config: config(), files: ['packages/web/a.ts'] });
    expect(result).toEqual({ owners: ['Dave', 'BOB'], source: 'assignee', ignored: [] });
  });

  it('never makes an assignee who is not an allowed person the owner', () => {
    const result = resolveOwner({ assignees: ['outsider'], config: config() });
    expect(result).toEqual({ owners: ['owner'], source: 'default', ignored: ['outsider'] });
  });

  it('keeps the allowed assignees and reports the others', () => {
    const result = resolveOwner({ assignees: ['outsider', 'carol'], config: config() });
    expect(result.owners).toEqual(['carol']);
    expect(result.ignored).toEqual(['outsider']);
  });

  it('falls back to the owners of the modules the PR touches', () => {
    const files = ['packages/core/src/a.ts', 'packages/web/b.ts', 'packages/core/USE_CASES.md'];
    expect(resolveOwner({ config: config(), files })).toEqual({ owners: ['bob', 'carol'], source: 'modules', ignored: [] });
  });

  it('counts a module that has no owners of its own as owned by the default owners', () => {
    expect(resolveOwner({ config: config(), files: ['packages/content/x.ts'] }).owners).toEqual(['owner']);
  });

  it('ignores plans and files outside every module', () => {
    const files = ['.agent/plans/issue-3/brief.md', '.agent/plans/issue-1/tasks.md', 'README.md'];
    expect(resolveOwner({ config: config(), files })).toEqual({ owners: ['owner'], source: 'default', ignored: [] });
  });

  it('drops repeats that differ only in case', () => {
    expect(resolveOwner({ assignees: ['bob', 'Bob'], config: config() }).owners).toEqual(['bob']);
  });
});

describe('queueAssignees', () => {
  const reviewers = ['owner', 'bob', 'carol', 'dave'];

  it('assigns whoever queued the issue and its author', () => {
    expect(queueAssignees({ author: 'carol', labeledBy: 'Dave', reviewers })).toEqual(['Dave', 'carol']);
  });

  it('assigns one person when the author queued it', () => {
    expect(queueAssignees({ author: 'owner', labeledBy: 'owner', reviewers })).toEqual(['owner']);
  });

  it('assigns nobody when an allowed person is already assigned, so a retry keeps the owner', () => {
    expect(queueAssignees({ assignees: ['bob'], author: 'owner', labeledBy: 'dave', reviewers })).toEqual([]);
  });

  it('assigns the queuer next to an assignee who is not an allowed person', () => {
    expect(queueAssignees({ assignees: ['outsider'], author: 'owner', labeledBy: 'dave', reviewers })).toEqual([
      'dave',
      'owner',
    ]);
  });

  it('never assigns an author or queuer who is not an allowed person', () => {
    expect(queueAssignees({ author: 'outsider', labeledBy: 'bob', reviewers })).toEqual(['bob']);
    expect(queueAssignees({ author: 'outsider', labeledBy: '', reviewers })).toEqual([]);
  });
});

describe('stopComment', () => {
  it('puts the mentions first', () => {
    expect(stopComment(['a', 'b'], 'The run failed.')).toBe('@a @b The run failed.');
  });

  it('keeps a leading marker first, since other scripts find comments by it', () => {
    expect(stopComment(['a'], '<!-- agent-questions -->\nQuestions')).toBe('<!-- agent-questions -->\n@a Questions');
  });

  it('leaves the body alone with no owner', () => {
    expect(stopComment([], 'Text')).toBe('Text');
  });
});

describe('ignored assignees', () => {
  it('notes each ignored assignee once', () => {
    const note = ignoredAssigneeComment(['Outsider'], ['owner']);
    expect(note).toContain('`Outsider`');
    expect(note).toContain('`owner`');
    expect(unnotedIgnored(['outsider', 'other'], ['unrelated', note])).toEqual(['other']);
  });
});

describe('assigneeChanges', () => {
  it('assigns the owner and removes only the owner the pipeline assigned before', () => {
    expect(assigneeChanges({ current: ['bob', 'helper'], owners: ['carol'], previous: ['bob'] })).toEqual({
      add: ['carol'],
      remove: ['bob'],
    });
  });

  it('changes nothing when the owner is already assigned', () => {
    expect(assigneeChanges({ current: ['Carol'], owners: ['carol'], previous: ['carol'] })).toEqual({ add: [], remove: [] });
  });
});
