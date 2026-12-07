// End-to-end runs of the real scripts against small sample repos: install, detect, configure the way the
// configure skill would, check, generate CODEOWNERS, and upgrade.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

// Each test runs several real scripts.
vi.setConfig({ testTimeout: 60_000 });
import { stringify } from 'yaml';

const ROOT = resolve('.');
const temps = [];
afterAll(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function makeRepo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'specwright-sample-'));
  temps.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'start');
  return dir;
}

const run = (dir, command, args) => {
  try {
    return { code: 0, out: execFileSync(command, args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }) };
  } catch (error) {
    return { code: error.status, out: `${error.stdout}${error.stderr}` };
  }
};
const plugin = (dir, script, args = []) => run(dir, 'node', [join(ROOT, 'scripts', script), ...args]);
const harness = (dir, script, args = []) => run(dir, 'node', [join('.agent', 'scripts', script), ...args]);

/** Installs, links the harness's dependencies instead of installing them, and writes the config. */
function install(dir) {
  expect(plugin(dir, 'install.mjs', ['--repo', dir, '--version', '0.0.1']).code).toBe(0);
  symlinkSync(join(ROOT, 'node_modules'), join(dir, '.agent', 'node_modules'), 'junction');
}

const detected = (dir) => JSON.parse(plugin(dir, 'detect.mjs', ['--repo', dir, '--owner', 'alice', '--default-branch', 'main']).out);
const writeConfig = (dir, config) => writeFileSync(join(dir, '.agent', 'config.yml'), stringify(config));
const useCases = (name, rows) => `# ${name} use cases\n\n| ID | Use case | Status |\n|---|---|---|\n${rows.map((row) => `| ${row.join(' | ')} |`).join('\n')}\n`;

describe('sample: single Node package', () => {
  const dir = makeRepo({
    'package.json': JSON.stringify({ name: 'shop', scripts: { test: 'node --test' } }),
    'package-lock.json': '{}',
    'src/index.js': 'export const add = (a, b) => a + b;\n',
    'src/cart.test.js': "// UC-APP-001: adding an item\n",
  });

  it('installs, configures and passes every check', () => {
    install(dir);
    const { config, notes } = detected(dir);
    expect(config.commands).toEqual({ setup: 'npm ci', verify: 'npm run test', build: '' });
    expect(config.modules).toEqual([{ name: 'app', path: '.', use_cases: 'docs/USE_CASES.md', depends_on: [] }]);
    expect(notes.join('\n')).toContain('No root architecture doc');

    config.owners = ['alice'];
    writeConfig(dir, config);
    expect(harness(dir, 'check-config.mjs').out).toContain('docs/architecture.md does not exist');

    mkdirSync(join(dir, 'docs'), { recursive: true });
    writeFileSync(join(dir, 'docs/architecture.md'), '# Architecture\n');
    writeFileSync(join(dir, 'docs/USE_CASES.md'), useCases('app', [['UC-APP-001', 'Add an item to the cart', 'implemented'], ['UC-APP-002', 'Remove an item', 'untested']]));
    expect(harness(dir, 'check-config.mjs').code).toBe(0);
    const ids = harness(dir, 'check-ids.mjs');
    expect(ids.code).toBe(0);
    expect(ids.out).toContain('Untested use cases (1): UC-APP-002');

    expect(harness(dir, 'codeowners.mjs', ['write']).code).toBe(0);
    const owners = readFileSync(join(dir, '.github/CODEOWNERS'), 'utf8');
    expect(owners).toContain('/src/index.js @alice');
    expect(harness(dir, 'codeowners.mjs', ['check']).code).toBe(0);
  });

  it('upgrades to the same version without touching anything', () => {
    const result = plugin(dir, 'upgrade.mjs', ['--repo', dir, '--base', join(ROOT, 'payload'), '--version', '0.0.2']);
    expect(result.code).toBe(0);
    expect(result.out).toContain('No harness files changed.');
  });
});

describe('sample: Python project', () => {
  const dir = makeRepo({
    'pyproject.toml': '[project]\nname = "billing"\n',
    'billing/__init__.py': '',
    'billing/models/invoice.py': 'class Invoice: ...\n',
    'tests/test_invoice.py': 'def test_total():  # REQ-BILL-001\n    pass\n',
    'ARCHITECTURE.md': '# Architecture\n',
  });

  it('accepts a custom ID pattern and module code', () => {
    install(dir);
    const { config, notes } = detected(dir);
    expect(config.commands.verify).toBe('pytest');
    expect(config.spec.architecture).toBe('ARCHITECTURE.md');
    expect(config.core_paths).toContain('billing/models/**');
    expect(notes.join('\n')).toContain('Python setup varies');

    config.spec.id_pattern = 'REQ-{MODULE}-{NNN}';
    config.modules[0] = { ...config.modules[0], name: 'billing', code: 'BILL', use_cases: 'docs/requirements.md' };
    writeConfig(dir, config);
    mkdirSync(join(dir, 'docs'), { recursive: true });
    writeFileSync(join(dir, 'docs/requirements.md'), useCases('billing', [['REQ-BILL-001', 'Invoice total', 'implemented']]));
    expect(harness(dir, 'check-config.mjs').code).toBe(0);
    expect(harness(dir, 'check-ids.mjs').code).toBe(0);

    writeFileSync(join(dir, 'tests/test_invoice.py'), 'def test_total():\n    pass\n');
    expect(harness(dir, 'check-ids.mjs').out).toContain('REQ-BILL-001 is implemented but no test references it');
  });
});

describe('sample: repo with its own CODEOWNERS and CI', () => {
  const dir = makeRepo({
    'package.json': JSON.stringify({ workspaces: ['packages/*'], scripts: { verify: 'echo ok' } }),
    'packages/api/package.json': '{}',
    'packages/api/src/index.ts': '',
    'packages/web/package.json': '{}',
    'docs/architecture.md': '# Architecture\n',
    '.github/CODEOWNERS': '* @alice\n/packages/api/ @api-team-lead\n',
    '.github/workflows/ci.yml': 'name: CI\n',
  });

  it('keeps the repo\'s own files and flags owners the block replaces', () => {
    install(dir);
    expect(readFileSync(join(dir, '.github/workflows/ci.yml'), 'utf8')).toBe('name: CI\n');
    expect(existsSync(join(dir, '.github/workflows/agent-ci.yml'))).toBe(true);

    const { config } = detected(dir);
    config.owners = ['alice'];
    config.modules = config.modules.map((module) => ({ ...module, use_cases: `${module.path}/USE_CASES.md` }));
    config.modules.find((module) => module.name === 'web').depends_on = ['api'];
    config.modules.find((module) => module.name === 'api').owners = ['bob'];
    writeConfig(dir, config);
    for (const module of config.modules) writeFileSync(join(dir, module.use_cases), useCases(module.name, []));
    expect(harness(dir, 'check-config.mjs').code).toBe(0);

    const print = harness(dir, 'codeowners.mjs', ['print']).out;
    expect(print).toContain('Replaces owners of /packages/api/src/index.ts: line 2 gave @api-team-lead, the block gives @bob.');
    harness(dir, 'codeowners.mjs', ['write']);
    const owners = readFileSync(join(dir, '.github/CODEOWNERS'), 'utf8');
    expect(owners.startsWith('* @alice\n/packages/api/ @api-team-lead\n\n# BEGIN specwright')).toBe(true);
  });

  it('merges a local edit to a harness file during an upgrade', () => {
    const next = mkdtempSync(join(tmpdir(), 'specwright-next-'));
    temps.push(next);
    cpSync(join(ROOT, 'payload'), next, { recursive: true, filter: (path) => !path.includes('node_modules') });
    const doc = 'docs/harness/operations.md';
    writeFileSync(join(next, doc), `${readFileSync(join(next, doc), 'utf8')}\nA new section from upstream.\n`);
    writeFileSync(join(dir, doc), `Our team note.\n\n${readFileSync(join(dir, doc), 'utf8')}`);

    const result = plugin(dir, 'upgrade.mjs', ['--repo', dir, '--base', join(ROOT, 'payload'), '--payload', next, '--version', '0.0.2']);
    expect(result.out).toContain(`\`${doc}\`: merged with your changes`);
    const merged = readFileSync(join(dir, doc), 'utf8');
    expect(merged.startsWith('Our team note.')).toBe(true);
    expect(merged).toContain('A new section from upstream.');
  });
});
