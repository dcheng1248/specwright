// Upgrades the harness in a repo to the payload of this plugin (or --payload), keeping the repo's own edits.
// Usage: node scripts/upgrade.mjs --repo <path> --base <installed version's payload dir, or "none"> [--payload <dir>] [--version <x.y.z>]
// Prints a Markdown report. Exit code 2 means some files need a person (conflicts or reviews).
import { readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PAYLOAD, gitMerge, option, pluginVersion, readPaths, readTree, writeFile } from './lib/files.mjs';
import { LOCK_PATH, describeActions, lockText, makeLock, needsPerson, planUpgrade } from './lib/sync.mjs';

const repo = resolve(option('repo', '.'));
const next = readTree(resolve(option('payload', PAYLOAD)));
const version = option('version', pluginVersion());
const baseDir = option('base');
if (!baseDir) {
  console.error('Pass --base with the installed version\'s payload folder, or --base none if it cannot be fetched.');
  process.exit(1);
}
const lock = JSON.parse(readFileSync(join(repo, LOCK_PATH), 'utf8'));
const base = baseDir === 'none' ? null : readTree(resolve(baseDir));
const current = readPaths(repo, [...new Set([...Object.keys(lock.files), ...Object.keys(next)])]);

const actions = planUpgrade({ lock, current, base, next, merge: gitMerge });
for (const action of actions) {
  if (['update', 'merge', 'conflict', 'add', 'restore'].includes(action.type)) writeFile(repo, action.path, action.content);
  else if (['review', 'add-clash'].includes(action.type)) writeFile(repo, `${action.path}.specwright-new`, action.content);
  else if (action.type === 'delete') rmSync(join(repo, action.path));
}
writeFile(repo, LOCK_PATH, lockText(makeLock(version, next, lock.source)));

console.log(`## Upgrade from ${lock.version} to ${version}\n`);
console.log(actions.length ? describeActions(actions).join('\n') : 'No harness files changed.');
if (!base) console.log('\nThe installed version could not be fetched, so files you changed were not merged.');
process.exit(needsPerson(actions).length > 0 ? 2 : 0);
