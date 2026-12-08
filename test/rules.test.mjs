import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  classifyRisk,
  declaredCorePaths,
  harnessGuardMessage,
  matchesAny,
  maxRisk,
  protectedChanges,
  undeclaredCorePaths,
} from '../payload/.agent/scripts/lib/rules.mjs';
import { sampleConfig } from './fixture.mjs';

const config = sampleConfig();
const corePaths = config.core_paths;
const rules = { medium_paths: config.medium_paths, high_paths: config.high_paths };
const risk = (files) => classifyRisk(files, { corePaths, rules, modules: config.modules }).level;

describe('path rules', () => {
  it('matches globs', () => {
    expect(matchesAny('packages/web/ARCHITECTURE.md', ['packages/*/ARCHITECTURE.md'])).toBe(true);
    expect(matchesAny('packages/core/src/model/a/b.ts', ['packages/core/src/model/**'])).toBe(true);
    expect(matchesAny('packages/core/src/rng.ts', ['packages/core/src/model/**'])).toBe(false);
    expect(matchesAny('a.test.ts', ['**/*.test.*'])).toBe(true);
    expect(matchesAny('src/deep/a.test.ts', ['**/*.test.*'])).toBe(true);
  });

  it('protects the harness but allows plans', () => {
    const files = ['.github/workflows/agent-ci.yml', '.claude/skills/a.md', '.agent/scripts/a.mjs', 'CLAUDE.md', '.agent/plans/issue-1/brief.md', 'docs/a.md'];
    expect(protectedChanges(files)).toEqual(files.slice(0, 4));
  });

  it('catches a committed .agent/node_modules link and says how to remove it', () => {
    const changed = protectedChanges(['.agent/node_modules', 'src/a.ts']);
    expect(changed).toEqual(['.agent/node_modules']);
    const message = harnessGuardMessage(changed);
    expect(message).toContain('  .agent/node_modules');
    expect(message).toContain('git rm --cached .agent/node_modules');
    expect(harnessGuardMessage(['CLAUDE.md'])).not.toContain('git rm');
  });

  it('finds undeclared core paths', () => {
    const brief = '## Core paths\n- `docs/architecture.md`\n\n## Other\n- `packages/core/src/index.ts`\n';
    const declared = declaredCorePaths(brief);
    expect(declared).toEqual(['docs/architecture.md']);
    expect(undeclaredCorePaths(['docs/architecture.md', 'packages/core/src/index.ts', 'packages/web/src/a.ts'], corePaths, declared))
      .toEqual(['packages/core/src/index.ts']);
  });

  it('counts a test file as declared when the file it tests is declared', () => {
    const files = ['packages/core/src/model/state.test.ts', 'packages/core/src/model/stats.test.ts', 'packages/core/src/model/state.ts'];
    expect(undeclaredCorePaths(files, corePaths, ['packages/core/src/model/state.ts']))
      .toEqual(['packages/core/src/model/stats.test.ts']);
  });

  it('reads core paths folded in a details block at the end of the brief', () => {
    const brief = '## Rejected alternatives\n- `not/a/path`\n\n<details><summary>Core paths</summary>\n\n## Core paths\n- `docs/architecture.md`\n- `packages/core/src/index.ts`\n\n</details>\n';
    expect(declaredCorePaths(brief)).toEqual(['docs/architecture.md', 'packages/core/src/index.ts']);
  });

  it('reads core paths from the brief template layout', () => {
    const template = readFileSync('payload/.agent/brief-template.md', 'utf8');
    expect(declaredCorePaths(template)).toEqual(['path']);
  });
});

describe('risk rules', () => {
  it('rates a small single-module change low', () => {
    expect(risk(['packages/web/src/render.ts', '.agent/plans/issue-1/brief.md'])).toBe('low');
  });

  it('never rates a core-path change low', () => {
    for (const file of corePaths.map((glob) => glob.replace('**', 'x.ts').replace('*', 'web'))) {
      expect(risk([file])).not.toBe('low');
    }
  });

  it('raises for several modules, dependencies, the data model and the harness', () => {
    expect(risk(['packages/web/src/a.ts', 'packages/content/src/a.ts'])).toBe('medium');
    expect(risk(['package-lock.json'])).toBe('medium');
    expect(risk(['.github/workflows/agent-ci.yml'])).toBe('high');
  });

  it('counts modules by their configured paths, wherever they live', () => {
    const modules = [
      { name: 'root', path: '.' },
      { name: 'lib', path: 'lib' },
      { name: 'server', path: 'server' },
      { name: 'server-api', path: 'server/api' },
    ];
    const rootRisk = (files) => classifyRisk(files, { corePaths: [], rules: {}, modules }).level;
    expect(rootRisk(['lib/src/a.ts', 'server/src/b.ts'])).toBe('medium');
    expect(rootRisk(['lib/src/a.ts', 'lib/test/a.test.ts'])).toBe('low');
    // Whole path segments only: lib-extra is not inside lib, so it falls to the root module.
    expect(rootRisk(['lib/a.ts', 'lib-extra/a.ts'])).toBe('medium');
    // The innermost module wins, so these are two modules.
    expect(rootRisk(['server/src/a.ts', 'server/api/b.ts'])).toBe('medium');
    expect(rootRisk(['server/api/a.ts', 'server/api/b.ts'])).toBe('low');

    const noRoot = (files) => classifyRisk(files, { corePaths: [], rules: {}, modules: modules.slice(1) }).level;
    // Files outside every module don't count.
    expect(noRoot(['lib/a.ts', 'lib-extra/a.ts', 'README.md'])).toBe('low');
  });

  it('leaves a high rating for model and schema changes to the planner', () => {
    // A path cannot tell an added field from a breaking one, so the script stops at medium.
    expect(risk(['packages/core/src/model/state.ts'])).toBe('medium');
    expect(risk(['packages/content/src/schema.ts'])).toBe('medium');
  });

  it('keeps the higher rating', () => {
    expect(maxRisk('low', 'medium')).toBe('medium');
    expect(maxRisk('high', 'medium')).toBe('high');
  });
});

describe('use case files', () => {
  it('do not raise risk on their own', () => {
    expect(risk(['packages/web/USE_CASES.md', 'packages/web/src/style.css', 'packages/web/screenshots.json'])).toBe('low');
  });

  it('leave architecture files at medium or above', () => {
    expect(risk(['packages/web/ARCHITECTURE.md'])).toBe('medium');
  });
});
