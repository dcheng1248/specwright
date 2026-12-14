// Reads and checks .agent/config.yml, the one file that describes a repo to the pipeline.
// The format is documented in .agent/config.example.yml.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { collidesWithIssueBranches, targetBranchProblem } from './branches.mjs';
import { GATE_LEVELS, GATES } from './gates.mjs';

export const CONFIG_VERSION = 1;
export const AGENT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const STATUSES = ['planned', 'implemented', 'untested'];
const ROLES = ['planner', 'auditor', 'implementer', 'reviewer'];
const MERGE_MODES = ['auto', 'manual'];
const MERGE_METHODS = ['squash', 'merge', 'rebase'];
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
/** What happens to merged issues' plans: kept on the target branch, or removed by the next issue branch. */
export const PLAN_MODES = ['keep', 'remove_merged'];
/** When manual PRs get an agent review: never, on a `/review` comment, or also after CI passes. */
export const MANUAL_REVIEW_MODES = ['off', 'command', 'auto'];
/** Agent tools with an adapter in .github/actions/agent-run. */
const RUNNERS = ['claude-code'];
/** How the agent signs in, with the non-secret settings each needs. Secrets stay in GitHub secrets. */
const LOGINS = {
  api: { required: [] },
  oauth: { required: [] },
  federation: { required: ['federation_rule_id', 'organization_id'] },
  bedrock: { required: ['role_to_assume'] },
  vertex: { required: ['workload_identity_provider', 'service_account'] },
  foundry: { required: ['client_id', 'tenant_id', 'subscription_id'] },
};
const ALL_LOGIN_SETTINGS = [
  'federation_rule_id', 'organization_id', 'service_account_id', 'workspace_id',
  'role_to_assume', 'workload_identity_provider', 'service_account', 'client_id', 'tenant_id', 'subscription_id',
];
/** Provider variables the agent may be given. Anything else could change how the runner behaves. */
const AGENT_ENV = [
  'AWS_REGION', 'ANTHROPIC_BEDROCK_BASE_URL', 'ANTHROPIC_VERTEX_PROJECT_ID', 'CLOUD_ML_REGION', 'ANTHROPIC_VERTEX_BASE_URL',
  'ANTHROPIC_FOUNDRY_RESOURCE', 'ANTHROPIC_FOUNDRY_BASE_URL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL',
];
const MODULE_NAME = /^[a-z0-9][a-z0-9-]*$/;
const MODULE_CODE = /^[A-Z][A-Z0-9]*$/;

/** Seconds take-screenshots waits for features.screenshots.backend to accept connections. */
export const DEFAULT_BACKEND_TIMEOUT = 60;

/** Parses `host:port` (an IPv6 host goes in brackets: `[::1]:8081`). Null when it is not one. */
export function parseAddress(text) {
  const match = typeof text === 'string' ? /^(?:\[([0-9a-fA-F:.]+)\]|([A-Za-z0-9.-]+)):(\d{1,5})$/.exec(text) : null;
  const port = Number(match?.[3]);
  if (!match || port < 1 || port > 65535) return null;
  return { host: match[1] ?? match[2], port };
}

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
  if (typeof raw.target_branch === 'string' && collidesWithIssueBranches(raw.target_branch)) {
    errors.push(targetBranchProblem(raw.target_branch));
  }

  if (raw.merge !== undefined) {
    need(isObject(raw.merge), 'merge must be a mapping');
    if (isObject(raw.merge)) {
      need(raw.merge.mode === undefined || MERGE_MODES.includes(raw.merge.mode), `merge.mode must be one of ${MERGE_MODES.join(', ')}`);
      need(raw.merge.method === undefined || MERGE_METHODS.includes(raw.merge.method), `merge.method must be one of ${MERGE_METHODS.join(', ')}`);
    }
  }

  need(raw.plans === undefined || PLAN_MODES.includes(raw.plans), `plans must be one of ${PLAN_MODES.join(', ')}`);

  if (raw.gates !== undefined) {
    need(isObject(raw.gates), 'gates must be a mapping');
    for (const [gate, level] of Object.entries(isObject(raw.gates) ? raw.gates : {})) {
      if (!GATES.includes(gate)) errors.push(`gates: unknown gate ${gate}. Gates are ${GATES.join(', ')}`);
      else need(GATE_LEVELS.includes(level), `gates.${gate} must be one of ${GATE_LEVELS.join(', ')}`);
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

  if (raw.agent !== undefined) {
    const agent = raw.agent;
    need(isObject(agent), 'agent must be a mapping');
    if (isObject(agent)) {
      need(agent.runner === undefined || RUNNERS.includes(agent.runner), `agent.runner must be one of ${RUNNERS.join(', ')}`);
      need(agent.login === undefined || Object.hasOwn(LOGINS, agent.login), `agent.login must be one of ${Object.keys(LOGINS).join(', ')}`);
      const settings = agent.login_settings ?? {};
      need(isObject(settings), 'agent.login_settings must be a mapping');
      for (const key of LOGINS[agent.login]?.required ?? []) {
        need(typeof settings[key] === 'string' && settings[key].length > 0, `agent.login_settings.${key} is required for login ${agent.login}`);
      }
      for (const key of Object.keys(isObject(settings) ? settings : {})) {
        need(ALL_LOGIN_SETTINGS.includes(key), `agent.login_settings: unknown setting ${key}`);
      }
      const env = agent.env ?? {};
      need(isObject(env), 'agent.env must be a mapping');
      for (const [key, value] of Object.entries(isObject(env) ? env : {})) {
        need(AGENT_ENV.includes(key), `agent.env: ${key} is not a supported variable. Supported: ${AGENT_ENV.join(', ')}`);
        need(typeof value === 'string', `agent.env.${key} must be a string`);
      }
    }
  }

  const manualReview = raw.features?.review_manual_pr;
  need(
    manualReview === undefined || MANUAL_REVIEW_MODES.includes(manualReview),
    `features.review_manual_pr must be one of ${MANUAL_REVIEW_MODES.join(', ')}`,
  );

  const screenshots = raw.features?.screenshots;
  if (screenshots?.enabled) {
    need(typeof screenshots.dist === 'string', 'features.screenshots.dist must be the build output folder');
    need(typeof screenshots.scenarios === 'string', 'features.screenshots.scenarios must be a path');
    need(isStringList(screenshots.ui_paths), 'features.screenshots.ui_paths must be a list of globs');
    need(typeof raw.commands?.build === 'string', 'commands.build is required when screenshots are enabled');
    const { backend, backend_ready: ready, backend_timeout: timeout, entry } = screenshots;
    if (backend !== undefined) {
      need(typeof backend === 'string' && backend.trim().length > 0, 'features.screenshots.backend must be a command');
      need(ready !== undefined, 'features.screenshots.backend_ready is required when backend is set');
    } else {
      need(ready === undefined && timeout === undefined, 'features.screenshots.backend_ready and backend_timeout need backend');
    }
    need(ready === undefined || parseAddress(ready) !== null, 'features.screenshots.backend_ready must be host:port, e.g. localhost:8081');
    need(
      timeout === undefined || (typeof timeout === 'number' && Number.isFinite(timeout) && timeout > 0),
      'features.screenshots.backend_timeout must be a positive number of seconds',
    );
    need(
      entry === undefined || (typeof entry === 'string' && !/^[a-z][a-z0-9+.-]*:|^\/\/|\s/i.test(entry)),
      'features.screenshots.entry must be a path on the served app, e.g. diagram.html',
    );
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
    plans: raw.plans ?? 'keep',
    gates: { plan: raw.gates?.plan ?? 'none', code: raw.gates?.code ?? 'none' },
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
    agent: {
      runner: raw.agent?.runner ?? 'claude-code',
      login: raw.agent?.login ?? 'api',
      login_settings: Object.fromEntries(ALL_LOGIN_SETTINGS.map((key) => [key, raw.agent?.login_settings?.[key] ?? ''])),
      env: raw.agent?.env ?? {},
    },
    features: {
      metrics: raw.features?.metrics ?? true,
      review_manual_pr: raw.features?.review_manual_pr ?? 'command',
      screenshots: {
        enabled: screenshots.enabled ?? false,
        dist: screenshots.dist ?? '',
        scenarios: screenshots.scenarios ?? '',
        ui_paths: screenshots.ui_paths ?? [],
        setup: screenshots.setup ?? '',
        backend: screenshots.backend ?? '',
        backend_ready: screenshots.backend_ready ?? '',
        backend_timeout: screenshots.backend_timeout ?? DEFAULT_BACKEND_TIMEOUT,
        entry: screenshots.entry ?? '/',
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
    PLANS: config.plans,
    SETUP: config.commands.setup,
    VERIFY: config.commands.verify,
    BUILD: config.commands.build,
    MODEL_PLANNER: config.models.planner,
    MODEL_AUDITOR: config.models.auditor,
    MODEL_IMPLEMENTER: config.models.implementer,
    MODEL_REVIEWER: config.models.reviewer,
    METRICS: String(config.features.metrics),
    REVIEW_MANUAL_PR: config.features.review_manual_pr,
    SCREENSHOTS: String(config.features.screenshots.enabled),
    SCREENSHOTS_SETUP: config.features.screenshots.setup,
    // Whose issues, labels, reviews and commands the pipeline obeys.
    REVIEWERS: config.reviewers.join(','),
    // The default owners: an issue's owner when it has no allowed assignee and no module owner applies.
    OWNERS: config.owners.join(','),
    AGENT_RUNNER: config.agent.runner,
    AGENT_LOGIN: config.agent.login,
    ...Object.fromEntries(Object.entries(config.agent.login_settings).map(([key, value]) => [`LOGIN_${key.toUpperCase()}`, value])),
  };
  const line = (name, value) => {
    if (/[\r\n]/.test(value)) throw new Error(`Config value for ${name} must be one line`);
    return `${name}=${value}`;
  };
  const lines = [
    ...Object.entries(values).map(([name, value]) => line(`CONFIG_${name}`, value)),
    // Provider variables keep their own names, which Claude Code reads. validateConfig allows only known ones.
    ...Object.entries(config.agent.env).map(([name, value]) => line(name, value)),
  ];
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
