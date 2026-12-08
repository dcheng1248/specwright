import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  collidesWithIssueBranches,
  issueBranch,
  issueFromBranch,
} from '../payload/.agent/scripts/lib/branches.mjs';
import { validateConfig } from '../payload/.agent/scripts/lib/config.mjs';
import { maskToken, pushError } from '../payload/.agent/scripts/lib/github.mjs';

const withTarget = (target_branch) => ({
  version: 1,
  target_branch,
  commands: { verify: 'make check' },
  spec: { architecture: 'ARCHITECTURE.md', id_pattern: 'REQ-{MODULE}-{NNN}', tests: ['tests/**'] },
  owners: ['alice'],
  modules: [{ name: 'app', path: '.', use_cases: 'USE_CASES.md' }],
});

describe('issue branch names', () => {
  it('round-trips an issue number', () => {
    expect(issueBranch(6)).toBe('agent/issue-6');
    expect(issueFromBranch(issueBranch(6))).toBe(6);
    expect(issueFromBranch('agent/issue-6x')).toBeNull();
    expect(issueFromBranch('agent')).toBeNull();
  });

  it('flags only agent and branches inside agent/', () => {
    expect(collidesWithIssueBranches('agent')).toBe(true);
    expect(collidesWithIssueBranches('agent/x')).toBe(true);
    expect(collidesWithIssueBranches('agent-main')).toBe(false);
    expect(collidesWithIssueBranches('agents')).toBe(false);
  });
});

describe('target_branch', () => {
  it.each(['agent', 'agent/x'])('rejects %s, says why and suggests a name', (name) => {
    const errors = validateConfig(withTarget(name));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('issue branches are named agent/issue-<N>');
    expect(errors[0]).toContain('such as agent-main');
  });

  it.each(['agent-main', 'agent-metrics', 'main'])('accepts %s', (name) => {
    expect(validateConfig(withTarget(name))).toEqual([]);
  });
});

describe('push errors', () => {
  const token = 'ghs_s3cretT0ken';
  const url = `https://x-access-token:${token}@github.com/o/r.git`;

  it('includes git\'s output, masks the token wherever it appears, and hints at a ref conflict', () => {
    const stderr =
      `error: cannot lock ref 'refs/heads/agent/issue-6': 'refs/heads/agent' exists; cannot create 'refs/heads/agent/issue-6'\n` +
      `To ${url}\n ! [remote rejected] HEAD -> agent/issue-6 (failed to update ref)\n` +
      `error: failed to push some refs to '${url}'\nfatal: token ${token} printed bare\n`;
    const { message } = pushError('agent/issue-6', stderr, token);
    expect(message).not.toContain(token);
    expect(message).toContain('Could not push agent/issue-6.');
    expect(message).toContain("'refs/heads/agent' exists; cannot create 'refs/heads/agent/issue-6'");
    expect(message).toContain('To https://x-access-token:***@github.com/o/r.git');
    expect(message).toContain('Hint: A branch name blocks the issue branch, usually a branch named agent.');
  });

  it('masks a URL token even when GH_TOKEN differs from it', () => {
    expect(maskToken(`fatal: unable to access '${url}/'`, 'other')).toBe("fatal: unable to access 'https://x-access-token:***@github.com/o/r.git/'");
  });

  it.each([
    ["refusing to allow a GitHub App to create or update workflow `.github/workflows/ci.yml` without `workflows` permission", 'Workflows (read and write)'],
    ['remote: error: GH006: Protected branch update failed for refs/heads/agent/issue-6.', 'branch protection rule or ruleset'],
    ['remote: error: GH013: Repository rule violations found for refs/heads/agent/issue-6.\nremote: - Cannot update this protected ref.', 'branch protection rule or ruleset'],
    ['remote: error: GH013: Repository rule violations found\nremote: - GITHUB PUSH PROTECTION\nremote:   Push cannot contain secrets', 'Push protection found a secret'],
    ['remote: error: GH001: Large files detected. You may want to try Git Large File Storage', '100 MB'],
  ])('hints at a known cause: %s', (stderr, hint) => {
    expect(pushError('agent/issue-6', stderr, token).message).toContain(hint);
  });

  it('gives no hint for an unknown cause', () => {
    const { message } = pushError('agent/issue-6', 'fatal: the remote end hung up unexpectedly', token);
    expect(message).not.toContain('Hint:');
    expect(message).toContain('fatal: the remote end hung up unexpectedly');
  });
});

describe('setup-repo', () => {
  const argv = process.argv;
  afterEach(() => {
    process.argv = argv;
    vi.restoreAllMocks();
    vi.doUnmock('../payload/.agent/scripts/lib/github.mjs');
    vi.resetModules();
  });

  it('stops before creating or protecting anything when the repo has a branch named agent', async () => {
    const calls = [];
    vi.doMock('../payload/.agent/scripts/lib/github.mjs', () => ({
      repo: () => 'o/r',
      gh: (args) => calls.push(['gh', ...args]),
      api: (path, options) => calls.push(['api', path, options?.method ?? 'GET']),
      // matching-refs lists every branch whose name starts with `agent`.
      apiList: (path) => {
        calls.push(['apiList', path]);
        return [{ ref: 'refs/heads/agent' }, { ref: 'refs/heads/agent-metrics' }];
      },
    }));
    const errors = [];
    vi.spyOn(console, 'error').mockImplementation((text) => errors.push(text));
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`exit ${code}`);
    });
    process.argv = ['node', 'setup-repo.mjs', '--app-id', '1'];

    await expect(import('../payload/.agent/scripts/setup-repo.mjs')).rejects.toThrow('exit 1');
    expect(calls).toEqual([['apiList', 'git/matching-refs/heads/agent']]);
    expect(errors.join('\n')).toContain('The repo has a branch named agent.');
    expect(errors.join('\n')).toContain('re-run setup-repo.mjs');
  });
});
