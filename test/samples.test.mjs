// End-to-end runs of the real scripts against small sample repos: install, detect, configure the way the
// configure skill would, check, generate CODEOWNERS, and upgrade.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';

// Each test runs several real scripts.
vi.setConfig({ testTimeout: 60_000 });
import { stringify } from 'yaml';
import { otherPlanIssues } from '../payload/.agent/scripts/lib/plans.mjs';
import { classifyRisk, protectedChanges, riskOptions } from '../payload/.agent/scripts/lib/rules.mjs';
import { sampleConfig } from './fixture.mjs';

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

describe('sample: preparing an agent branch', () => {
  // The repo as GitHub has it, with the 0.1.2 .gitignore whose `node_modules/` does not match a link.
  const start = makeRepo({ 'src/index.js': 'export const one = 1;\n' });
  expect(plugin(start, 'install.mjs', ['--repo', start, '--version', '0.0.1']).code).toBe(0);
  writeFileSync(join(start, '.agent', '.gitignore'), 'node_modules/\n');
  execFileSync('git', ['add', '-A'], { cwd: start, stdio: 'pipe' });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'harness'], { cwd: start, stdio: 'pipe' });
  const origin = mkdtempSync(join(tmpdir(), 'specwright-origin-'));
  temps.push(origin);
  execFileSync('git', ['clone', '-q', '--bare', start, origin], { stdio: 'pipe' });
  const harnessCopy = mkdtempSync(join(tmpdir(), 'specwright-harness-'));
  temps.push(harnessCopy);
  mkdirSync(join(harnessCopy, 'node_modules'));

  /** A fresh checkout of the default branch, as a workflow run starts with. */
  function checkout() {
    const dir = mkdtempSync(join(tmpdir(), 'specwright-run-'));
    temps.push(dir);
    execFileSync('git', ['clone', '-q', origin, dir], { stdio: 'pipe' });
    const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim();
    git('config', 'user.name', 't');
    git('config', 'user.email', 't@t');
    return { dir, git };
  }
  const prepare = (dir, issue, target = 'main', plans = 'keep') => {
    const env = { ...process.env, ISSUE: String(issue), HARNESS: harnessCopy, CONFIG_TARGET_BRANCH: target, DEFAULT_BRANCH: 'main', CONFIG_PLANS: plans };
    delete env.GITHUB_OUTPUT;
    try {
      return { code: 0, out: execFileSync('node', [join(ROOT, 'payload/.agent/scripts/prepare-branch.mjs')], { cwd: dir, env, encoding: 'utf8', stdio: 'pipe' }) };
    } catch (error) {
      return { code: error.status, out: `${error.stdout}${error.stderr}` };
    }
  };
  /** Pushes agent/issue-<N> with one commit made by `change`, which gets the checkout's git. */
  function pushBranch(issue, change) {
    const { dir, git } = checkout();
    git('switch', '-q', '-c', `agent/issue-${issue}`);
    change(git, dir);
    git('commit', '-q', '-m', 'agent work');
    git('push', '-q', 'origin', `agent/issue-${issue}`);
  }
  /** What an agent run does after prepare branch: write its files and commit everything. */
  const agentCommits = (git, dir, issue) => {
    mkdirSync(join(dir, `.agent/plans/issue-${issue}`), { recursive: true });
    writeFileSync(join(dir, `.agent/plans/issue-${issue}/brief.md`), '# Brief\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'docs(plan): plan');
  };

  it('links .agent/node_modules on a new branch without ever committing it', () => {
    const { dir, git } = checkout();
    const result = prepare(dir, 1);
    expect(result.code, result.out).toBe(0);
    expect(git('branch', '--show-current')).toBe('agent/issue-1');
    expect(lstatSync(join(dir, '.agent/node_modules')).isSymbolicLink()).toBe(true);
    agentCommits(git, dir, 1);
    expect(git('show', '--name-only', '--format=', 'HEAD')).toBe('.agent/plans/issue-1/brief.md');
  });

  it('removes a link an earlier run committed, then passes the harness check', () => {
    pushBranch(2, (git, dir) => {
      // A link is stored as a blob holding its target, with mode 120000.
      writeFileSync(join(dir, 'link-target'), '/home/runner/work/_temp/harness/node_modules');
      const blob = git('hash-object', '-w', 'link-target');
      git('update-index', '--add', '--cacheinfo', `120000,${blob},.agent/node_modules`);
    });
    const { dir, git } = checkout();
    const result = prepare(dir, 2);
    expect(result.code, result.out).toBe(0);
    expect(git('ls-files', '--', '.agent/node_modules')).toBe('');
    expect(git('log', '-1', '--format=%s')).toContain('stop tracking the .agent/node_modules link');
    expect(lstatSync(join(dir, '.agent/node_modules')).isSymbolicLink()).toBe(true);
    agentCommits(git, dir, 2);
    expect(git('ls-files', '--', '.agent/node_modules')).toBe('');
    expect(git('diff', '--name-only', 'origin/main', 'HEAD', '--', '.agent')).toBe('.agent/plans/issue-2/brief.md');
  });

  it('names the issue branch and the files when the branch changed the harness', () => {
    pushBranch(3, (git, dir) => {
      writeFileSync(join(dir, 'CLAUDE.md'), 'Changed by the agent.\n');
      git('add', 'CLAUDE.md');
    });
    const result = prepare(checkout().dir, 3);
    expect(result.code).toBe(1);
    expect(result.out).toContain('The harness on agent/issue-3 differs from main in:%0A  CLAUDE.md');
    expect(result.out).toContain('Remove these changes from agent/issue-3');
    expect(result.out).not.toContain('Merge main into');
  });

  it('names the target branch when it, not the issue branch, differs from the default branch', () => {
    const { dir, git } = checkout();
    git('switch', '-q', '-c', 'develop');
    writeFileSync(join(dir, '.agent/config.example.yml'), 'old: true\n');
    git('commit', '-q', '-am', 'old harness');
    git('push', '-q', 'origin', 'develop');
    const result = prepare(checkout().dir, 4, 'develop');
    expect(result.code).toBe(1);
    expect(result.out).toContain('The harness on develop differs from main in:%0A  .agent/config.example.yml');
    expect(result.out).toContain('Merge main into develop');
  });

  it('stops when the target branch does not exist', () => {
    const result = prepare(checkout().dir, 5, 'missing');
    expect(result.code).toBe(1);
    expect(result.out).toContain('The target branch missing in .agent/config.yml does not exist.');
  });

  it('ignores .agent-run/, and untracks it when an earlier run committed it', () => {
    pushBranch(6, (git, dir) => {
      mkdirSync(join(dir, '.agent-run'));
      writeFileSync(join(dir, '.agent-run/context.md'), '# Context\n');
      git('add', '.agent-run');
    });
    const { dir, git } = checkout();
    const result = prepare(dir, 6);
    expect(result.code, result.out).toBe(0);
    expect(git('ls-files', '--', '.agent-run')).toBe('');
    expect(git('log', '-1', '--format=%s')).toBe('chore: stop tracking .agent-run/');

    // What a run writes there next is never committed by `git add -A`.
    mkdirSync(join(dir, '.agent-run/screenshots/after'), { recursive: true });
    writeFileSync(join(dir, '.agent-run/context.md'), '# New context\n');
    writeFileSync(join(dir, '.agent-run/screenshots/after/home.png'), 'png');
    agentCommits(git, dir, 6);
    expect(git('show', '--name-only', '--format=', 'HEAD')).toBe('.agent/plans/issue-6/brief.md');
    expect(git('ls-files', '--', '.agent-run')).toBe('');
  });

  describe('a branch named agent', () => {
    // Its own origin: a branch named agent can't sit next to the agent/issue-<N> branches of the other tests.
    const blocked = mkdtempSync(join(tmpdir(), 'specwright-blocked-'));
    temps.push(blocked);
    execFileSync('git', ['clone', '-q', '--bare', start, blocked], { stdio: 'pipe' });
    execFileSync('git', ['branch', 'agent', 'main'], { cwd: blocked, stdio: 'pipe' });
    const clone = () => {
      const dir = mkdtempSync(join(tmpdir(), 'specwright-run-'));
      temps.push(dir);
      execFileSync('git', ['clone', '-q', blocked, dir], { stdio: 'pipe' });
      return dir;
    };

    it('stops prepare branch with the fix', () => {
      const dir = clone();
      const result = prepare(dir, 1);
      expect(result.code).toBe(1);
      expect(result.out).toContain('The repo has a branch named agent.');
      expect(result.out).toContain('rename it (for example to agent-main)');
      expect(execFileSync('git', ['branch', '--show-current'], { cwd: dir, encoding: 'utf8' }).trim()).toBe('main');
    });

    it('fails a push with git\'s reason and a hint, without the token', () => {
      const token = 'ghs_s3cretT0ken';
      const github = pathToFileURL(join(ROOT, 'payload/.agent/scripts/lib/github.mjs')).href;
      const script = `import { pushBranch } from '${github}';\ntry { pushBranch('agent/issue-1'); } catch (error) { console.log(error.message); }`;
      // Sends the push meant for GitHub to the local origin instead.
      const env = {
        ...process.env,
        GH_TOKEN: token,
        GITHUB_REPOSITORY: 'o/r',
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: `url.${blocked.replaceAll('\\', '/')}.insteadOf`,
        GIT_CONFIG_VALUE_0: `https://x-access-token:${token}@github.com/o/r.git`,
      };
      const out = execFileSync('node', ['--input-type=module', '-e', script], { cwd: clone(), env, encoding: 'utf8' });
      expect(out).toContain('Could not push agent/issue-1.');
      expect(out).toContain('Hint: A branch name blocks the issue branch, usually a branch named agent.');
      expect(out).toMatch(/'refs\/heads\/agent' exists; cannot create 'refs\/heads\/agent\/issue-1'/);
      expect(out).not.toContain(token);
    });
  });

  describe('plans of merged issues', () => {
    /** Commits plans for these issues to the target branch `merged`, as their merged PRs would have. */
    function mergePlans(issues) {
      const { dir, git } = checkout();
      if (git('ls-remote', '--heads', 'origin', 'merged')) git('switch', '-q', 'merged');
      else git('switch', '-q', '-c', 'merged');
      for (const issue of issues) {
        mkdirSync(join(dir, `.agent/plans/issue-${issue}`), { recursive: true });
        writeFileSync(join(dir, `.agent/plans/issue-${issue}/brief.md`), `# Plan ${issue}\n`);
        writeFileSync(join(dir, `.agent/plans/issue-${issue}/tasks.md`), '### Task 1\n');
      }
      git('add', '-A');
      git('commit', '-q', '-m', `merge ${issues.join(', ')}`);
      git('push', '-q', 'origin', 'merged');
    }
    const plans = (git) => git('ls-tree', '-d', '--name-only', 'HEAD', '--', '.agent/plans/').split('\n').filter(Boolean);
    const branchFiles = (git) => git('diff', '--name-only', 'origin/merged...HEAD').split('\n').filter(Boolean);
    // Issue 20 was planned and merged before, then reopened: its own old plan stays for the new planner.
    mergePlans([7, 8, 20]);

    it('keep changes nothing', () => {
      const { dir, git } = checkout();
      const result = prepare(dir, 20, 'merged', 'keep');
      expect(result.code, result.out).toBe(0);
      expect(git('rev-parse', 'HEAD')).toBe(git('rev-parse', 'origin/merged'));
      expect(plans(git)).toEqual(['.agent/plans/issue-20', '.agent/plans/issue-7', '.agent/plans/issue-8']);
    });

    it('remove_merged removes other issues\' plans in their own commit and keeps the own one', () => {
      const { dir, git } = checkout();
      const result = prepare(dir, 20, 'merged', 'remove_merged');
      expect(result.code, result.out).toBe(0);
      expect(result.out).toContain('Removed the plans of merged issues: #7, #8.');
      expect(git('log', '-1', '--format=%s')).toBe('chore: remove the plans of merged issues #7 and #8');
      expect(git('rev-parse', 'HEAD~1')).toBe(git('rev-parse', 'origin/merged'));
      expect(plans(git)).toEqual(['.agent/plans/issue-20']);
      expect(git('status', '--porcelain')).toBe('');

      // Every guard ignores the deletions: harness guard, risk rating, and the note names them.
      const files = branchFiles(git);
      expect(files).toHaveLength(4);
      expect(protectedChanges(files)).toEqual([]);
      expect(classifyRisk(files, riskOptions(sampleConfig()))).toEqual({ level: 'low', reasons: [] });
      const deleted = git('diff', '--name-only', '--diff-filter=D', 'origin/merged...HEAD').split('\n');
      expect(otherPlanIssues(deleted, 20)).toEqual([7, 8]);
    });

    it('commits nothing when there is nothing to remove', () => {
      const { dir, git } = checkout();
      const result = prepare(dir, 21, 'main', 'remove_merged');
      expect(result.code, result.out).toBe(0);
      expect(result.out).not.toContain('Removed the plans');
      expect(git('rev-parse', 'HEAD')).toBe(git('rev-parse', 'origin/main'));
    });

    it('on an existing branch, removes only plans merged since, and never brings back ones it removed', () => {
      // The plan run: prepare branch, then the planner's commit, pushed.
      const first = checkout();
      expect(prepare(first.dir, 22, 'merged', 'remove_merged').code).toBe(0);
      agentCommits(first.git, first.dir, 22);
      first.git('push', '-q', 'origin', 'agent/issue-22');

      // A resume or fix run with nothing new on the target branch: no commit at all.
      const resume = checkout();
      expect(prepare(resume.dir, 22, 'merged', 'remove_merged').code).toBe(0);
      expect(resume.git('rev-parse', 'HEAD')).toBe(resume.git('rev-parse', 'origin/agent/issue-22'));

      // Another PR merges meanwhile, bringing issue 9's plan: the next run merges it in and removes only that.
      mergePlans([9]);
      const fix = checkout();
      const result = prepare(fix.dir, 22, 'merged', 'remove_merged');
      expect(result.code, result.out).toBe(0);
      expect(fix.git('log', '-1', '--format=%s')).toBe('chore: remove the plan of merged issue #9');
      expect(plans(fix.git)).toEqual(['.agent/plans/issue-22']);
      const added = fix.git('diff', '--name-only', '--diff-filter=A', 'origin/agent/issue-22', 'HEAD', '--', '.agent/plans');
      expect(added).toBe('');
      expect(otherPlanIssues(fix.git('diff', '--name-only', '--diff-filter=D', 'origin/merged...HEAD').split('\n'), 22)).toEqual([7, 8, 9, 20]);
    });
  });
});
