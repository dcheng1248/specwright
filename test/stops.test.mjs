// Every stop that needs a person mentions the issue's owner. The labels that mark such a stop may only be added
// through stopForPerson in lib/actions.mjs, or a decide.mjs `stop` action, which applyActions sends there.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleConfig } from './fixture.mjs';

const calls = vi.hoisted(() => ({ labels: [], comments: [], reviews: [], assigned: [] }));

vi.mock('../payload/.agent/scripts/lib/github.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  api: (path, { method = 'GET', body } = {}) => {
    if (path.endsWith('/assignees')) calls.assigned.push({ method, ...body });
    if (method === 'GET' && /^issues\/\d+$/.test(path)) return { assignees: [{ login: 'outsider' }], labels: [] };
    return {};
  },
  apiList: () => [],
  addLabels: (number, labels) => calls.labels.push({ number, labels }),
  comment: (number, body) => calls.comments.push({ number, body }),
  requestReview: (number, reviewers) => calls.reviews.push({ number, reviewers }),
  prFiles: () => ['packages/core/src/a.ts'],
  getState: () => ({}),
  updateState: () => ({}),
  bumpState: () => ({}),
  removeLabel: () => {},
  setStage: () => {},
  runWorkflow: () => {},
}));

vi.mock('../payload/.agent/scripts/lib/config.mjs', async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, loadConfig: () => {
    const config = sampleConfig();
    config.modules.find((module) => module.name === 'core').owners = ['bob'];
    config.reviewers = ['owner', 'bob'];
    return config;
  } };
});

const { applyActions, stopForPerson } = await import('../payload/.agent/scripts/lib/actions.mjs');
const { failedRound, routeEvent } = await import('../payload/.agent/scripts/lib/decide.mjs');

beforeEach(() => {
  for (const list of Object.values(calls)) list.length = 0;
});

describe('stop actions', () => {
  it('mention the owner and request their review', () => {
    applyActions(failedRound(['review-round:2'], 'review'), { issue: 4, pr: 9, labels: ['review-round:2'] });
    expect(calls.labels).toContainEqual({ number: 9, labels: ['needs-human'] });
    const stop = calls.comments.find((item) => item.number === 9);
    expect(stop.body).toMatch(/^@bob /);
    expect(calls.reviews).toEqual([{ number: 9, reviewers: ['bob'] }]);
    // The outsider assigned to the issue is noted on the issue, and the PR is assigned to the owner.
    expect(calls.comments.find((item) => item.number === 4).body).toContain('`outsider`');
    expect(calls.assigned).toContainEqual({ method: 'POST', assignees: ['bob'] });
  });

  it('a guard failure mentions the owner', () => {
    const actions = routeEvent({
      kind: 'ci', pr: { isAgent: true, labels: ['stage:agent-review'], headSha: 's' }, sha: 's', conclusion: 'failure',
      failedJobs: ['agent-guard-harness'],
    });
    applyActions(actions, { issue: 4, pr: 9, labels: ['stage:agent-review'] });
    expect(calls.comments.find((item) => item.number === 9).body).toMatch(/^@bob A guard check failed/);
  });

  it('refuse to add a stop label without the helper', () => {
    for (const label of ['needs-human', 'needs-clarification']) {
      expect(() => applyActions([{ type: 'addLabel', label }], { issue: 4, pr: 9, labels: [] })).toThrow();
    }
    expect(() => stopForPerson(9, 'x', { owner: ['bob'], label: 'other' })).toThrow();
  });
});

const SCRIPTS = 'payload/.agent/scripts';
const sources = () =>
  readdirSync(SCRIPTS, { recursive: true })
    .filter((name) => name.endsWith('.mjs'))
    .map((name) => ({ name: name.replaceAll('\\', '/'), text: readFileSync(join(SCRIPTS, name), 'utf8') }));
const STOP = /['"`]needs-(human|clarification)['"`]/;

/** The text of each call to `fn`, up to its closing parenthesis. */
function callsOf(text, fn) {
  const found = [];
  for (let start = text.indexOf(`${fn}(`); start >= 0; start = text.indexOf(`${fn}(`, start + 1)) {
    let depth = 0;
    let end = start + fn.length;
    for (; end < text.length; end += 1) {
      if (text[end] === '(') depth += 1;
      if (text[end] === ')' && --depth === 0) break;
    }
    found.push(text.slice(start, end + 1));
  }
  return found;
}

describe('every stop label goes through the helper', () => {
  it('no script adds needs-human or needs-clarification directly', () => {
    const direct = sources().flatMap(({ name, text }) => [
      ...callsOf(text, 'addLabels').filter((call) => STOP.test(call)).map((call) => `${name}: ${call}`),
      ...text.split('\n').filter((line) => /type: 'addLabel'/.test(line) && STOP.test(line)).map((line) => `${name}: ${line.trim()}`),
    ]);
    expect(direct).toEqual([]);
  });

  it('only stopForPerson adds a label it is given', () => {
    const variable = sources().flatMap(({ name, text }) =>
      callsOf(text, 'addLabels').filter((call) => /\[\s*label\s*\]/.test(call)).map((call) => `${name}: ${call}`),
    );
    expect(variable).toEqual(['lib/actions.mjs: addLabels(number, [label])']);
  });

  it('every stopForPerson call passes the owner', () => {
    const calls = sources()
      .filter(({ name }) => name !== 'lib/actions.mjs')
      .flatMap(({ name, text }) => callsOf(text, 'stopForPerson').map((call) => ({ name, call })));
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter(({ call }) => !/\bowner\b/.test(call))).toEqual([]);
  });

  it('every stop action in decide.mjs carries a message', () => {
    const text = readFileSync(join(SCRIPTS, 'lib/decide.mjs'), 'utf8');
    const stops = text.split('\n').filter((line) => /type: 'stop'/.test(line));
    expect(stops.length).toBeGreaterThan(0);
    expect(stops.filter((line) => !/body/.test(line))).toEqual([]);
  });
});
