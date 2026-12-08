// A stand-in backend for test/backend.test.mjs.
// Usage: node fake-backend.mjs <port> <mode>. Modes: ok (listens at once), slow (listens after 500 ms),
// crash (exits with an error), never (runs but never listens).
import { createServer } from 'node:http';

const [port, mode = 'ok'] = process.argv.slice(2);
console.log(`fake backend starting in ${mode} mode`);
const listen = () => createServer((request, response) => response.end('ok')).listen(Number(port), '127.0.0.1', () => console.log('listening'));
if (mode === 'crash') {
  console.error('boom: could not open the workspace');
  process.exit(3);
} else if (mode === 'never') {
  console.log('still loading');
  setInterval(() => {}, 1000);
} else if (mode === 'slow') {
  setTimeout(listen, 500);
} else {
  listen();
}
