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

const withShots = (raw, extra) => {
  raw.commands.build = 'make';
  raw.features = { screenshots: { enabled: true, dist: 'd', scenarios: 's', ui_paths: ['u'], ...extra } };
};
const BAD_READY = 'features.screenshots.backend_ready must be host:port, e.g. localhost:8081';
const BAD_TIMEOUT = 'features.screenshots.backend_timeout must be a positive number of seconds';
const BAD_ENTRY = 'features.screenshots.entry must be a path on the served app, e.g. diagram.html';

describe('config', () => {
  it('accepts the example config', () => {
    expect(validateConfig(parse(readFileSync('payload/.agent/config.example.yml', 'utf8')))).toEqual([]);
  });

  it.each(['off', 'command', 'auto'])('accepts review_manual_pr: %s', (mode) => {
    const raw = minimal();
    raw.features = { review_manual_pr: mode };
    expect(parseConfig(JSON.stringify(raw)).features.review_manual_pr).toBe(mode);
  });

  it('fills in defaults', () => {
    const config = parseConfig(JSON.stringify(minimal()));
    expect(config.merge).toEqual({ mode: 'auto', method: 'squash' });
    expect(config.modules[0]).toMatchObject({ code: 'APP', owners: ['alice'], depends_on: [], architecture: null });
    expect(config.features).toMatchObject({ metrics: true, review_manual_pr: 'command', screenshots: { enabled: false } });
    expect(config.models.planner).toBe('');
  });

  it('collects reviewers from owners, module owners and extra reviewers', () => {
    const raw = minimal();
    raw.modules.push({ name: 'lib', path: 'lib', use_cases: 'lib/USE_CASES.md', owners: ['bob'] });
    raw.reviewers = ['carol', 'alice'];
    expect(parseConfig(JSON.stringify(raw)).reviewers).toEqual(['alice', 'bob', 'carol']);
  });

  it('keeps merged plans unless plans is remove_merged', () => {
    expect(parseConfig(JSON.stringify(minimal())).plans).toBe('keep');
    for (const plans of ['keep', 'remove_merged']) {
      expect(validateConfig({ ...minimal(), plans })).toEqual([]);
      expect(parseConfig(JSON.stringify({ ...minimal(), plans })).plans).toBe(plans);
    }
  });

  it('accepts a screenshot backend and entry page, and fills in their defaults', () => {
    const raw = minimal();
    withShots(raw, {});
    expect(parseConfig(JSON.stringify(raw)).features.screenshots).toMatchObject({ backend: '', backend_ready: '', backend_timeout: 60, entry: '/' });
    withShots(raw, { backend: 'java -jar s.jar -p 8081 -w', backend_ready: 'localhost:8081', backend_timeout: 120, entry: 'diagram.html?file=a' });
    expect(validateConfig(raw)).toEqual([]);
    expect(parseConfig(JSON.stringify(raw)).features.screenshots).toMatchObject({
      backend: 'java -jar s.jar -p 8081 -w', backend_ready: 'localhost:8081', backend_timeout: 120, entry: 'diagram.html?file=a',
    });
  });

  it.each([
    ['a missing verify command', (raw) => delete raw.commands.verify, 'commands.verify is required'],
    ['an ID pattern without a module', (raw) => (raw.spec.id_pattern = 'REQ-{NNN}'), 'spec.id_pattern must contain {MODULE} and {NNN}'],
    ['a team as owner', (raw) => (raw.owners = ['org/team']), 'owners: org/team is not a GitHub login (teams are not supported)'],
    ['an unknown dependency', (raw) => (raw.modules[0].depends_on = ['nope']), 'module app: depends_on names an unknown module nope'],
    ['an unknown plans mode', (raw) => (raw.plans = 'delete'), 'plans must be one of keep, remove_merged'],
    ['plans as a flag', (raw) => (raw.plans = true), 'plans must be one of keep, remove_merged'],
    ['a bad merge method', (raw) => (raw.merge = { method: 'fast-forward' }), 'merge.method must be one of squash, merge, rebase'],
    ['an unknown model role', (raw) => (raw.models = { coder: 'opus' }), 'models: unknown role coder. Roles are planner, auditor, implementer, reviewer'],
    ['screenshots without a build', (raw) => (raw.features = { screenshots: { enabled: true, dist: 'd', scenarios: 's', ui_paths: ['u'] } }), 'commands.build is required when screenshots are enabled'],
    ['a backend without backend_ready', (raw) => withShots(raw, { backend: 'java -jar s.jar' }), 'features.screenshots.backend_ready is required when backend is set'],
    ['a backend that is not a command', (raw) => withShots(raw, { backend: ['java'], backend_ready: 'localhost:8081' }), 'features.screenshots.backend must be a command'],
    ['a backend_ready that is a URL', (raw) => withShots(raw, { backend: 'x', backend_ready: 'http://localhost:8081/' }), BAD_READY],
    ['a backend_ready with a bad port', (raw) => withShots(raw, { backend: 'x', backend_ready: 'localhost:99999' }), BAD_READY],
    ['backend_ready without a backend', (raw) => withShots(raw, { backend_ready: 'localhost:8081' }), 'features.screenshots.backend_ready and backend_timeout need backend'],
    ['a backend_timeout of zero', (raw) => withShots(raw, { backend: 'x', backend_ready: 'localhost:1', backend_timeout: 0 }), BAD_TIMEOUT],
    ['a backend_timeout as text', (raw) => withShots(raw, { backend: 'x', backend_ready: 'localhost:1', backend_timeout: '60' }), BAD_TIMEOUT],
    ['an entry that is a full URL', (raw) => withShots(raw, { entry: 'https://example.com/' }), BAD_ENTRY],
    ['an entry that is not text', (raw) => withShots(raw, { entry: 3 }), BAD_ENTRY],
    ['an unknown review_manual_pr mode', (raw) => (raw.features = { review_manual_pr: 'always' }), 'features.review_manual_pr must be one of off, command, auto'],
    ['review_manual_pr as a flag', (raw) => (raw.features = { review_manual_pr: true }), 'features.review_manual_pr must be one of off, command, auto'],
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
    expect(env).toContain('CONFIG_PLANS=keep\n');
    expect(env).toContain('CONFIG_REVIEW_MANUAL_PR=command\n');
  });

  it('refuses a value that would break the env file', () => {
    const config = sampleConfig();
    config.commands.verify = 'npm test\nEVIL=1';
    expect(() => configEnv(config)).toThrow('Config value for CONFIG_VERIFY must be one line');
  });
});

describe('agent login', () => {
  it('defaults to Claude Code with an API key', () => {
    const config = parseConfig(JSON.stringify(minimal()));
    expect(config.agent).toMatchObject({ runner: 'claude-code', login: 'api', env: {} });
    expect(configEnv(config)).toContain('CONFIG_AGENT_LOGIN=api\n');
  });

  it('requires the settings a cloud login needs', () => {
    const raw = minimal();
    raw.agent = { login: 'bedrock' };
    expect(validateConfig(raw)).toContain('agent.login_settings.role_to_assume is required for login bedrock');
  });

  it('exports login settings and known provider variables', () => {
    const raw = minimal();
    raw.agent = { login: 'bedrock', login_settings: { role_to_assume: 'arn:aws:iam::1:role/r' }, env: { AWS_REGION: 'us-west-2' } };
    const env = configEnv(parseConfig(JSON.stringify(raw)));
    expect(env).toContain('CONFIG_LOGIN_ROLE_TO_ASSUME=arn:aws:iam::1:role/r\n');
    expect(env).toContain('\nAWS_REGION=us-west-2\n');
  });

  it.each([
    ['an unknown runner', { runner: 'other-tool' }, 'agent.runner must be one of claude-code'],
    ['an unknown login', { login: 'password' }, 'agent.login must be one of api, oauth, federation, bedrock, vertex, foundry'],
    ['an unknown setting', { login_settings: { token: 'x' } }, 'agent.login_settings: unknown setting token'],
  ])('rejects %s', (_, agent, message) => {
    const raw = minimal();
    raw.agent = agent;
    expect(validateConfig(raw)).toContain(message);
  });

  it('refuses variables outside the provider list', () => {
    const raw = minimal();
    raw.agent = { env: { PATH: '/tmp' } };
    expect(validateConfig(raw).join('\n')).toContain('agent.env: PATH is not a supported variable');
  });
});
