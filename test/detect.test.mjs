import { describe, expect, it } from 'vitest';
import { validateConfig } from '../payload/.agent/scripts/lib/config.mjs';
import { detect, workspaceDirs } from '../scripts/lib/detect.mjs';

const repo = (files) => ({ list: Object.keys(files), read: (path) => files[path] });

describe('detect', () => {
  it('drafts a valid config for an npm workspace', () => {
    const { list, read } = repo({
      'package.json': JSON.stringify({ workspaces: ['packages/*'], scripts: { verify: 'x', build: 'y' } }),
      'package-lock.json': '{}',
      'packages/core/package.json': '{}',
      'packages/core/src/index.ts': '',
      'packages/core/src/model/state.ts': '',
      'packages/core/ARCHITECTURE.md': '',
      'packages/web/package.json': '{}',
      'packages/web/vite.config.ts': '',
      'docs/architecture.md': '',
    });
    const { config, notes } = detect(list, read, { owner: 'alice' });
    expect(validateConfig(config)).toEqual([]);
    expect(config.commands).toEqual({ setup: 'npm ci', verify: 'npm run verify', build: 'npm run build' });
    expect(config.modules.map((module) => [module.name, module.path])).toEqual([['core', 'packages/core'], ['web', 'packages/web']]);
    expect(config.modules[0].architecture).toBe('packages/core/ARCHITECTURE.md');
    expect(config.core_paths).toEqual(['docs/architecture.md', 'packages/core/ARCHITECTURE.md', 'packages/core/src/index.ts', 'packages/core/src/model/**']);
    expect(config.medium_paths).toContain('package-lock.json');
    expect(notes.join('\n')).toContain('ask whether to turn on screenshots');
    expect(notes.join('\n')).toContain('Module dependencies were not detected');
  });

  it('builds a verify command from the scripts a repo has', () => {
    const { list, read } = repo({ 'package.json': JSON.stringify({ scripts: { lint: 'a', test: 'b' } }), 'pnpm-lock.yaml': '' });
    const { config } = detect(list, read);
    expect(config.commands).toMatchObject({ setup: 'pnpm install --frozen-lockfile', verify: 'pnpm lint && pnpm test' });
    expect(config.modules).toEqual([{ name: 'app', path: '.', use_cases: 'docs/USE_CASES.md', depends_on: [] }]);
  });

  it('drafts a Go repo and asks for what it cannot see', () => {
    const { list, read } = repo({ 'go.mod': '', 'main.go': '', 'internal/models/user.go': '' });
    const { config, notes } = detect(list, read);
    expect(config.commands.verify).toBe('go test ./...');
    expect(config.spec.tests).toEqual(['**/*_test.go']);
    expect(config.core_paths).toEqual(['docs/architecture.md', 'main.go', 'internal/models/**']);
    expect(notes.join('\n')).toContain('No root architecture doc');
  });

  it('asks for every command when no manifest is found', () => {
    const { config, notes } = detect(['README.md'], () => '');
    expect(config.commands.verify).toBe('');
    expect(notes[0]).toContain('No package manifest found');
  });

  it('reads Cargo and pnpm workspace members', () => {
    const files = {
      'Cargo.toml': '[workspace]\nmembers = ["crates/a", "crates/b"]\n',
      'crates/a/Cargo.toml': '',
      'crates/b/Cargo.toml': '',
      'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n",
      'apps/site/package.json': '{}',
    };
    expect(workspaceDirs(Object.keys(files), (path) => files[path])).toEqual(['apps/site', 'crates/a', 'crates/b']);
  });
});
