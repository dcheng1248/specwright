// Reads and checks .agent/config.yml, the one file that describes a repo to the pipeline.
// The format is documented in .agent/config.example.yml.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

export const CONFIG_VERSION = 1;
export const AGENT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const STATUSES = ['planned', 'implemented', 'untested'];
const ROLES = ['planner', 'auditor', 'implementer', 'reviewer'];
const MERGE_MODES = ['auto', 'manual'];
const MERGE_METHODS = ['squash', 'merge', 'rebase'];
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const MODULE_NAME = /^[a-z0-9][a-z0-9-]*$/;
const MODULE_CODE = /^[A-Z][A-Z0-9]*$/;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isStringList = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string' && item.length > 0);

/** Turns an ID pattern such as `UC-{MODULE}-{NNN}` into a regex source for one ID, without a sub-case letter. */
export function idSource(pattern) {
  return pattern
    .split(/(\{MODULE\}|\{NNN\})/)
    .map((part) => {
      if (part === '{MODULE}') return '[A-Z][A-Z0-9]*';
      if (part === '{NNN}') return '\\d{3}';
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
}

/** Checks a parsed config. Returns a list of problems; empty means valid. Does not touch the file system. */
export function validateConfig(raw) {
  const errors = [];
  const need = (condition, message) => {
    if (!condition) errors.push(message);
  };
  if (!isObject(raw)) return ['The config must be a YAML mapping'];

  need(raw.version === CONFIG_VERSION, `version must be ${CONFIG_VERSION}`);
  need(typeof raw.target_branch === 'string' && raw.target_branch.length > 0, 'target_branch must be a branch name');

  if (raw.merge !== undefined) {
    need(isObject(raw.merge), 'merge must be a mapping');
    if (isObject(raw.merge)) {
      need(raw.merge.mode === undefined || MERGE_MODES.includes(raw.merge.mode), `merge.mode must be one of ${MERGE_MODES.join(', ')}`);
      need(raw.merge.method === undefined || MERGE_METHODS.includes(raw.merge.method), `merge.method must be one of ${MERGE_METHODS.join(', ')}`);
    }
  }

  need(isObject(raw.commands) && typeof raw.commands.verify === 'string' && raw.commands.verify.length > 0, 'commands.verify is required');
  if (isObject(raw.commands)) {
    for (const key of ['setup', 'build']) {
      need(raw.commands[key] === undefined || typeof raw.commands[key] === 'string', `commands.${key} must be a command`);
    }
  }

  need(isObject(raw.spec), 'spec is required');
  if (isObject(raw.spec)) {
    need(typeof raw.spec.architecture === 'string', 'spec.architecture must be a path');
    const pattern = raw.spec.id_pattern;
    need(
      typeof pattern === 'string' && pattern.includes('{MODULE}') && pattern.includes('{NNN}'),
      'spec.id_pattern must contain {MODULE} and {NNN}',
    );
    need(isStringList(raw.spec.tests), 'spec.tests must be a list of globs');
  }

  need(isStringList(raw.owners) && raw.owners.length > 0, 'owners must list at least one GitHub login');
  for (const login of isStringList(raw.owners) ? raw.owners : []) {
    need(LOGIN.test(login), `owners: ${login} is not a GitHub login (teams are not supported)`);
  }
  need(raw.reviewers === undefined || isStringList(raw.reviewers), 'reviewers must be a list of GitHub logins');

  need(Array.isArray(raw.modules) && raw.modules.length > 0, 'modules must list at least one module');
  const modules = Array.isArray(raw.modules) ? raw.modules : [];
  const names = new Set(modules.map((module) => module?.name));
  const codes = new Set();
  for (const module of modules) {
    const label = `module ${module?.name ?? '?'}`;
    if (!isObject(module)) {
      errors.push('Each module must be a mapping');
      continue;
    }
    need(MODULE_NAME.test(module.name ?? ''), `${label}: name must be lowercase letters, digits and dashes`);
    const code = module.code ?? String(module.name ?? '').toUpperCase().replace(/-/g, '');
    need(MODULE_CODE.test(code), `${label}: code must be uppercase letters and digits`);
    need(!codes.has(code), `${label}: code ${code} is used twice`);
    codes.add(code);
    need(typeof module.path === 'string' && module.path.length > 0, `${label}: path is required`);
    need(typeof module.use_cases === 'string', `${label}: use_cases must be a path`);
    need(module.architecture === undefined || typeof module.architecture === 'string', `${label}: architecture must be a path`);
    need(module.depends_on === undefined || isStringList(module.depends_on), `${label}: depends_on must be a list of module names`);
    for (const dependency of module.depends_on ?? []) {
      need(names.has(dependency), `${label}: depends_on names an unknown module ${dependency}`);
    }
    need(module.owners === undefined || isStringList(module.owners), `${label}: owners must be a list of GitHub logins`);
  }
  if (errors.length === 0) {
    const cycle = dependencyCycle(modules);
    need(cycle === null, `modules depend on each other in a cycle: ${cycle?.join(' -> ')}`);
  }

  need(raw.core_paths === undefined || isStringList(raw.core_paths), 'core_paths must be a list of globs');
  need(raw.medium_paths === undefined || isStringList(raw.medium_paths), 'medium_paths must be a list of globs');
  need(raw.high_paths === undefined || isStringList(raw.high_paths), 'high_paths must be a list of globs');

  if (raw.rules !== undefined) {
    need(isObject(raw.rules), 'rules must be a mapping');
    for (const key of ['project', 'plan']) {
      need(!isObject(raw.rules) || raw.rules[key] === undefined || typeof raw.rules[key] === 'string', `rules.${key} must be a path`);
    }
  }

  if (raw.models !== undefined) {
    need(isObject(raw.models), 'models must be a mapping');
    for (const key of Object.keys(isObject(raw.models) ? raw.models : {})) {
      need(ROLES.includes(key), `models: unknown role ${key}. Roles are ${ROLES.join(', ')}`);
    }
  }

  const screenshots = raw.features?.screenshots;
  if (screenshots?.enabled) {
    need(typeof screenshots.dist === 'string', 'features.screenshots.dist must be the build output folder');
    need(typeof screenshots.scenarios === 'string', 'features.screenshots.scenarios must be a path');
    need(isStringList(screenshots.ui_paths), 'features.screenshots.ui_paths must be a list of globs');
    need(typeof raw.commands?.build === 'string', 'commands.build is required when screenshots are enabled');
  }
  return errors;
}

function dependencyCycle(modules) {
  const deps = new Map(modules.map((module) => [module.name, module.depends_on ?? []]));
  const state = new Map();
  const visit = (name, path) => {
    if (state.get(name) === 'done') return null;
    if (state.get(name) === 'active') return [...path.slice(path.indexOf(name)), name];
    state.set(name, 'active');
    for (const dependency of deps.get(name) ?? []) {
      const cycle = visit(dependency, [...path, name]);
      if (cycle) return cycle;
    }
    state.set(name, 'done');
    return null;
  };
  for (const name of deps.keys()) {
    const cycle = visit(name, []);
    if (cycle) return cycle;
  }
  return null;
}

/** Fills in defaults. Call only on a config that validateConfig accepts. */
export function normalizeConfig(raw) {
  const owners = raw.owners;
  const modules = raw.modules.map((module) => ({
    name: module.name,
    code: module.code ?? module.name.toUpperCase().replace(/-/g, ''),
    path: module.path.replace(/\/+$/, ''),
    architecture: module.architecture ?? null,
    use_cases: module.use_cases,
    depends_on: module.depends_on ?? [],
    owners: module.owners?.length ? module.owners : owners,
  }));
  const screenshots = raw.features?.screenshots ?? {};
  return {
    version: raw.version,
    target_branch: raw.target_branch,
    merge: { mode: raw.merge?.mode ?? 'auto', method: raw.merge?.method ?? 'squash' },
    commands: { setup: raw.commands.setup ?? '', verify: raw.commands.verify, build: raw.commands.build ?? '' },
    spec: {
      architecture: raw.spec.architecture,
      id_pattern: raw.spec.id_pattern,
      id_source: idSource(raw.spec.id_pattern),
      tests: raw.spec.tests,
    },
    owners,
    reviewers: [...new Set([...owners, ...modules.flatMap((module) => module.owners), ...(raw.reviewers ?? [])])],
    modules,
    core_paths: raw.core_paths ?? [],
    medium_paths: raw.medium_paths ?? [],
    high_paths: raw.high_paths ?? [],
    rules: { project: raw.rules?.project ?? null, plan: raw.rules?.plan ?? null },
    models: Object.fromEntries(ROLES.map((role) => [role, raw.models?.[role] ?? ''])),
    features: {
      metrics: raw.features?.metrics ?? true,
      screenshots: {
        enabled: screenshots.enabled ?? false,
        dist: screenshots.dist ?? '',
        scenarios: screenshots.scenarios ?? '',
        ui_paths: screenshots.ui_paths ?? [],
        setup: screenshots.setup ?? '',
      },
    },
  };
}

/** Parses config text. Throws with every problem listed if it is invalid. */
export function parseConfig(text) {
  const raw = parse(text);
  const errors = validateConfig(raw);
  if (errors.length > 0) throw new Error(`Invalid .agent/config.yml:\n- ${errors.join('\n- ')}`);
  return normalizeConfig(raw);
}

let cached = null;
/** The config of the harness these scripts belong to. */
export function loadConfig() {
  cached ??= parseConfig(readFileSync(join(AGENT_ROOT, 'config.yml'), 'utf8'));
  return cached;
}

/** The `CONFIG_*=value` lines workflows read from $GITHUB_ENV. */
export function configEnv(config) {
  const values = {
    TARGET_BRANCH: config.target_branch,
    MERGE_MODE: config.merge.mode,
    MERGE_METHOD: config.merge.method,
    SETUP: config.commands.setup,
    VERIFY: config.commands.verify,
    BUILD: config.commands.build,
    MODEL_PLANNER: config.models.planner,
    MODEL_AUDITOR: config.models.auditor,
    MODEL_IMPLEMENTER: config.models.implementer,
    MODEL_REVIEWER: config.models.reviewer,
    METRICS: String(config.features.metrics),
    SCREENSHOTS: String(config.features.screenshots.enabled),
    SCREENSHOTS_SETUP: config.features.screenshots.setup,
    // Whose issues, labels, reviews and commands the pipeline obeys.
    REVIEWERS: config.reviewers.join(','),
    // Who is asked to review agent PRs. GitHub adds code owners of touched paths itself.
    OWNERS: config.owners.join(','),
  };
  const lines = Object.entries(values).map(([name, value]) => {
    if (/[\r\n]/.test(value)) throw new Error(`Config value for ${name} must be one line`);
    return `CONFIG_${name}=${value}`;
  });
  return `${lines.join('\n')}\n`;
}

/** Modules in dependency order: each module comes after the modules it depends on. */
export function moduleOrder(config) {
  const done = [];
  const visit = (module) => {
    if (done.includes(module)) return;
    for (const name of module.depends_on) visit(config.modules.find((item) => item.name === name));
    done.push(module);
  };
  config.modules.forEach(visit);
  return done.map((module) => module.name);
}

/** The module a file belongs to, by the longest matching module path. Null when none. */
export function moduleOf(file, modules) {
  const matches = modules.filter((module) => module.path === '.' || file === module.path || file.startsWith(`${module.path}/`));
  return matches.sort((a, b) => b.path.length - a.path.length)[0] ?? null;
}
