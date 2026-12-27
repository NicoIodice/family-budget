// Remembers what each change replaced, so that it can be undone while the application is running.
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { ValidationError } from './schema.js';

const KEPT = 30;
const isKept = (key) => !key.startsWith('catalog/'); // names typed by hand can stay in the lists

/** Wraps a storage. Everything written inside run() belongs to one change; keep() returns the id that undoes it. */
export function createHistory(storage) {
  const current = new AsyncLocalStorage();
  let changes = [];

  const note = (key, before, after) => {
    const documents = current.getStore();
    if (!documents || !isKept(key)) return;
    documents.set(key, { before: documents.has(key) ? documents.get(key).before : JSON.stringify(before), after: JSON.stringify(after) });
  };

  return {
    storage: {
      read: storage.read,
      keys: storage.keys,
      async write(key, value) {
        const before = await storage.read(key);
        await storage.write(key, value);
        note(key, before, value);
      },
      async remove(key) {
        const before = await storage.read(key);
        await storage.remove(key);
        note(key, before, null);
      },
      async update(key, change) {
        let before;
        let after;
        await storage.update(key, (saved) => {
          before = structuredClone(saved);
          after = change(saved);
          return after;
        });
        note(key, before, after);
      },
    },

    run(action) {
      const documents = new Map();
      const keep = () => {
        if (!documents.size) return null;
        const id = randomUUID();
        changes = [...changes, { id, documents }].slice(-KEPT);
        return id;
      };
      return current.run(documents, () => action(keep));
    },

    /**
     * Puts back what the last change replaced. An earlier change is refused, because later ones can depend on it, such
     * as a contract on a house. So is one whose documents were changed by something else.
     */
    async undo(id) {
      const change = changes.at(-1);
      if (change?.id !== id) throw new ValidationError('cannotUndo', 409);
      for (const [key, { after }] of change.documents) {
        if (JSON.stringify(await storage.read(key)) !== after) throw new ValidationError('cannotUndo', 409);
      }
      changes = changes.filter((item) => item !== change);
      for (const [key, { before }] of change.documents) {
        const value = JSON.parse(before);
        if (value === null) await storage.remove(key);
        else await storage.write(key, value);
      }
    },

    forget: () => { changes = []; },
  };
}
