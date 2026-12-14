// Drafts a config from what a repo's files show. Pure: takes the file list and a reader.
// The draft is a starting point for the configure skill, which confirms every guess with the owner.
import { globToRegExp } from '../../payload/.agent/scripts/lib/glob.mjs';

const matches = (file, glob) => globToRegExp(glob).test(file);
const has = (files, path) => files.includes(path);
const dirOf = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.');
const json = (read, path) => {
  try {
    return JSON.parse(read(path));
  } catch {
    return null;
  }
};

/** Which ecosystems the repo uses, by their manifest at the root. */
export function ecosystems(files) {
  const found = [];
  if (has(files, 'package.json')) found.push('node');
  if (has(files, 'pyproject.toml') || has(files, 'setup.py') || files.some((file) => /^requirements[^/]*\.txt$/.test(file))) found.push('python');
  if (has(files, 'Cargo.toml')) found.push('rust');
  if (has(files, 'go.mod')) found.push('go');
  return found;
}

function nodeCommands(files, read) {
  const pkg = json(read, 'package.json') ?? {};
  const scripts = pkg.scripts ?? {};
  const runner = has(files, 'pnpm-lock.yaml') ? 'pnpm' : has(files, 'yarn.lock') ? 'yarn' : 'npm';
  const setup = { npm: has(files, 'package-lock.json') ? 'npm ci' : 'npm install', pnpm: 'pnpm install --frozen-lockfile', yarn: 'yarn install --immutable' }[runner];
  const run = (name) => (runner === 'npm' ? `npm run ${name}` : `${runner} ${name}`);
  let verify = '';
  if (scripts.verify) verify = run('verify');
  else {
    const parts = ['lint', 'typecheck', 'test', 'build'].filter((name) => scripts[name]).map(run);
    verify = parts.join(' && ');
  }
  return { setup, verify, build: scripts.build ? run('build') : '' };
}

/** Workspace folders from package.json workspaces, pnpm-workspace.yaml or Cargo workspace members. */
export function workspaceDirs(files, read) {
  const patterns = [];
  const pkg = json(read, 'package.json');
  const workspaces = Array.isArray(pkg?.workspaces) ? pkg.workspaces : pkg?.workspaces?.packages ?? [];
  patterns.push(...workspaces);
  if (has(files, 'pnpm-workspace.yaml')) {
    patterns.push(...[...read('pnpm-workspace.yaml').matchAll(/^\s*-\s*['"]?([^'"\n]+)['"]?\s*$/gm)].map((match) => match[1]));
  }
  if (has(files, 'Cargo.toml')) {
    const members = /\[workspace\][\s\S]*?members\s*=\s*\[([^\]]*)\]/.exec(read('Cargo.toml'))?.[1] ?? '';
    patterns.push(...[...members.matchAll(/"([^"]+)"/g)].map((match) => match[1]));
  }
  const manifests = ['package.json', 'Cargo.toml', 'pyproject.toml', 'go.mod'];
  const dirs = new Set();
  for (const pattern of patterns) {
    for (const file of files) {
      const name = file.split('/').at(-1);
      if (manifests.includes(name) && file !== name && matches(dirOf(file), pattern.replace(/\/$/, ''))) dirs.add(dirOf(file));
    }
  }
  return [...dirs].sort();
}

const moduleName = (dir) => dir.split('/').at(-1).toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '') || 'app';

/** Files that look like a module's public entry point or its data model. */
function coreCandidates(files, dir) {
  const prefix = dir === '.' ? '' : `${dir}/`;
  const entries = ['src/index.ts', 'src/index.js', 'index.ts', 'index.js', 'src/lib.rs', 'src/main.rs', 'main.go']
    .map((path) => prefix + path)
    .filter((path) => has(files, path));
  const modelDirs = new Set();
  for (const file of files) {
    if (!file.startsWith(prefix)) continue;
    const parts = file.slice(prefix.length).split('/');
    const index = parts.findIndex((part) => /^(models?|schemas?|types|entities)$/.test(part));
    if (index >= 0 && index < parts.length - 1) modelDirs.add(`${prefix}${parts.slice(0, index + 1).join('/')}/**`);
  }
  const schemaFiles = files.filter((file) => file.startsWith(prefix) && /(^|\/)(schema|types)\.[a-z]+$/.test(file) && ![...modelDirs].some((glob) => matches(file, glob)));
  return [...entries, ...modelDirs, ...schemaFiles];
}

const MEDIUM = {
  node: ['package.json', 'package-lock.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'yarn.lock', 'tsconfig*.json', '**/package.json', '**/tsconfig*.json', '*.config.*', '**/*.config.*'],
  python: ['pyproject.toml', 'setup.py', 'setup.cfg', 'requirements*.txt', 'poetry.lock', 'uv.lock'],
  rust: ['Cargo.toml', 'Cargo.lock', '**/Cargo.toml', 'rust-toolchain*'],
  go: ['go.mod', 'go.sum'],
};
const TESTS = {
  node: ['**/*.test.*', '**/*.spec.*'],
  python: ['**/test_*.py', '**/*_test.py'],
  rust: ['**/*.rs'],
  go: ['**/*_test.go'],
};
const VERIFY = { python: 'pytest', rust: 'cargo test', go: 'go test ./...' };

/**
 * files: every tracked path. read(path): its text. Returns { config, notes }:
 * a draft config object and the guesses the owner must confirm.
 */
export function detect(files, read, { owner = 'your-login', defaultBranch = 'main' } = {}) {
  const notes = [];
  const kinds = ecosystems(files);
  if (kinds.length === 0) notes.push('No package manifest found at the root: ask for the setup, verify and build commands.');
  if (kinds.length > 1) notes.push(`Several ecosystems found (${kinds.join(', ')}): check the commands cover all of them.`);

  const commands = kinds[0] === 'node' ? nodeCommands(files, read) : { setup: '', verify: VERIFY[kinds[0]] ?? '', build: '' };
  if (!commands.verify) notes.push('No verify command found: ask which command must pass on every PR (tests, lint, type checks, build).');
  if (kinds[0] === 'python') notes.push('Python setup varies: ask how to install dependencies (pip, poetry, uv).');

  const dirs = workspaceDirs(files, read);
  const modules = (dirs.length ? dirs : ['.']).map((dir) => {
    const useCases = dir === '.' ? 'docs/USE_CASES.md' : `${dir}/USE_CASES.md`;
    const architecture = [`${dir}/ARCHITECTURE.md`, `${dir}/docs/architecture.md`].map((path) => path.replace(/^\.\//, '')).find((path) => has(files, path));
    return {
      name: dir === '.' ? 'app' : moduleName(dir),
      path: dir,
      ...(architecture ? { architecture } : {}),
      use_cases: useCases,
      depends_on: [],
    };
  });
  if (dirs.length) notes.push('Module dependencies were not detected: ask which modules each one may import.');
  else notes.push('No workspaces found, so the repo is one module at the root: ask whether it has parts that should be separate modules.');

  const rootArchitecture = ['docs/architecture.md', 'ARCHITECTURE.md', 'docs/ARCHITECTURE.md'].find((path) => has(files, path));
  if (!rootArchitecture) notes.push('No root architecture doc: offer to draft docs/architecture.md from the code.');
  const missingUseCases = modules.filter((module) => !has(files, module.use_cases)).map((module) => module.use_cases);
  if (missingUseCases.length) notes.push(`Use case files to create: ${missingUseCases.join(', ')}.`);

  const corePaths = [rootArchitecture ?? 'docs/architecture.md', ...modules.map((module) => module.architecture).filter(Boolean), ...modules.flatMap((module) => coreCandidates(files, module.path))];
  notes.push('Core paths are guesses (architecture docs, entry points, model and schema folders): confirm each with the owner.');

  const uiHints = files.filter((file) => /(^|\/)(vite|next|nuxt|svelte|astro)\.config\.[a-z]+$/.test(file));
  if (uiHints.length) notes.push(`A web app build was found (${uiHints.join(', ')}): ask whether to turn on screenshots.`);

  const config = {
    version: 1,
    target_branch: defaultBranch,
    merge: { mode: 'auto', method: 'squash' },
    commands,
    spec: {
      architecture: rootArchitecture ?? 'docs/architecture.md',
      id_pattern: 'UC-{MODULE}-{NNN}',
      tests: [...new Set(kinds.flatMap((kind) => TESTS[kind]))],
    },
    owners: [owner],
    reviewers: [],
    modules,
    core_paths: [...new Set(corePaths)],
    medium_paths: [...new Set(kinds.flatMap((kind) => MEDIUM[kind]))].filter((glob) => glob.includes('*') || has(files, glob)),
    high_paths: [],
    models: { planner: 'opus', auditor: '', implementer: '', reviewer: 'opus' },
    agent: { runner: 'claude-code', login: 'api' },
    features: { metrics: true, review_manual_pr: 'command', screenshots: { enabled: false } },
  };
  if (config.spec.tests.length === 0) {
    config.spec.tests = ['**/*test*'];
    notes.push('Test files could not be guessed: ask where tests live.');
  }
  return { config, notes };
}
