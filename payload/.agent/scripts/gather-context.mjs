// Writes .agent-run/context.md. Only text from allowed reviewers and this pipeline goes in.
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parseReviewers, reviewsToAddress } from './lib/decide.mjs';
import { FINDINGS_MARKER } from './lib/findings.mjs';
import { api, apiList, getState, repo } from './lib/github.mjs';
import { linkedIssues, manualContext } from './lib/manual-context.mjs';

const { ISSUE: issueNumber, PR: prNumber, MODE: mode } = process.env;
const reviewers = parseReviewers(process.env.CONFIG_REVIEWERS);
const allowed = (user) => reviewers.includes(user.login.toLowerCase());
const isBot = (item) => item.user.type === 'Bot';

if (mode === 'manual-review') {
  // A PR you opened yourself: no issue or plan, so the spec is its description and the issues it closes.
  const pr = api(`pulls/${prNumber}`);
  const issues = [];
  for (const number of linkedIssues(pr.body ?? '')) {
    try {
      const item = api(`issues/${number}`);
      if (!item.pull_request) issues.push({ number, title: item.title, body: item.body, author: item.user.login });
    } catch {
      console.log(`Could not read linked issue #${number}, so it is left out.`);
    }
  }
  const context = manualContext({
    pr: { number: pr.number, title: pr.title, body: pr.body, author: pr.user.login, base: pr.base.ref },
    issues,
    allowed: (login) => allowed({ login }),
  });
  mkdirSync('.agent-run', { recursive: true });
  writeFileSync('.agent-run/context.md', context);
  process.exit(0);
}

const parts = [`# Run context\n\nMode: ${mode}`];

const issue = api(`issues/${issueNumber}`);
if (!allowed(issue.user)) throw new Error('Issue author is not an allowed reviewer');
parts.push(`## Issue #${issue.number}: ${issue.title}\n\n${issue.body ?? ''}`);

const comments = apiList(`issues/${issueNumber}/comments`);
const history = comments.filter(
  (item) => (isBot(item) && item.body.startsWith('<!-- agent-questions -->')) || (allowed(item.user) && /^\s*\/answer\b/.test(item.body)),
);
if (history.length > 0) {
  parts.push(`## Questions and your answers\n\n${history.map((item) => item.body).join('\n\n---\n\n')}`);
}

if (prNumber) {
  const reviews = apiList(`pulls/${prNumber}/reviews`).filter((item) => allowed(item.user) && item.state !== 'PENDING');
  if (mode === 'resume') {
    const { tasksDone = 0, tasksTotal } = getState(prNumber);
    const total = tasksTotal ? ` of ${tasksTotal}` : '';
    parts.push(`## Progress\n\nTasks 1–${tasksDone}${total} are already on this branch and passed their task reviews. Start at Task ${tasksDone + 1}.`);
  }
  if (['revise', 'human', 'resume'].includes(mode)) {
    // After a failed run the owner reviews again on the same commit, so every review on that commit counts.
    for (const item of reviewsToAddress(reviews)) {
      const inline = apiList(`pulls/${prNumber}/reviews/${item.id}/comments`);
      parts.push(`## Human review (authoritative)\n\n${item.body ?? ''}`);
      for (const note of inline) {
        parts.push(`### Comment ${note.id} on ${note.path}:${note.line ?? note.original_line ?? '?'}\n\n${note.body}`);
      }
    }
  }
  if (mode === 'review') {
    const findings = apiList(`issues/${prNumber}/comments`).filter((item) => isBot(item) && item.body.startsWith(FINDINGS_MARKER)).at(-1);
    if (findings) parts.push(`## Agent review findings\n\n${findings.body}`);
  }
  if (mode === 'ci') {
    const pr = api(`pulls/${prNumber}`);
    const runs = api(`actions/runs?head_sha=${pr.head.sha}&event=pull_request&per_page=20`).workflow_runs;
    const failed = runs.find((run) => run.name === 'CI' && run.conclusion === 'failure');
    if (failed) {
      const log = execFileSync('gh', ['run', 'view', String(failed.id), '--repo', repo(), '--log-failed'], {
        encoding: 'utf8',
        maxBuffer: 50 * 1024 * 1024,
      });
      parts.push(`## Failed CI log (last 200 lines)\n\n\`\`\`\n${log.split('\n').slice(-200).join('\n')}\n\`\`\``);
    }
  }
}

mkdirSync('.agent-run', { recursive: true });
writeFileSync('.agent-run/context.md', `${parts.join('\n\n')}\n`);
