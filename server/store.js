import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { DEFAULT_CONFIG, ValidationError, validateMember, validatePreferences, validateYear } from './schema.js';

/**
 * JSON file storage:
 *   <dataDir>/config.json        members, line ownership and preferences
 *   <dataDir>/years/<year>.json  one file per budget year
 */
export function createStore(dataDir) {
  const configFile = path.join(dataDir, 'config.json');
  const yearsDir = path.join(dataDir, 'years');
  const yearFile = (year) => path.join(yearsDir, `${year}.json`);
  let queue = Promise.resolve();

  async function readJson(file) {
    let text;
    try {
      text = await readFile(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    try {
      return JSON.parse(text);
    } catch {
      // Never fall back to defaults here: the next save would erase the user's data.
      throw new Error(`Invalid JSON in ${file}`);
    }
  }

  // Write to a temporary file first, so an interruption never leaves half a file.
  async function writeJson(file, value) {
    await mkdir(path.dirname(file), { recursive: true });
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
      await rename(temporary, file);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  async function getConfig() {
    const saved = (await readJson(configFile)) ?? {};
    return {
      ...structuredClone(DEFAULT_CONFIG),
      ...saved,
      preferences: { ...DEFAULT_CONFIG.preferences, ...saved.preferences },
    };
  }

  // Changes run one at a time so that parallel requests cannot overwrite each other.
  function updateConfig(change) {
    const run = queue.then(async () => {
      const config = await getConfig();
      const result = change(config);
      await writeJson(configFile, config);
      return result;
    });
    queue = run.catch(() => {});
    return run;
  }

  function findMember(config, id) {
    const member = config.members.find((item) => item.id === id);
    if (!member) throw new ValidationError('memberNotFound', 404);
    return member;
  }

  return {
    getConfig,

    async listYears() {
      let files = [];
      try {
        files = await readdir(yearsDir);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      return files
        .filter((name) => /^\d{4}\.json$/.test(name))
        .map((name) => Number(name.slice(0, 4)))
        .sort((a, b) => a - b);
    },

    getYear: (year) => readJson(yearFile(year)),
    saveYear: (data) => writeJson(yearFile(data.year), validateYear(data)),

    addMember: (input) => updateConfig((config) => {
      const member = { id: randomUUID(), ...validateMember(input, config.members) };
      config.members.push(member);
      return member;
    }),

    updateMember: (id, input) => updateConfig((config) => {
      const member = findMember(config, id);
      return Object.assign(member, validateMember(input, config.members.filter((item) => item.id !== id)));
    }),

    /** Removes the member; lines they owned go back to being shared. */
    removeMember: (id) => updateConfig((config) => {
      findMember(config, id);
      config.members = config.members.filter((item) => item.id !== id);
      for (const [line, owner] of Object.entries(config.owners)) {
        if (owner === id) delete config.owners[line];
      }
    }),

    /** Assigns a budget line to a member, or to the whole family with null. */
    setOwner: (line, memberId) => updateConfig((config) => {
      if (!/^(revenues|expenses):[a-z0-9-]+$/.test(line ?? '')) throw new ValidationError('invalidLine');
      if (memberId === null) {
        delete config.owners[line];
      } else {
        findMember(config, memberId);
        config.owners[line] = memberId;
      }
      return config.owners;
    }),

    updatePreferences: (input) => updateConfig((config) =>
      Object.assign(config.preferences, validatePreferences(input))),
  };
}
