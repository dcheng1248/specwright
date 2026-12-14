// How agent review findings appear in PR comments. No network or file access here.

/** Starts the comment that lists an agent review's findings. gather-context finds the latest one by it. */
export const FINDINGS_MARKER = '<!-- agent-findings -->';

/** One markdown line per finding, from the review verdict's `findings`. */
export const formatFindings = (findings = []) =>
  findings.map((item) => `- **${item.severity} / ${item.axis}** \`${item.file ?? 'general'}\`: ${item.summary}`).join('\n');
