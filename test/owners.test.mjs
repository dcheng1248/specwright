import { describe, expect, it } from 'vitest';
import { parseConfig } from '../payload/.agent/scripts/lib/config.mjs';
import {
  BEGIN,
  END,
  codeownersBlock,
  corePathOwners,
  mergeCodeowners,
  ownersPatternToRegExp,
  replacedOwners,
  splitCodeowners,
} from '../payload/.agent/scripts/lib/owners.mjs';
import { sampleConfig } from './fixture.mjs';

const twoOwners = () => {
  const config = sampleConfig();
  config.modules.find((module) => module.name === 'core').owners = ['bob'];
  return config;
};

describe('core path owners', () => {
  it('gives a path inside a module to that module', () => {
    expect(corePathOwners('packages/core/src/model/**', twoOwners().modules)).toEqual([
      { pattern: 'packages/core/src/model/**', owners: ['bob'], module: 'core' },
    ]);
  });

  it('splits a glob that spans modules into one line per module', () => {
    const entries = corePathOwners('packages/*/ARCHITECTURE.md', twoOwners().modules);
    expect(entries.map((entry) => [entry.pattern, entry.owners])).toEqual([
      ['packages/core/ARCHITECTURE.md', ['bob']],
      ['packages/content/ARCHITECTURE.md', ['owner']],
      ['packages/web/ARCHITECTURE.md', ['owner']],
    ]);
  });

  it('leaves a path outside every module to the default owners', () => {
    expect(corePathOwners('docs/architecture.md', twoOwners().modules)).toEqual([
      { pattern: 'docs/architecture.md', owners: null, module: null },
    ]);
  });

  it('gives a path to the deepest of nested modules', () => {
    const modules = [
      { name: 'apps', path: 'apps', owners: ['a'] },
      { name: 'web', path: 'apps/web', owners: ['w'] },
    ];
    expect(corePathOwners('apps/web/src/index.ts', modules)).toEqual([{ pattern: 'apps/web/src/index.ts', owners: ['w'], module: 'web' }]);
  });

  it('gives paths to a root module when the repo is one module', () => {
    const config = parseConfig(JSON.stringify({
      version: 1, target_branch: 'main', commands: { verify: 'make' }, owners: ['alice'],
      spec: { architecture: 'A.md', id_pattern: 'UC-{MODULE}-{NNN}', tests: ['t/**'] },
      modules: [{ name: 'app', path: '.', use_cases: 'U.md', owners: ['carol'] }],
    }));
    expect(corePathOwners('src/schema.ts', config.modules)).toEqual([{ pattern: 'src/schema.ts', owners: ['carol'], module: 'app' }]);
  });
});

describe('codeowners block', () => {
  it('lists the harness, plans and every core path with its owners', () => {
    const block = codeownersBlock(twoOwners());
    expect(block.startsWith(`${BEGIN}\n`)).toBe(true);
    expect(block.endsWith(`${END}\n`)).toBe(true);
    expect(block).toContain('\n/.agent/ @owner\n');
    expect(block).toContain('\n/.agent/plans/\n');
    expect(block).toContain('\n/docs/architecture.md @owner\n');
    expect(block).toContain('\n/packages/core/src/model/** @bob\n');
    expect(block).toContain('\n/packages/core/ARCHITECTURE.md @bob\n');
    expect(block).toContain('\n/packages/content/src/schema.ts @owner\n');
  });

  it('is appended after the user\'s own rules and replaced on the next run', () => {
    const first = mergeCodeowners('* @alice\n', `${BEGIN}\nold\n${END}\n`);
    expect(first).toBe(`* @alice\n\n${BEGIN}\nold\n${END}\n`);
    const second = mergeCodeowners(first, `${BEGIN}\nnew\n${END}\n`);
    expect(second).toBe(`* @alice\n\n${BEGIN}\nnew\n${END}\n`);
    expect(splitCodeowners(second)).toEqual({ own: '* @alice\n\n', block: `${BEGIN}\nnew\n${END}\n` });
  });

  it('writes just the block into an empty file', () => {
    expect(mergeCodeowners('', `${BEGIN}\n${END}\n`)).toBe(`${BEGIN}\n${END}\n`);
  });
});

describe('replaced owners', () => {
  it('matches CODEOWNERS patterns like gitignore', () => {
    expect(ownersPatternToRegExp('*').test('a/b/c.ts')).toBe(true);
    expect(ownersPatternToRegExp('*.md').test('docs/a.md')).toBe(true);
    expect(ownersPatternToRegExp('/docs/').test('docs/a/b.md')).toBe(true);
    expect(ownersPatternToRegExp('docs/a.md').test('x/docs/a.md')).toBe(false);
    expect(ownersPatternToRegExp('/packages/core/').test('packages/core/src/model/x')).toBe(true);
  });

  it('reports where the block takes a path from someone the user\'s rules named', () => {
    const own = '* @alice\n/packages/core/ @bob # core team\n';
    const block = `${BEGIN}\n/packages/core/src/model/** @carol\n/docs/architecture.md @alice\n${END}\n`;
    expect(replacedOwners(own, block)).toEqual([
      { pattern: '/packages/core/src/model/**', before: ['@bob'], after: ['@carol'], line: 2 },
    ]);
  });
});
