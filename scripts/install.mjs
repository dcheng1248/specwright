// Copies the payload into a repo and writes .agent/harness.lock.
// Usage: node scripts/install.mjs --repo <path> [--payload <dir>] [--version <x.y.z>]
// Stops without writing anything if the repo already has a harness or a file would be overwritten.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PAYLOAD, option, pluginVersion, readPaths, readTree, writeFile } from './lib/files.mjs';
import { LOCK_PATH, lockText, makeLock, planInstall } from './lib/sync.mjs';

const repo = resolve(option('repo', '.'));
const payload = readTree(resolve(option('payload', PAYLOAD)));
const version = option('version', pluginVersion());

if (existsSync(join(repo, LOCK_PATH))) {
  console.error(`${LOCK_PATH} exists, so the harness is already installed. Use the upgrade skill instead.`);
  process.exit(1);
}
const { writes, clashes } = planInstall(payload, readPaths(repo, Object.keys(payload)));
if (clashes.length > 0) {
  console.error(`These files already exist and differ from the harness. Move or rename them, then retry:\n${clashes.map((path) => `- ${path}`).join('\n')}`);
  process.exit(1);
}
for (const [path, content] of Object.entries(writes)) writeFile(repo, path, content);
writeFile(repo, LOCK_PATH, lockText(makeLock(version, payload)));
console.log(`Installed specwright ${version}: ${Object.keys(payload).length} files and ${LOCK_PATH}.`);
