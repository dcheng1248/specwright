// Keeps the pipeline's block in .github/CODEOWNERS in step with .agent/config.yml.
// Usage: node .agent/scripts/codeowners.mjs print|check|write
//   print: show the file as it would be, and any owners the block replaces. Changes nothing.
//   check: fail if the file's block is out of date (CI runs this).
//   write: write the file.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { codeownersBlock, mergeCodeowners, replacedOwners, splitCodeowners } from './lib/owners.mjs';

const FILE = '.github/CODEOWNERS';
const mode = process.argv[2] ?? 'print';
const existing = existsSync(FILE) ? readFileSync(FILE, 'utf8') : '';
const block = codeownersBlock(loadConfig());
const merged = mergeCodeowners(existing, block);

if (mode === 'check') {
  if (splitCodeowners(existing).block !== block) {
    console.error(`${FILE} is out of date with .agent/config.yml. Run: node .agent/scripts/codeowners.mjs write`);
    process.exit(1);
  }
  console.log(`${FILE} matches the config.`);
} else if (mode === 'write') {
  mkdirSync('.github', { recursive: true });
  writeFileSync(FILE, merged);
  console.log(`Wrote ${FILE}.`);
} else if (mode === 'print') {
  console.log(merged);
  const replaced = replacedOwners(splitCodeowners(existing).own, block);
  for (const item of replaced) {
    console.log(`Replaces owners of ${item.pattern}: line ${item.line} gave ${item.before.join(' ') || 'no one'}, the block gives ${item.after.join(' ') || 'no one'}.`);
  }
} else {
  console.error('Usage: node .agent/scripts/codeowners.mjs print|check|write');
  process.exit(1);
}
