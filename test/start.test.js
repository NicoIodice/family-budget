import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { dummyStore } from './helpers/dummy.js';

const script = fileURLToPath(new URL('../server/index.js', import.meta.url));

async function run(t, port, dataDir) {
  const child = spawn(process.execPath, [script, '--open'], {
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, BROWSER: 'none' },
  });
  t.after(() => child.kill());
  let output = '';
  child.stdout.on('data', (data) => { output += data; });
  child.stderr.on('data', (data) => { output += data; });
  return { child, output: () => output };
}

async function occupy(port = 0) {
  const server = net.createServer((socket) => socket.destroy());
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

test('starting twice reuses the running application', async (t) => {
  const { dataDir } = await dummyStore();
  const probe = await occupy();
  const { port } = probe.address();
  await new Promise((resolve) => { probe.close(resolve); });

  const first = await run(t, port, dataDir);
  await once(first.child.stdout, 'data');
  assert.equal((await fetch(`http://localhost:${port}/`)).status, 200);

  const second = await run(t, port, dataDir);
  assert.deepEqual(await once(second.child, 'close'), [0, null]);
  assert.match(second.output(), /already running/);
});

test('a port used by another program gives a clear error', async (t) => {
  const { dataDir } = await dummyStore();
  const other = await occupy();
  t.after(() => other.close());
  const app = await run(t, other.address().port, dataDir);
  assert.deepEqual(await once(app.child, 'close'), [1, null]);
  assert.match(app.output(), /used by another program/);
});
