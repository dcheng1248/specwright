// Prints a draft config for a repo as JSON, with notes on what the owner must confirm.
// Usage: node scripts/detect.mjs [--repo <path>] [--owner <login>] [--default-branch <name>]
// Without --owner or --default-branch, they are looked up with gh.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { option } from './lib/files.mjs';
import { detect } from './lib/detect.mjs';

const repo = resolve(option('repo', '.'));
const run = (command, args) => {
  try {
    return execFileSync(command, args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
};
const files = run('git', ['ls-files']).split('\n').filter(Boolean);
const owner = option('owner') ?? (run('gh', ['api', 'user', '--jq', '.login']) || undefined);
const defaultBranch = option('default-branch') ?? (run('gh', ['repo', 'view', '--json', 'defaultBranchRef', '--jq', '.defaultBranchRef.name']) || undefined);
console.log(JSON.stringify(detect(files, (path) => readFileSync(join(repo, path), 'utf8'), { owner, defaultBranch }), null, 2));
