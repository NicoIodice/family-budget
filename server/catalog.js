// The companies and vehicles offered in the forms. They come with the application, are copied to the data folder, and
// grow with what the family types.
import vehiclesFile from './catalog/vehicles.json' with { type: 'json' };
import providersFile from './catalog/providers.json' with { type: 'json' };
import placesFile from './catalog/places.json' with { type: 'json' };

/** The parishes of Portugal by district and municipality. What is typed by hand is not added, so it is not copied. */
export const DISTRICTS = placesFile.districts;

/** Kinds of vehicle that share the makes of cars. The others have their own, in "others". */
const LIKE_A_CAR = ['car', 'van', 'camper'];

const same = (a, b) => a.localeCompare(b, 'pt', { sensitivity: 'base' }) === 0;

/** The list of the application, with what only the saved one has. */
function mergeProviders(saved) {
  const providers = structuredClone(providersFile.providers);
  for (const item of saved?.providers ?? []) {
    const known = providers.find((other) => same(other.name, item.name));
    if (known) known.kinds = [...new Set([...known.kinds, ...item.kinds])];
    else providers.push(item);
  }
  return { ...providersFile, providers };
}

function mergeVehicles(saved) {
  const makes = structuredClone(vehiclesFile.makes);
  for (const [make, models] of Object.entries(saved?.makes ?? {})) makes[make] = [...new Set([...makes[make] ?? [], ...models])];
  const others = structuredClone(vehiclesFile.others);
  for (const [kind, own] of Object.entries(saved?.others ?? {})) {
    others[kind] ??= {};
    for (const [make, models] of Object.entries(own)) others[kind][make] = [...new Set([...others[kind][make] ?? [], ...models])];
  }
  return { ...vehiclesFile, makes, others };
}

const PARTS = { providers: [providersFile, mergeProviders], vehicles: [vehiclesFile, mergeVehicles] };

/** Copies the lists to the data folder, or brings the saved ones up to date without losing what was added. */
export async function prepareCatalog(storage) {
  for (const [name, [file, merge]] of Object.entries(PARTS)) {
    const saved = await storage.read(`catalog/${name}`);
    if (saved?.version !== file.version) await storage.write(`catalog/${name}`, merge(saved));
  }
}

export function createCatalog(storage) {
  const read = async (name) => (await storage.read(`catalog/${name}`)) ?? structuredClone(PARTS[name][0]);
  return {
    async getCatalog() {
      const [{ providers }, { makes, others = {} }] = await Promise.all([read('providers'), read('vehicles')]);
      return { providers, makes, others };
    },

    /** Remembers a company that was typed by hand. */
    async learnProvider(name, kind) {
      const catalog = await read('providers');
      const known = catalog.providers.find((item) => same(item.name, name));
      if (known?.kinds.includes(kind)) return;
      if (known) known.kinds.push(kind);
      else catalog.providers.push({ name, kinds: [kind], added: true });
      await storage.write('catalog/providers', catalog);
    },

    async learnVehicle(kind, make, model) {
      const catalog = await read('vehicles');
      const makes = LIKE_A_CAR.includes(kind) ? catalog.makes : ((catalog.others ??= {})[kind] ??= {});
      const known = Object.keys(makes).find((item) => same(item, make)) ?? make;
      const models = makes[known] ?? [];
      if (models.some((item) => same(item, model))) return;
      makes[known] = [...models, model];
      await storage.write('catalog/vehicles', catalog);
    },
  };
}
