// File system helpers for install and upgrade.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const PAYLOAD = join(PLUGIN_ROOT, 'payload');
export const pluginVersion = () => JSON.parse(readFileSync(join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json'), 'utf8')).version;

const SKIP = new Set(['node_modules', '.git']);

/** Every file under dir, as { 'a/b.md': content }, with forward slashes. */
export function readTree(dir) {
  const files = {};
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (SKIP.has(entry.name)) continue;
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else files[relative(dir, path).split(sep).join('/')] = readFileSync(path, 'utf8');
    }
  };
  walk(dir);
  return files;
}

/** The given repo-relative paths that exist under root, with their content. */
export function readPaths(root, paths) {
  return Object.fromEntries(paths.filter((path) => existsSync(join(root, path))).map((path) => [path, readFileSync(join(root, path), 'utf8')]));
}

export function writeFile(root, path, content) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

/** Three-way merge with git merge-file: changes from base to next are applied to current. */
export function gitMerge(current, base, next) {
  const dir = mkdtempSync(join(tmpdir(), 'specwright-merge-'));
  try {
    for (const [name, content] of Object.entries({ current, base, next })) writeFileSync(join(dir, name), content);
    try {
      const content = execFileSync('git', ['merge-file', '-p', '-L', 'yours', '-L', 'installed version', '-L', 'new version', 'current', 'base', 'next'], { cwd: dir, encoding: 'utf8' });
      return { content, conflicts: false };
    } catch (error) {
      // git merge-file exits with the number of conflicts and still prints the merged text.
      if (typeof error.status === 'number' && error.status > 0 && typeof error.stdout === 'string') return { content: error.stdout, conflicts: true };
      throw error;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 ? process.argv[index + 1] : fallback;
}
