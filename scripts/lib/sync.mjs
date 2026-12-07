// Plans installs and upgrades of the payload into a repo. Pure: callers pass file contents in and apply the plan.
import { createHash } from 'node:crypto';

export const LOCK_PATH = '.agent/harness.lock';
export const SOURCE = 'dcheng1248/specwright';

export const hash = (content) => createHash('sha256').update(content).digest('hex');

/** Line endings differ between checkouts on Windows and elsewhere; compare and hash with LF. */
export const normalize = (content) => content.replace(/\r\n/g, '\n');

export function makeLock(version, files, source = SOURCE) {
  const sorted = Object.keys(files).sort();
  return { version, source, files: Object.fromEntries(sorted.map((path) => [path, hash(normalize(files[path]))])) };
}

export const lockText = (lock) => `${JSON.stringify(lock, null, 2)}\n`;

/**
 * payload: { path: content } of the version to install.
 * existing: { path: content } of those paths that already exist in the repo.
 * Returns { writes, clashes }: files to write, and existing files that differ and would be overwritten.
 */
export function planInstall(payload, existing) {
  const writes = {};
  const clashes = [];
  for (const [path, content] of Object.entries(payload)) {
    if (path in existing && normalize(existing[path]) !== normalize(content)) clashes.push(path);
    else writes[path] = content;
  }
  return { writes, clashes: clashes.sort() };
}

/**
 * lock: the repo's harness.lock.
 * current: { path: content } of every path in the lock or in `next` that exists in the repo.
 * base: { path: content } of the installed version's payload, or null when it can't be fetched.
 * next: { path: content } of the new version's payload.
 * merge(current, base, next): a three-way merge returning { content, conflicts }.
 *
 * Returns a list of actions, one per path that needs attention:
 * - update: the repo has the installed version unchanged; take the new one.
 * - merge: the repo changed it and so did the new version; content is the merged result.
 * - conflict: as merge, but the merge left conflict markers.
 * - review: the repo changed it, the new version did too, and there is no base to merge with.
 *   The new version is written next to it for the user to compare.
 * - add: new in this version.
 * - add-clash: new in this version, but the repo already has a different file there.
 * - delete: removed in this version and unchanged in the repo.
 * - keep-removed: removed in this version, but the repo changed it; left for the user to delete.
 * - restore: in the lock but missing from the repo; the new version is written back.
 */
export function planUpgrade({ lock, current, base, next, merge }) {
  const actions = [];
  const unchanged = (path) => path in current && hash(normalize(current[path])) === lock.files[path];
  const paths = new Set([...Object.keys(lock.files), ...Object.keys(next)]);
  for (const path of [...paths].sort()) {
    const inLock = path in lock.files;
    const inNext = path in next;
    if (inLock && !inNext) {
      if (!(path in current)) continue;
      actions.push({ path, type: unchanged(path) ? 'delete' : 'keep-removed' });
      continue;
    }
    if (!inLock) {
      if (!(path in current)) actions.push({ path, type: 'add', content: next[path] });
      else if (normalize(current[path]) !== normalize(next[path])) actions.push({ path, type: 'add-clash', content: next[path] });
      continue;
    }
    if (!(path in current)) {
      actions.push({ path, type: 'restore', content: next[path] });
      continue;
    }
    const upstreamChanged = hash(normalize(next[path])) !== lock.files[path];
    if (unchanged(path)) {
      if (upstreamChanged) actions.push({ path, type: 'update', content: next[path] });
      continue;
    }
    // The repo edited this file.
    if (!upstreamChanged) continue;
    if (normalize(current[path]) === normalize(next[path])) continue;
    if (!base || !(path in base)) {
      actions.push({ path, type: 'review', content: next[path] });
      continue;
    }
    const result = merge(normalize(current[path]), normalize(base[path]), normalize(next[path]));
    actions.push({ path, type: result.conflicts ? 'conflict' : 'merge', content: result.content });
  }
  return actions;
}

/** One line per action, for the PR description and the person running the upgrade. */
export function describeActions(actions) {
  const say = {
    update: 'updated',
    merge: 'merged with your changes',
    conflict: 'CONFLICT: merged with conflict markers; resolve them',
    review: 'REVIEW: you changed it and there is no old version to merge with; compare with the .specwright-new file next to it',
    add: 'added',
    'add-clash': 'REVIEW: new in this version, but you already have a different file here; the new one is in .specwright-new',
    delete: 'deleted (removed from the harness)',
    'keep-removed': 'REVIEW: removed from the harness, but you changed it; delete it if you no longer need it',
    restore: 'restored (it was missing)',
  };
  return actions.map((action) => `- \`${action.path}\`: ${say[action.type]}`);
}

export const needsPerson = (actions) => actions.filter((action) => ['conflict', 'review', 'add-clash', 'keep-removed'].includes(action.type));
