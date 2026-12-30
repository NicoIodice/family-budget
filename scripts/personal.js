// Finds values of the family's own data that were copied into the code, its tests or its commits.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

/** What says who the family is. These are never accepted; any other text or number may be a coincidence. */
const IDENTIFIES = { 'members.json': ['name', 'firstName', 'lastName', 'nickname', 'nif'], 'properties.json': ['name', 'description', 'buildingId', 'street', 'postalCode'], 'vehicles.json': ['plate', 'chassis', 'notes'] };
const TEXTS = ['name', 'description', 'notes', 'title', 'provider', 'model', 'version', 'color', 'source', 'parish', 'locality', 'municipality'];
const SKIPPED = ['backup', 'catalog']; // the same data again, and lists that come with the application

const NUMBER = /\d{1,3}(?:[ .]\d{3})+(?:,\d+)?(?!\d)|\d+(?:[.,]\d+)?/g;

/** A number that is unlikely to be there by chance: with cents, or large and not a year. */
const isTelling = (value) => (Number.isInteger(value) ? value >= 1000 && !(value >= 1900 && value <= 2100) : value >= 100 || /\.\d{2,}$/.test(String(value)));

/** Every way a number is written in the code: 1234.5, 1234,50, 1 234,50 and 1.234,50. */
function writtenAs(value) {
  const forms = [String(value), value.toFixed(2)].filter((text) => Number(text) === value).flatMap((text) => {
    const [whole, cents] = text.split('.');
    const grouped = [' ', '.'].map((separator) => whole.replace(/\B(?=(\d{3})+$)/g, separator));
    return [text, ...[whole, ...grouped].map((start) => (cents ? `${start},${cents}` : start))];
  });
  return [...new Set(forms)];
}

/** Reads data folders. Returns [{ value, source, identifies }], without repeated values. */
export async function personalValues(...folders) {
  const found = new Map();
  const add = (value, source, identifies) => {
    if (!found.has(value) || (identifies && !found.get(value).identifies)) found.set(value, { value, source, identifies });
  };
  const walk = (item, key, file) => {
    if (Array.isArray(item)) item.forEach((child) => walk(child, key, file));
    else if (item && typeof item === 'object') Object.entries(item).forEach(([name, child]) => walk(child, name, file));
    else if (typeof item === 'number') { if (isTelling(Math.abs(item))) add(Math.abs(item), `${file}, ${key}`, false); }
    else if (typeof item === 'string') {
      const text = item.trim();
      const identifies = Boolean(IDENTIFIES[path.basename(file)]?.includes(key));
      if (text.length < (identifies ? 3 : 4) || !(identifies || TEXTS.includes(key))) return;
      add(text, `${file}, ${key}`, identifies);
      if (key === 'nif') add(text.replace(/\B(?=(\d{3})+$)/g, ' '), `${file}, ${key}`, identifies);
      if (key === 'plate') add(text.replace(/[\s-]/g, ''), `${file}, ${key}`, identifies);
    }
  };
  for (const folder of folders) {
    const files = (await readdir(folder, { recursive: true })).map((name) => name.replaceAll('\\', '/'));
    for (const file of files.filter((name) => name.endsWith('.json') && !SKIPPED.includes(name.split('/')[0]))) {
      walk(JSON.parse(await readFile(path.join(folder, file), 'utf8')), '', file);
    }
  }
  return [...found.values()];
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** Builds a function that returns the values written in a text, as whole words or whole numbers. */
function finder(values) {
  const numbers = new Map();
  const texts = [];
  for (const item of values) {
    if (typeof item.value === 'number') writtenAs(item.value).forEach((form) => numbers.set(form, [...numbers.get(form) ?? [], item]));
    else texts.push([new RegExp(`(?<![\\p{L}\\d])${escape(item.value)}(?![\\p{L}\\d])`, 'u'), item]);
  }
  return (text) => new Set([
    ...(text.match(NUMBER) ?? []).flatMap((number) => numbers.get(number) ?? []),
    ...texts.filter(([pattern, item]) => text.includes(item.value) && pattern.test(text)).map(([, item]) => item),
  ]);
}

/**
 * What a patch adds to each file: [{ place, text }]. Each line keeps its number in the file. What git writes around
 * them, such as "@@ -1 +1 @@", is left out, because its numbers look like amounts.
 */
export function addedByPatch(patch) {
  const files = [];
  let next = null; // the number of the next line, inside a part of the patch
  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) next = null;
    else if (next === null && line.startsWith('+++ ')) files.push({ place: line.slice(4).replace(/^b\//, ''), lines: [] });
    else if (line.startsWith('@@ ')) next = Number(/ \+(\d+)/.exec(line)[1]);
    else if (next !== null && line.startsWith('+')) { files.at(-1).lines[next - 1] = line.slice(1); next += 1; }
  }
  return files.map(({ place, lines }) => ({ place, text: lines.join('\n') }));
}

/**
 * Looks for the values in texts: [{ place, text }]. What "known" already has, the code that is published, is left out,
 * because the words of the application are also in the data. Returns [{ place, line, source, identifies }].
 */
export function findPersonal(values, texts, known = '') {
  const published = finder(values)(known);
  const find = finder(values.filter((item) => !published.has(item)));
  return texts.filter(({ text }) => find(text).size > 0).flatMap(({ place, text }) => text.split('\n').flatMap((line, index) =>
    [...find(line)].map(({ source, identifies }) => ({ place, line: index + 1, source, identifies }))));
}
