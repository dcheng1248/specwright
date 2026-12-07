// Turns the code GitHub returns after creating the App into repo secrets APP_ID and APP_PRIVATE_KEY.
// The private key goes straight from GitHub to the secret and is never printed or saved.
// Usage: node scripts/app-from-code.mjs --repo <owner/name> --code <code>
import { execFileSync } from 'node:child_process';
import { option } from './lib/files.mjs';

const repo = option('repo');
const code = option('code');
if (!repo || !/^[A-Za-z0-9_-]+$/.test(code ?? '')) {
  console.error('Pass --repo owner/name and --code with the code from the address bar.');
  process.exit(1);
}
const app = JSON.parse(execFileSync('gh', ['api', '-X', 'POST', `/app-manifests/${code}/conversions`], { encoding: 'utf8' }));
execFileSync('gh', ['secret', 'set', 'APP_ID', '--repo', repo, '--body', String(app.id)], { stdio: ['ignore', 'ignore', 'inherit'] });
execFileSync('gh', ['secret', 'set', 'APP_PRIVATE_KEY', '--repo', repo], { input: app.pem, stdio: ['pipe', 'ignore', 'inherit'] });
console.log(JSON.stringify({ id: app.id, slug: app.slug, install_url: `${app.html_url}/installations/new` }));
