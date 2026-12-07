// Builds the pipeline's block in .github/CODEOWNERS from the config.
// In CODEOWNERS the last matching line wins, so the block goes at the end of the file:
// core-path owners then apply whatever the lines above it say.
import { globToRegExp } from './rules.mjs';

export const BEGIN = '# BEGIN specwright: generated from .agent/config.yml by .agent/scripts/codeowners.mjs. Do not edit.';
export const END = '# END specwright';
const HARNESS_PATHS = ['.github/', '.claude/', '.agent/', 'CLAUDE.md', 'AGENTS.md'];

const mentions = (logins) => logins.map((login) => `@${login}`).join(' ');
const segments = (path) => path.split('/').filter(Boolean);
const hasWildcard = (text) => /[*?[]/.test(text);

/**
 * Splits a core path glob by module. A glob inside one module's folder goes to that module.
 * A glob whose leading folders match several module folders, such as `packages/*\/ARCHITECTURE.md`,
 * becomes one entry per module. Anything else belongs to no module.
 */
export function corePathOwners(glob, modules) {
  const globParts = segments(glob);
  const entries = [];
  for (const module of modules) {
    if (module.path === '.') continue;
    const moduleParts = segments(module.path);
    if (globParts.length <= moduleParts.length) continue;
    const head = globParts.slice(0, moduleParts.length);
    if (head.includes('**')) continue;
    const fits = head.every((part, index) => globToRegExp(part).test(moduleParts[index]));
    if (fits) entries.push({ pattern: [...moduleParts, ...globParts.slice(moduleParts.length)].join('/'), module });
  }
  if (entries.length > 0) {
    // Nested modules: a pattern belongs to the deepest module that holds it.
    const byPattern = new Map();
    for (const entry of entries) {
      const current = byPattern.get(entry.pattern);
      if (!current || entry.module.path.length > current.module.path.length) byPattern.set(entry.pattern, entry);
    }
    const chosen = [...byPattern.values()];
    // A path with no wildcard in its module part keeps its own spelling.
    if (chosen.length === 1 && !hasWildcard(globParts.slice(0, segments(chosen[0].module.path).length).join('/'))) {
      return [{ pattern: glob, owners: chosen[0].module.owners, module: chosen[0].module.name }];
    }
    return chosen.map((entry) => ({ pattern: entry.pattern, owners: entry.module.owners, module: entry.module.name }));
  }
  const root = modules.find((module) => module.path === '.');
  return [{ pattern: glob, owners: root ? root.owners : null, module: root ? root.name : null }];
}

/** CODEOWNERS pattern for a repo-relative path or glob: anchored at the root. */
const anchored = (pattern) => `/${pattern.replace(/^\/+/, '')}`;

/** The generated block, markers included. */
export function codeownersBlock(config) {
  const lines = [BEGIN, '# The pipeline: only the default owners may approve changes to it.'];
  for (const path of HARNESS_PATHS) lines.push(`${anchored(path)} ${mentions(config.owners)}`);
  lines.push('# Plans are written by agents on every PR, so they need no owner.', '/.agent/plans/');
  lines.push('# Core paths: owned by their module\'s owners, or the default owners outside any module.');
  for (const glob of config.core_paths) {
    for (const entry of corePathOwners(glob, config.modules)) {
      lines.push(`${anchored(entry.pattern)} ${mentions(entry.owners ?? config.owners)}`);
    }
  }
  lines.push(END);
  return `${lines.join('\n')}\n`;
}

/** Splits a CODEOWNERS file into the user's own text and the generated block (null if absent). */
export function splitCodeowners(text) {
  const start = text.indexOf(BEGIN);
  if (start < 0) return { own: text, block: null };
  const endIndex = text.indexOf(END, start);
  const stop = endIndex < 0 ? text.length : text.indexOf('\n', endIndex) + 1 || text.length;
  return { own: text.slice(0, start) + text.slice(stop), block: text.slice(start, stop) };
}

/** The whole file with the generated block replaced or appended at the end. */
export function mergeCodeowners(existing, block) {
  const own = splitCodeowners(existing ?? '').own.replace(/\s+$/, '');
  return own ? `${own}\n\n${block}` : block;
}

/** Parses CODEOWNERS rules: `{ pattern, owners, line }`, skipping comments and blank lines. */
export function parseRules(text) {
  return text.split(/\r?\n/).flatMap((raw, index) => {
    const line = raw.replace(/(^|\s)#.*$/, '').trim();
    if (!line) return [];
    const [pattern, ...owners] = line.split(/\s+/);
    return [{ pattern, owners, line: index + 1 }];
  });
}

/** Regex for a CODEOWNERS pattern, using gitignore-style rules. */
export function ownersPatternToRegExp(pattern) {
  let glob = pattern;
  const anchoredPattern = glob.startsWith('/') || glob.replace(/\/$/, '').includes('/');
  glob = glob.replace(/^\//, '');
  if (glob.endsWith('/')) glob += '**';
  if (!anchoredPattern) glob = `**/${glob}`;
  const source = globToRegExp(glob).source.slice(1, -1);
  // A pattern also matches everything inside a folder it names.
  return new RegExp(`^${source}(?:/.*)?$`);
}

/**
 * Where the user's own rules would have owned a path the generated block now owns, with different owners.
 * Checks each generated pattern's literal form (wildcards kept as sample names), so it is a guide, not a proof.
 */
export function replacedOwners(ownText, block) {
  const own = parseRules(ownText);
  const results = [];
  for (const rule of parseRules(block)) {
    const sample = rule.pattern.replace(/^\//, '').replace(/\*\*/g, 'x').replace(/\*/g, 'x').replace(/\/$/, '/x');
    const previous = own.filter((item) => ownersPatternToRegExp(item.pattern).test(sample)).at(-1);
    if (!previous) continue;
    const same = previous.owners.length === rule.owners.length && previous.owners.every((owner) => rule.owners.includes(owner));
    if (!same) results.push({ pattern: rule.pattern, before: previous.owners, after: rule.owners, line: previous.line });
  }
  return results;
}
