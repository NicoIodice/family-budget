// Creates the list of districts, municipalities and parishes from the table of parishes of the official map (CAOP).
// Usage: node scripts/places.js <Areas_Freguesia_CAOP<year>.csv>
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const [file] = process.argv.slice(2);
const version = Number(/CAOP(\d{4})/.exec(path.basename(file ?? ''))?.[1]);
if (!version) {
  console.error('Usage: node scripts/places.js <Areas_Freguesia_CAOP<year>.csv>');
  process.exit(1);
}

const [head, ...lines] = (await readFile(file, 'utf8')).replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean)
  .map((line) => line.split(';').map((value) => value.replace(/^"|"$/g, '').trim()));
const [region, district, municipality, parish] = ['nuts1_dsg', 'distrito_ilha_dsg', 'município_dsg', 'freguesia_dsg'].map((name) => {
  const index = head.indexOf(name);
  if (index < 0) throw new Error(`The table has no column "${name}"`);
  return index;
});

const districts = {};
for (const line of lines) {
  // The islands have no districts: their municipalities are together in the autonomous region.
  const name = line[region] === 'Continente' ? line[district] : line[region];
  ((districts[name] ??= {})[line[municipality]] ??= []).push(line[parish]);
}

const { compare } = new Intl.Collator('pt');
const sorted = (object) => Object.entries(object).sort(([a], [b]) => compare(a, b));
// One municipality in each line, so that the changes of a new version can be read.
const text = sorted(districts).map(([name, municipalities]) => `    ${JSON.stringify(name)}: {\n${sorted(municipalities)
  .map(([key, parishes]) => `      ${JSON.stringify(key)}: ${JSON.stringify(parishes.sort(compare))}`).join(',\n')}\n    }`).join(',\n');
await writeFile(new URL('../server/catalog/places.json', import.meta.url), `{
  "version": ${version},
  "source": "Carta Administrativa Oficial de Portugal ${version}, Direção-Geral do Território, https://www.dgterritorio.gov.pt/cartografia/cartografia-tematica/caop",
  "licence": "CC BY 4.0, https://creativecommons.org/licenses/by/4.0/",
  "districts": {
${text}
  }
}
`);
console.log(`${lines.length} parishes, ${Object.values(districts).flatMap(Object.keys).length} municipalities, ${Object.keys(districts).length} districts and regions.`);
