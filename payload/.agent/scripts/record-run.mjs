import { existsSync, readFileSync } from 'node:fs';
import { roundOf } from './lib/decide.mjs';
import { api, labelNames } from './lib/github.mjs';
import { RUN_FIELDS, makeRecord, summarizeExecution } from './lib/metrics.mjs';
import { appendLines } from './lib/store.mjs';

if (process.env.CONFIG_METRICS === 'false') {
  console.log('Metrics are off in the config.');
  process.exit(0);
}
const { ISSUE, PR, STAGE_NAME, STARTED_AT, RESULT, EXECUTION_FILE, CONFIG_AGENT_LOGIN: login = 'api' } = process.env;

try {
  const messages = EXECUTION_FILE && existsSync(EXECUTION_FILE) ? JSON.parse(readFileSync(EXECUTION_FILE, 'utf8')) : [];
  const summary = summarizeExecution(messages);
  // A subscription has no per-run bill, so its cost is an estimate. Every other login is billed.
  const billed = login !== 'oauth';
  // This runs right after the agent step, so its start is now minus its duration.
  const startedAt = summary.duration_ms === null ? STARTED_AT : new Date(Date.now() - summary.duration_ms).toISOString();
  appendLines('runs.jsonl', [
    makeRecord(RUN_FIELDS, {
      // A manual PR review has no issue.
      issue: ISSUE ? Number(ISSUE) : null,
      pr: PR ? Number(PR) : null,
      stage: STAGE_NAME,
      round: PR ? roundOf(labelNames(api(`pulls/${PR}`))) : 0,
      started_at: startedAt,
      result: RESULT,
      login_type: login,
      cost_kind: billed ? 'billed' : 'estimated',
      ...summary,
    }),
  ]);
} catch (error) {
  // Metrics must never fail the pipeline.
  console.log(`Metrics were not recorded: ${error.message}`);
}
