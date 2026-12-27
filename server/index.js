import { createApp } from './app.js';
import { loadSettings } from './config.js';
import { createStore } from './store.js';

const { dataDir, port } = loadSettings();

createApp(createStore(dataDir)).listen(port, '127.0.0.1', () => {
  console.log(`Family Budget: http://localhost:${port}`);
  console.log(`Data folder:   ${dataDir}`);
});
