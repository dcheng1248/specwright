import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BackendError, backendFailure, canConnect, startBackend, withBackend } from '../payload/.agent/scripts/lib/backend.mjs';

const FAKE = resolve('test/fixtures/fake-backend.mjs');

const freePort = () =>
  new Promise((done) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });

const options = (port, mode, extra = {}) => ({
  command: `node "${FAKE}" ${port} ${mode}`,
  cwd: process.cwd(),
  ready: `127.0.0.1:${port}`,
  timeout: 10,
  ...extra,
});

describe('screenshot backend', () => {
  it('starts the backend, waits until it is ready, and stops it afterwards', async () => {
    const port = await freePort();
    const body = await withBackend(options(port, 'slow'), async () => (await fetch(`http://127.0.0.1:${port}/`)).text());
    expect(body).toBe('ok');
    expect(await canConnect('127.0.0.1', port)).toBe(false);
  });

  it('stops the backend when capturing fails, so the next side can use the port', async () => {
    const port = await freePort();
    await expect(
      withBackend(options(port, 'ok'), async () => {
        throw new Error('capture failed');
      }),
    ).rejects.toThrow('capture failed');
    expect(await canConnect('127.0.0.1', port)).toBe(false);
    await withBackend(options(port, 'ok'), async () => expect(await canConnect('127.0.0.1', port)).toBe(true));
  });

  it('gives up after the timeout and reports the last lines of output', async () => {
    const port = await freePort();
    const started = Date.now();
    const error = await startBackend(options(port, 'never', { timeout: 1 })).catch((caught) => caught);
    expect(error).toBeInstanceOf(BackendError);
    expect(error.message).toContain(`not ready at 127.0.0.1:${port} after 1 s`);
    expect(error.message).toContain('still loading');
    expect(Date.now() - started).toBeLessThan(8000);
  });

  it('reports a backend that exits before it is ready', async () => {
    const port = await freePort();
    const error = await startBackend(options(port, 'crash')).catch((caught) => caught);
    expect(error).toBeInstanceOf(BackendError);
    expect(error.message).toContain('exited with code 3 before it was ready');
    expect(error.message).toContain('boom: could not open the workspace');
  });

  it('refuses to start when something already listens on the ready address', async () => {
    const port = await freePort();
    await withBackend(options(port, 'ok'), async () => {
      const error = await startBackend(options(port, 'ok')).catch((caught) => caught);
      expect(error).toBeInstanceOf(BackendError);
      expect(error.message).toContain('already in use');
    });
  });

  it('marks every scenario failed with the backend error', () => {
    const scenarios = [{ name: 'a', description: 'A', steps: [] }, { name: 'b', description: 'B', steps: [] }];
    expect(backendFailure(scenarios, new BackendError('Backend down.', 'last line'))).toEqual([
      { name: 'a', description: 'A', error: 'Backend down. Last output:\n\n```\nlast line\n```' },
      { name: 'b', description: 'B', error: 'Backend down. Last output:\n\n```\nlast line\n```' },
    ]);
  });
});
