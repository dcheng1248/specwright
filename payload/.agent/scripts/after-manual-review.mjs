// Reports the agent review of a PR you opened yourself: the `agent-review` status on the reviewed commit and one comment.
// No labels, stages, rounds, merge or code gate; those belong to agent PRs.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { runUrl, setCommitStatus } from './lib/actions.mjs';
import { REQUIRED_REVIEW_HELPERS, checkHelpers } from './lib/enforce.mjs';
import { FINDINGS_MARKER, formatFindings } from './lib/findings.mjs';
import { comment } from './lib/github.mjs';
import { summarizeExecution } from './lib/metrics.mjs';

const { PR: pr, REVIEWED_SHA: sha, VERDICT: raw, EXECUTION_FILE } = process.env;
const short = sha.slice(0, 7);
const again =
  process.env.CONFIG_REVIEW_MANUAL_PR === 'auto'
    ? 'Push a fix and the review runs again once CI passes, or comment `/review`.'
    : 'Push a fix, then comment `/review` again.';

let verdict = null;
try {
  verdict = JSON.parse(raw);
} catch {
  // Handled below.
}

const messages = EXECUTION_FILE && existsSync(EXECUTION_FILE) ? JSON.parse(readFileSync(EXECUTION_FILE, 'utf8')) : [];
const shortfall = checkHelpers(summarizeExecution(messages).subagent_calls, REQUIRED_REVIEW_HELPERS, 'review');
const problem = !['pass', 'changes'].includes(verdict?.verdict) ? 'Agent review did not return a verdict.' : shortfall;
if (problem) {
  setCommitStatus(sha, 'failure', 'Agent review did not finish');
  comment(pr, `${problem} The \`agent-review\` check failed on ${short}. Comment \`/review\` to try again.\n\nRun: ${runUrl()}`);
  // report-failure.mjs runs next and must not comment a second time.
  if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, 'REVIEW_REPORTED=true\n');
  process.exit(1);
}

const findings = verdict.findings ?? [];
const risk = verdict.risk ?? 'low';
if (verdict.verdict === 'pass') {
  setCommitStatus(sha, 'success', 'Agent review passed');
  const notes = findings.length > 0 ? `\n\nMinor notes:\n\n${formatFindings(findings)}` : '';
  comment(pr, `Agent review passed on ${short}, rated ${risk} risk. The \`agent-review\` check is green on that commit.${notes}`);
} else {
  setCommitStatus(sha, 'failure', 'Agent review found problems');
  comment(pr, `${FINDINGS_MARKER}\nAgent review found problems on ${short}, rated ${risk} risk.\n\n${formatFindings(findings)}\n\n${again}`);
}
