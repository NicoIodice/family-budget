// Usage: node server/index.js [--open]   (--open shows the site in the default browser)
import { spawn } from 'node:child_process';
import { createApp } from './app.js';
import { loadSettings } from './config.js';
import { createJsonFiles } from './storage/json-files.js';
import { createStore } from './store.js';

const { dataDir, port } = loadSettings();
const url = `http://localhost:${port}`;

function openBrowser() {
  // BROWSER=none is used by the tests.
  if (!process.argv.includes('--open') || process.env.BROWSER === 'none') return;
  const [command, ...args] = {
    win32: ['cmd', '/c', 'start', '', url],
    darwin: ['open', url],
  }[process.platform] ?? ['xdg-open', url];
  spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true })
    .on('error', () => console.log(`Open ${url} in your browser.`))
    .unref();
}

async function isAlreadyRunning() {
  try {
    const state = await (await fetch(`http://127.0.0.1:${port}/api/state`, { signal: AbortSignal.timeout(3000) })).json();
    return Array.isArray(state.years);
  } catch {
    return false;
  }
}

const server = createApp(createStore(createJsonFiles(dataDir)));
server.on('error', async (error) => {
  if (error.code === 'EADDRINUSE' && await isAlreadyRunning()) {
    console.log(`Family Budget is already running: ${url}`);
    openBrowser();
    return;
  }
  console.error(error.code === 'EADDRINUSE'
    ? `Port ${port} is used by another program. Set another PORT in .env.`
    : error.message);
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => {
  console.log(`Family Budget: ${url}`);
  console.log(`Data folder:   ${dataDir}`);
  openBrowser();
});
