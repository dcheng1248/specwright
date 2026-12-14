// The run context for an agent review of a PR you opened yourself. No network or file access here.

/** Issue numbers a PR body closes with GitHub's keywords, such as "Closes #12" or "fixes #3", in order and once each. */
export function linkedIssues(body = '') {
  const numbers = [...body.matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d+)\b/gi)].map((match) => Number(match[1]));
  return [...new Set(numbers)];
}

/**
 * The text of .agent-run/context.md for a manual PR review. `pr` is { number, title, body, author, base },
 * `issues` the linked issues as { number, title, body, author }, and `allowed(login)` whether the pipeline obeys that
 * person. Text by anyone else is left out, so it can't instruct the reviewer.
 */
export function manualContext({ pr, issues, allowed }) {
  const parts = [
    '# Run context\n\nMode: manual-review',
    `## Base branch\n\n${pr.base}. Review \`git diff origin/${pr.base}...HEAD\`. This PR has no plan, brief or tasks; the spec is below.`,
  ];
  if (allowed(pr.author)) parts.push(`## PR #${pr.number}: ${pr.title}\n\n${pr.body ?? ''}`);
  else parts.push(`## PR #${pr.number}\n\nThe description is left out: ${pr.author} is not an owner or reviewer. Review the code on its own.`);
  for (const issue of issues.filter((item) => allowed(item.author))) {
    parts.push(`## Linked issue #${issue.number}: ${issue.title}\n\n${issue.body ?? ''}`);
  }
  return `${parts.join('\n\n')}\n`;
}
