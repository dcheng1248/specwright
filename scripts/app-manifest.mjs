// Writes a page that creates the pipeline's GitHub App from a manifest, and prints its path.
// Usage: node scripts/app-manifest.mjs --repo <owner/name> [--name <App name>] [--out <file>]
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { appManifest, manifestPage } from './lib/app.mjs';
import { option } from './lib/files.mjs';

const repo = option('repo');
if (!repo || !repo.includes('/')) {
  console.error('Pass --repo owner/name.');
  process.exit(1);
}
const [owner, name] = repo.split('/');
const type = execFileSync('gh', ['api', `users/${owner}`, '--jq', '.type'], { encoding: 'utf8' }).trim();
const appName = option('name', `${name} agents`.slice(0, 34));
const out = resolve(option('out', join(tmpdir(), `specwright-app-${name}.html`)));
writeFileSync(out, manifestPage({ manifest: appManifest({ repo, name: appName }), org: type === 'Organization' ? owner : null }));
console.log(out);
