// The merge rules setup-repo.mjs writes, as repository rulesets. Rulesets rather than branch protection, because only
// rulesets let a GitHub App bypass the approval in a personal-account repo; branch protection's
// bypass_pull_request_allowances is accepted only in organization repos.
//
// Checks and approval are separate rulesets because a bypass skips a whole ruleset: the App may skip the approval
// (for gates.code) but never the required checks.

export const CHECKS_RULESET = 'agent-checks';
export const APPROVAL_RULESET = 'agent-approval';
export const DEFAULT_APPROVAL_RULESET = 'agent-default-approval';

// Repository admins bypass every ruleset, as they did with branch protection's enforce_admins: false.
const ADMIN_ROLE_ID = 5;
const ADMIN_BYPASS = { actor_id: ADMIN_ROLE_ID, actor_type: 'RepositoryRole', bypass_mode: 'always' };

const onBranch = (branch) => ({ ref_name: { include: [`refs/heads/${branch}`], exclude: [] } });

const ruleset = (name, branch, rules, bypass = []) => ({
  name,
  target: 'branch',
  enforcement: 'active',
  conditions: onBranch(branch),
  bypass_actors: [ADMIN_BYPASS, ...bypass],
  rules,
});

const APPROVAL_RULE = {
  type: 'pull_request',
  parameters: {
    required_approving_review_count: 1,
    require_code_owner_review: true,
    dismiss_stale_reviews_on_push: true,
    require_last_push_approval: false,
    required_review_thread_resolution: false,
  },
};

/**
 * The rulesets for the target branch, and for the default branch with `protectDefault` when it differs.
 * `appId` is the GitHub App's ID: agent-review must come from it, and with `skipsCodeReview` (gates.code on) it may
 * merge a PR into the target branch without an approval. `bypass_mode: pull_request` lets it merge, not push.
 */
export function rulesets({ target, defaultBranch, appId, skipsCodeReview, protectDefault }) {
  const checks = ruleset(CHECKS_RULESET, target, [
    {
      type: 'required_status_checks',
      parameters: {
        strict_required_status_checks_policy: false,
        required_status_checks: [
          { context: 'agent-verify' },
          { context: 'agent-guard-harness' },
          { context: 'agent-guard-core-paths' },
          { context: 'agent-review', integration_id: appId },
        ],
      },
    },
  ]);
  const appBypass = skipsCodeReview ? [{ actor_id: appId, actor_type: 'Integration', bypass_mode: 'pull_request' }] : [];
  const approval = ruleset(APPROVAL_RULESET, target, [APPROVAL_RULE], appBypass);
  const result = [checks, approval];
  if (protectDefault && defaultBranch !== target) result.push(ruleset(DEFAULT_APPROVAL_RULESET, defaultBranch, [APPROVAL_RULE]));
  return result;
}

/**
 * How to write each ruleset: a PUT to the repo's ruleset of the same name when there is one, otherwise a POST.
 * `existing` is the repo's rulesets as GET rulesets lists them; ones inherited from an organization are left alone.
 */
export function rulesetWrites(wanted, existing) {
  return wanted.map((body) => {
    const found = existing.find((item) => item.name === body.name && (item.source_type ?? 'Repository') === 'Repository');
    return found ? { method: 'PUT', path: `rulesets/${found.id}`, body } : { method: 'POST', path: 'rulesets', body };
  });
}
