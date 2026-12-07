// Checks .agent/config.yml and that the files it names exist.
// Usage: node .agent/scripts/check-config.mjs [path/to/config.yml]
import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { AGENT_ROOT, normalizeConfig, validateConfig } from './lib/config.mjs';
import { join } from 'node:path';

const file = process.argv[2] ?? join(AGENT_ROOT, 'config.yml');
if (!existsSync(file)) {
  console.error(`${file} does not exist. Run /specwright:harness-configure to write it.`);
  process.exit(1);
}
let raw;
try {
  raw = parse(readFileSync(file, 'utf8'));
} catch (error) {
  console.error(`${file} is not valid YAML: ${error.message}`);
  process.exit(1);
}
const errors = validateConfig(raw);
if (errors.length === 0) {
  const config = normalizeConfig(raw);
  const paths = [
    ['spec.architecture', config.spec.architecture],
    ...config.modules.flatMap((module) => [
      [`module ${module.name} path`, module.path],
      [`module ${module.name} use_cases`, module.use_cases],
      ...(module.architecture ? [[`module ${module.name} architecture`, module.architecture]] : []),
    ]),
    ...Object.entries(config.rules).filter(([, path]) => path).map(([key, path]) => [`rules.${key}`, path]),
    ...(config.features.screenshots.enabled ? [['features.screenshots.scenarios', config.features.screenshots.scenarios]] : []),
  ];
  for (const [label, path] of paths) {
    if (!existsSync(path)) errors.push(`${label}: ${path} does not exist`);
  }
}
if (errors.length > 0) {
  console.error(`${file} has problems:\n- ${errors.join('\n- ')}`);
  process.exit(1);
}
console.log(`${file} is valid.`);
