// Links the harness's dependencies into the checkout, so agents can run the harness checks, such as check-ids.
import { lstatSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { DEPENDENCY_LINK as LINK } from './rules.mjs';

/** Points .agent/node_modules at `harness`'s node_modules. `harness` is the copy in $HARNESS. */
export function linkHarnessModules(harness) {
  const current = lstatSync(LINK, { throwIfNoEntry: false });
  if (current?.isDirectory() && !current.isSymbolicLink()) return;
  // Removes an old link, or the plain file a committed link becomes where links are off. Never follows a link.
  rmSync(LINK, { recursive: true, force: true });
  // The 'junction' type matters only on Windows, where it needs no extra rights.
  symlinkSync(join(harness, 'node_modules'), LINK, 'junction');
}
