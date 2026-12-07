// Checks use case IDs: every implemented use case has a test, every ID in a test is defined.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { checkIds, untestedIds } from './lib/ids.mjs';
import { matchesAny } from './lib/rules.mjs';

const config = loadConfig();
const read = (files) => files.filter((file) => existsSync(file)).map((file) => readFileSync(file, 'utf8'));
const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);

const useCaseDocs = read(config.modules.map((module) => module.use_cases));
const structuralDocs = read([config.spec.architecture, ...config.modules.map((module) => module.architecture).filter(Boolean)]);
const tests = read(tracked.filter((file) => matchesAny(file, config.spec.tests)));
const options = { idPattern: config.spec.id_pattern };
const errors = checkIds(useCaseDocs, tests, structuralDocs, options);

if (errors.length > 0) {
  console.error(errors.join('\n'));
  process.exit(1);
}
const untested = untestedIds(useCaseDocs, options);
if (untested.length > 0) console.log(`Untested use cases (${untested.length}): ${untested.join(', ')}`);
console.log('Use case IDs are consistent.');
