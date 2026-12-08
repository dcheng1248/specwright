import { describe, expect, it } from 'vitest';
import { otherPlanIssues, removalMessage, removedPlansNote, withRemovedPlansNote } from '../payload/.agent/scripts/lib/plans.mjs';

describe('plans of other issues', () => {
  it('finds the other issues a list of plan paths belongs to, never the own issue', () => {
    const paths = [
      '.agent/plans/issue-12/brief.md',
      '.agent/plans/issue-3/tasks.md',
      '.agent/plans/issue-3/brief.md',
      '.agent/plans/issue-7',
      '.agent/plans/README.md',
      '.agent/plans/issue-x/brief.md',
      '.agent/scripts/issue-4/a.mjs',
      'docs/plans/issue-5/brief.md',
      '',
    ];
    expect(otherPlanIssues(paths, '7')).toEqual([3, 12]);
    expect(otherPlanIssues(paths, 12)).toEqual([3, 7]);
    expect(otherPlanIssues(['.agent/plans/issue-7/brief.md'], 7)).toEqual([]);
  });

  it('names the removed issues in the commit message', () => {
    expect(removalMessage([4])).toBe('chore: remove the plan of merged issue #4');
    expect(removalMessage([4, 9, 11])).toBe('chore: remove the plans of merged issues #4, #9 and #11');
  });
});

describe('the PR description note on removed plans', () => {
  const body = '# Brief\n\nText.\n\nCloses #7\n';

  it('is one line naming the issues, and empty when nothing was removed', () => {
    expect(removedPlansNote([])).toBe('');
    expect(removedPlansNote([3])).toContain('deletes the plan of merged issue #3 from `.agent/plans/`');
    expect(removedPlansNote([3, 5])).toContain('deletes the plans of merged issues #3 and #5');
    expect(removedPlansNote([3, 5]).split('\n')).toHaveLength(1);
  });

  it('goes before "Closes #N", and leaves a description without one unchanged', () => {
    const note = removedPlansNote([3]);
    expect(withRemovedPlansNote(body, note)).toBe(`# Brief\n\nText.\n\n${note}\n\nCloses #7\n`);
    expect(withRemovedPlansNote(body, '')).toBe(body);
    expect(withRemovedPlansNote('# Brief', note)).toBe(`# Brief\n\n${note}\n`);
    expect(withRemovedPlansNote(null, '')).toBe('');
  });

  it('replaces an earlier note, and removes it when the branch no longer deletes plans', () => {
    const first = withRemovedPlansNote(body, removedPlansNote([3]));
    const second = withRemovedPlansNote(first, removedPlansNote([3, 5]));
    expect(second).toBe(`# Brief\n\nText.\n\n${removedPlansNote([3, 5])}\n\nCloses #7\n`);
    expect(withRemovedPlansNote(second, removedPlansNote([3, 5]))).toBe(second);
    expect(withRemovedPlansNote(second, '')).toBe(body);
  });
});
