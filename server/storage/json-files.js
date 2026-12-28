import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const RETRIES = 8;

/** Windows refuses to replace a file while another program (antivirus, Dropbox) has it open, so try for about 2 seconds. */
async function replace(temporary, file) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await rename(temporary, file);
    } catch (error) {
      if (attempt > RETRIES || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      await wait(attempt * 50);
    }
  }
}

/**
 * Storage adapter that keeps each document in its own JSON file: "years/2030" is <dataDir>/years/2030.json.
 *
 * This is the only module that knows where data is kept. To use a database, write an adapter with the
 * same five functions and pass it to createStore(). test/storage.test.js checks what they must do.
 *
 *   read(key)            the document, or null when it does not exist
 *   write(key, value)    creates or replaces a document
 *   update(key, change)  saves what change(current) returns; updates never overlap
 *   remove(key)          deletes a document, if it exists
 *   keys(prefix)         the keys that start with prefix, sorted
 */
export function createJsonFiles(dataDir) {
  const fileOf = (key) => path.join(dataDir, `${key}.json`);
  let queue = Promise.resolve();

  async function read(key) {
    let text;
    try {
      text = await readFile(fileOf(key), 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    try {
      return JSON.parse(text);
    } catch {
      // Never fall back to defaults here: the next save would erase the user's data.
      throw new Error(`Invalid JSON in ${fileOf(key)}`);
    }
  }

  // Write to a temporary file first, so an interruption never leaves half a file.
  async function save(key, value) {
    const file = fileOf(key);
    await mkdir(path.dirname(file), { recursive: true });
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
      await replace(temporary, file);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  // Changes run one at a time so that parallel requests cannot overwrite each other.
  function inOrder(action) {
    const run = queue.then(action);
    queue = run.catch(() => {});
    return run;
  }

  return {
    read,
    write: (key, value) => inOrder(() => save(key, value)),
    remove: (key) => inOrder(() => rm(fileOf(key), { force: true })),
    update: (key, change) => inOrder(async () => save(key, change(await read(key)))),

    async keys(prefix) {
      let files = [];
      try {
        files = await readdir(dataDir, { recursive: true });
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      return files
        .filter((name) => name.endsWith('.json'))
        .map((name) => name.slice(0, -'.json'.length).replaceAll(path.sep, '/'))
        .filter((key) => key.startsWith(prefix))
        .sort();
    },
  };
}
