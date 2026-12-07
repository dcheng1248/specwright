import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { gitMerge } from '../scripts/lib/files.mjs';
import { describeActions, hash, makeLock, needsPerson, planInstall, planUpgrade } from '../scripts/lib/sync.mjs';

const v1 = { 'a.md': 'one\ntwo\nthree\n', 'b.md': 'b1\n', 'gone.md': 'old\n', 'edited-gone.md': 'old\n' };
const v2 = { 'a.md': 'one\ntwo\nTHREE\n', 'b.md': 'b2\n', 'new.md': 'new\n' };
const lock = makeLock('1.0.0', v1);
const types = (actions) => Object.fromEntries(actions.map((action) => [action.path, action.type]));

describe('install', () => {
  it('writes files that are missing or already identical', () => {
    expect(planInstall(v1, { 'a.md': 'one\r\ntwo\r\nthree\r\n' })).toEqual({ writes: v1, clashes: [] });
  });

  it('refuses to overwrite a different file', () => {
    expect(planInstall(v1, { 'b.md': 'mine\n' }).clashes).toEqual(['b.md']);
  });

  it('locks a hash per file, ignoring line endings', () => {
    expect(makeLock('1.0.0', { 'x.md': 'a\r\n' }).files['x.md']).toBe(hash('a\n'));
  });
});

describe('upgrade', () => {
  it('updates untouched files, adds new ones and deletes removed ones', () => {
    const actions = planUpgrade({ lock, current: { ...v1 }, base: v1, next: v2, merge: gitMerge });
    expect(types(actions)).toEqual({ 'a.md': 'update', 'b.md': 'update', 'edited-gone.md': 'delete', 'gone.md': 'delete', 'new.md': 'add' });
    expect(needsPerson(actions)).toEqual([]);
  });

  it('merges a file both sides changed in different places', () => {
    const current = { ...v1, 'a.md': 'ONE\ntwo\nthree\n' };
    const [action] = planUpgrade({ lock, current, base: v1, next: v2, merge: gitMerge }).filter((item) => item.path === 'a.md');
    expect(action).toEqual({ path: 'a.md', type: 'merge', content: 'ONE\ntwo\nTHREE\n' });
  });

  it('reports a conflict when both sides changed the same line', () => {
    const current = { ...v1, 'b.md': 'mine\n' };
    const [action] = planUpgrade({ lock, current, base: v1, next: v2, merge: gitMerge }).filter((item) => item.path === 'b.md');
    expect(action.type).toBe('conflict');
    expect(action.content).toContain('<<<<<<< yours');
  });

  it('asks for review when the installed version is not available', () => {
    const current = { ...v1, 'b.md': 'mine\n', 'edited-gone.md': 'changed\n' };
    const actions = planUpgrade({ lock, current, base: null, next: v2, merge: gitMerge });
    expect(types(actions)).toMatchObject({ 'a.md': 'update', 'b.md': 'review', 'edited-gone.md': 'keep-removed' });
    expect(needsPerson(actions).map((action) => action.path)).toEqual(['b.md', 'edited-gone.md']);
  });

  it('leaves an edited file alone when the new version did not change it', () => {
    const next = { ...v2, 'b.md': 'b1\n' };
    const actions = planUpgrade({ lock, current: { ...v1, 'b.md': 'mine\n' }, base: v1, next, merge: gitMerge });
    expect(types(actions)['b.md']).toBeUndefined();
  });

  it('restores a missing file and flags a new file that clashes', () => {
    const current = { 'b.md': 'b1\n', 'new.md': 'someone else\n' };
    expect(types(planUpgrade({ lock, current, base: v1, next: v2, merge: gitMerge }))).toMatchObject({ 'a.md': 'restore', 'new.md': 'add-clash' });
  });

  it('describes each action in one line', () => {
    expect(describeActions([{ path: 'a.md', type: 'update' }, { path: 'b.md', type: 'conflict' }])).toEqual([
      '- `a.md`: updated',
      '- `b.md`: CONFLICT: merged with conflict markers; resolve them',
    ]);
  });
});

describe('install and upgrade scripts', () => {
  const dirs = [];
  const temp = () => {
    const dir = mkdtempSync(join(tmpdir(), 'specwright-test-'));
    dirs.push(dir);
    return dir;
  };
  const tree = (files) => {
    const dir = temp();
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(join(dir, path, '..'), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    return dir;
  };
  const node = (script, args) => {
    try {
      return { code: 0, out: execFileSync('node', [`scripts/${script}`, ...args], { encoding: 'utf8', stdio: 'pipe' }) };
    } catch (error) {
      return { code: error.status, out: `${error.stdout}${error.stderr}` };
    }
  };
  afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

  it('installs, refuses a second install, then upgrades keeping local edits', () => {
    const repo = tree({ 'README.md': 'mine\n' });
    const old = tree(v1);
    expect(node('install.mjs', ['--repo', repo, '--payload', old, '--version', '1.0.0']).code).toBe(0);
    expect(readFileSync(join(repo, 'b.md'), 'utf8')).toBe('b1\n');
    expect(JSON.parse(readFileSync(join(repo, '.agent/harness.lock'), 'utf8')).version).toBe('1.0.0');
    expect(node('install.mjs', ['--repo', repo, '--payload', old, '--version', '1.0.0']).out).toContain('already installed');

    writeFileSync(join(repo, 'a.md'), 'ONE\ntwo\nthree\n');
    const result = node('upgrade.mjs', ['--repo', repo, '--payload', tree(v2), '--base', old, '--version', '2.0.0']);
    expect(result.code).toBe(0);
    expect(result.out).toContain('## Upgrade from 1.0.0 to 2.0.0');
    expect(readFileSync(join(repo, 'a.md'), 'utf8')).toBe('ONE\ntwo\nTHREE\n');
    expect(existsSync(join(repo, 'gone.md'))).toBe(false);
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toBe('mine\n');
    expect(JSON.parse(readFileSync(join(repo, '.agent/harness.lock'), 'utf8')).files['a.md']).toBe(hash(v2['a.md']));
  });

  it('stops before writing anything when a file would be overwritten', () => {
    const repo = tree({ 'b.md': 'mine\n' });
    const result = node('install.mjs', ['--repo', repo, '--payload', tree(v1), '--version', '1.0.0']);
    expect(result.code).toBe(1);
    expect(result.out).toContain('- b.md');
    expect(existsSync(join(repo, 'a.md'))).toBe(false);
  });

  it('writes .specwright-new files and exits 2 when a person must look', () => {
    const repo = tree({});
    const old = tree(v1);
    node('install.mjs', ['--repo', repo, '--payload', old, '--version', '1.0.0']);
    writeFileSync(join(repo, 'b.md'), 'mine\n');
    const result = node('upgrade.mjs', ['--repo', repo, '--payload', tree(v2), '--base', 'none', '--version', '2.0.0']);
    expect(result.code).toBe(2);
    expect(readFileSync(join(repo, 'b.md'), 'utf8')).toBe('mine\n');
    expect(readFileSync(join(repo, 'b.md.specwright-new'), 'utf8')).toBe('b2\n');
  });
});
