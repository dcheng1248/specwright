// Runs features.screenshots.backend while take-screenshots photographs one side (the PR or the target branch).
// Readiness is a TCP connect to backend_ready (host:port): it works for any server, HTTP or not, such as a
// websocket-only server with no health URL. A screen that needs more than an open port waits with `waitFor`.
import { spawn, spawnSync } from 'node:child_process';
import { connect } from 'node:net';
import { parseAddress } from './config.mjs';

const TAIL_LINES = 20;
const KEEP_CHARS = 64 * 1024;
const POLL_MS = 250;
const STOP_GRACE_MS = 5000;
const WINDOWS = process.platform === 'win32';

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** A backend that did not become ready. `tail` holds the last lines it printed. */
export class BackendError extends Error {
  constructor(message, tail) {
    super(tail ? `${message} Last output:\n\n\`\`\`\n${tail}\n\`\`\`` : `${message} It printed nothing.`);
    this.name = 'BackendError';
    this.tail = tail;
  }
}

/** Whether something accepts TCP connections at host:port. */
export function canConnect(host, port, timeoutMs = 1000) {
  return new Promise((done) => {
    const socket = connect({ host, port });
    const finish = (result) => {
      socket.destroy();
      done(result);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

/**
 * Starts `command` in a shell from `cwd`, in its own process group, and resolves once `ready` (host:port)
 * accepts connections. Resolves to `{ stop }`, which stops the whole group. Rejects with a BackendError,
 * after stopping what it started, if the backend exits first, is not ready within `timeout` seconds,
 * or something else already listens at `ready`.
 */
export async function startBackend({ command, cwd, ready, timeout, log = () => {} }) {
  const { host, port } = parseAddress(ready) ?? {};
  if (!port) throw new BackendError(`backend_ready ${ready} is not host:port.`, '');
  if (await canConnect(host, port)) {
    throw new BackendError(`Something already listens at ${ready}, so the backend's port is already in use.`, '');
  }

  const child = spawn(command, { cwd, shell: true, detached: !WINDOWS, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let output = '';
  const keep = (chunk) => {
    log(chunk);
    output = (output + chunk).slice(-KEEP_CHARS);
  };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  let exit = null;
  const exited = new Promise((done) => {
    child.once('exit', (code, signal) => done((exit = { code, signal })));
    child.once('error', (error) => {
      keep(`${error.message}\n`);
      done((exit = { code: null, signal: null }));
    });
  });
  // 'close' waits for the output pipes too, which a still-running grandchild can hold open.
  const closed = new Promise((done) => child.once('close', done));
  const tail = () => output.trimEnd().split(/\r?\n/).slice(-TAIL_LINES).join('\n');

  const signal = (name) => {
    if (WINDOWS) {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      return;
    }
    try {
      process.kill(-child.pid, name);
    } catch {
      // The group is already gone.
    }
  };
  // Waits until the shell has exited and nothing listens at `ready`, so the next side can reuse the port.
  const gone = async (ms) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (exit && !(await canConnect(host, port, 200))) return true;
      await Promise.race([sleep(POLL_MS), exited]);
      if (exit) await sleep(50);
    }
    return false;
  };
  let stopping = null;
  const stop = () => {
    stopping ??= (async () => {
      if (child.pid === undefined) return;
      signal('SIGTERM');
      if (await gone(STOP_GRACE_MS)) return;
      signal('SIGKILL');
      await gone(STOP_GRACE_MS);
    })();
    return stopping;
  };

  const deadline = Date.now() + timeout * 1000;
  for (;;) {
    if (exit) {
      const how = exit.signal ? `was killed by ${exit.signal}` : `exited with code ${exit.code}`;
      await Promise.race([closed, sleep(500)]);
      await stop();
      throw new BackendError(`The screenshot backend \`${command}\` ${how} before it was ready at ${ready}.`, tail());
    }
    if (await canConnect(host, port)) return { stop };
    if (Date.now() >= deadline) {
      await stop();
      throw new BackendError(`The screenshot backend \`${command}\` was not ready at ${ready} after ${timeout} s.`, tail());
    }
    await Promise.race([sleep(POLL_MS), exited]);
  }
}

/** Starts the backend, runs `work`, and stops the backend whether `work` succeeds or throws. */
export async function withBackend(options, work) {
  const backend = await startBackend(options);
  try {
    return await work();
  } finally {
    await backend.stop();
  }
}

/** Manifest entries marking every scenario failed because the backend did not start. */
export const backendFailure = (scenarios, error) =>
  scenarios.map((scenario) => ({ name: scenario.name, description: scenario.description, error: error.message }));
