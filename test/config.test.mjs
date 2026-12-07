import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { configEnv, idSource, moduleOf, moduleOrder, parseConfig, validateConfig } from '../payload/.agent/scripts/lib/config.mjs';
import { sampleConfig } from './fixture.mjs';

const minimal = () => ({
  version: 1,
  target_branch: 'main',
  commands: { verify: 'make check' },
  spec: { architecture: 'ARCHITECTURE.md', id_pattern: 'REQ-{MODULE}-{NNN}', tests: ['tests/**'] },
  owners: ['alice'],
  modules: [{ name: 'app', path: '.', use_cases: 'USE_CASES.md' }],
});

describe('config', () => {
  it('accepts the example config', () => {
    expect(validateConfig(parse(readFileSync('payload/.agent/config.example.yml', 'utf8')))).toEqual([]);
  });

  it('fills in defaults', () => {
    const config = parseConfig(JSON.stringify(minimal()));
    expect(config.merge).toEqual({ mode: 'auto', method: 'squash' });
    expect(config.modules[0]).toMatchObject({ code: 'APP', owners: ['alice'], depends_on: [], architecture: null });
    expect(config.features).toMatchObject({ metrics: true, screenshots: { enabled: false } });
    expect(config.models.planner).toBe('');
  });

  it('collects reviewers from owners, module owners and extra reviewers', () => {
    const raw = minimal();
    raw.modules.push({ name: 'lib', path: 'lib', use_cases: 'lib/USE_CASES.md', owners: ['bob'] });
    raw.reviewers = ['carol', 'alice'];
    expect(parseConfig(JSON.stringify(raw)).reviewers).toEqual(['alice', 'bob', 'carol']);
  });

  it.each([
    ['a missing verify command', (raw) => delete raw.commands.verify, 'commands.verify is required'],
    ['an ID pattern without a module', (raw) => (raw.spec.id_pattern = 'REQ-{NNN}'), 'spec.id_pattern must contain {MODULE} and {NNN}'],
    ['a team as owner', (raw) => (raw.owners = ['org/team']), 'owners: org/team is not a GitHub login (teams are not supported)'],
    ['an unknown dependency', (raw) => (raw.modules[0].depends_on = ['nope']), 'module app: depends_on names an unknown module nope'],
    ['a bad merge method', (raw) => (raw.merge = { method: 'fast-forward' }), 'merge.method must be one of squash, merge, rebase'],
    ['an unknown model role', (raw) => (raw.models = { coder: 'opus' }), 'models: unknown role coder. Roles are planner, auditor, implementer, reviewer'],
    ['screenshots without a build', (raw) => (raw.features = { screenshots: { enabled: true, dist: 'd', scenarios: 's', ui_paths: ['u'] } }), 'commands.build is required when screenshots are enabled'],
  ])('rejects %s', (_, change, message) => {
    const raw = minimal();
    change(raw);
    expect(validateConfig(raw)).toContain(message);
  });

  it('rejects modules that depend on each other in a cycle', () => {
    const raw = minimal();
    raw.modules = [
      { name: 'a', path: 'a', use_cases: 'a/U.md', depends_on: ['b'] },
      { name: 'b', path: 'b', use_cases: 'b/U.md', depends_on: ['a'] },
    ];
    expect(validateConfig(raw)).toContain('modules depend on each other in a cycle: a -> b -> a');
  });

  it('rejects two modules with the same code', () => {
    const raw = minimal();
    raw.modules.push({ name: 'a-pp', path: 'x', use_cases: 'x/U.md' });
    expect(validateConfig(raw)).toContain('module a-pp: code APP is used twice');
  });

  it('lists every problem when parsing fails', () => {
    expect(() => parseConfig('version: 2\n')).toThrow(/version must be 1[\s\S]*commands.verify is required/);
  });

  it('orders modules after their dependencies', () => {
    expect(moduleOrder(sampleConfig())).toEqual(['core', 'content', 'web']);
  });

  it('finds the module of a file by the longest path', () => {
    const modules = [{ name: 'root', path: '.' }, { name: 'web', path: 'packages/web' }];
    expect(moduleOf('packages/web/src/a.ts', modules).name).toBe('web');
    expect(moduleOf('README.md', modules).name).toBe('root');
    expect(moduleOf('packages/webby/a.ts', [modules[1]])).toBeNull();
  });

  it('turns an ID pattern into a regex', () => {
    const id = new RegExp(`^${idSource('REQ.{MODULE}-{NNN}')}$`);
    expect(id.test('REQ.API-001')).toBe(true);
    expect(id.test('REQxAPI-001')).toBe(false);
  });
});

describe('config environment', () => {
  it('writes one CONFIG_ line per workflow value', () => {
    const env = configEnv(sampleConfig());
    expect(env).toContain('CONFIG_VERIFY=npm run verify\n');
    expect(env).toContain('CONFIG_MODEL_PLANNER=opus\n');
    expect(env).toContain('CONFIG_MODEL_IMPLEMENTER=\n');
    expect(env).toContain('CONFIG_SCREENSHOTS=true\n');
  });

  it('refuses a value that would break the env file', () => {
    const config = sampleConfig();
    config.commands.verify = 'npm test\nEVIL=1';
    expect(() => configEnv(config)).toThrow('Config value for VERIFY must be one line');
  });
});
