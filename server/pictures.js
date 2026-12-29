// The pictures of members, properties and vehicles. Each one is a document of its own, so that it changes without what it shows.
import { randomUUID } from 'node:crypto';
import { ValidationError } from './schema.js';

/** Where the pictures of each list are kept. */
const FOLDERS = { members: 'members', houses: 'properties', cars: 'vehicles' };
export const MAX_PICTURE = 1_000_000;

/** The type is read from the first bytes, because what a file says about itself can be wrong. */
const TYPES = [
  ['image/jpeg', (bytes) => bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))],
  ['image/png', (bytes) => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ['image/webp', (bytes) => bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP'],
];

function readPicture(image) {
  const [, data] = /^data:image\/[a-z]+;base64,([A-Za-z0-9+/]+={0,2})$/.exec(typeof image === 'string' ? image : '') ?? [];
  const bytes = Buffer.from(data ?? '', 'base64');
  const type = TYPES.find(([, matches]) => matches(bytes))?.[0];
  if (!type || bytes.length > MAX_PICTURE) throw new ValidationError('invalidPicture');
  return { type, data };
}

/** The key says whose picture it is and which version, so that a list of them does not read any: images/members/<id>_<version> */
export function createPictures(storage) {
  const folderOf = (list) => {
    if (!Object.hasOwn(FOLDERS, list)) throw new ValidationError('notFound', 404);
    return `images/${FOLDERS[list]}/`;
  };
  const keysOf = async (list, id) => (await storage.keys(`${folderOf(list)}${id}_`));

  async function removePictures(list, id) {
    for (const key of await keysOf(list, id)) await storage.remove(key);
  }

  async function savePicture(list, id, image) {
    const picture = readPicture(image);
    const before = await keysOf(list, id);
    const version = randomUUID();
    await storage.write(`${folderOf(list)}${id}_${version}`, { schemaVersion: 1, ...picture });
    for (const key of before) await storage.remove(key);
    return { version };
  }

  return {
    /** The version of the picture of each item that has one: { members: { <id>: <version> }, houses, cars } */
    async getPictures() {
      const keys = await storage.keys('images/');
      return Object.fromEntries(Object.keys(FOLDERS).map((list) => {
        const folder = folderOf(list);
        return [list, Object.fromEntries(keys.filter((key) => key.startsWith(folder)).map((key) => key.slice(folder.length).split('_')))];
      }));
    },

    async getPicture(list, id, version) {
      const saved = await storage.read(`${folderOf(list)}${id}_${version}`);
      if (!saved) throw new ValidationError('notFound', 404);
      return { type: saved.type, bytes: Buffer.from(saved.data, 'base64') };
    },

    /** Checks the picture that comes with something new, before anything is saved. Gives what saves it, or null. */
    preparePicture(image) {
      if (!image) return null;
      readPicture(image);
      return (list, id) => savePicture(list, id, image);
    },

    savePicture,
    removePictures,
  };
}
