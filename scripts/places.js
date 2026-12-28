// Creates the list of districts, municipalities and parishes, with the codes of the tax office, such as "11 - Lisboa".
// The names come from the official map (CAOP). The codes come from the table of parishes of the tax office, of 2015, as
// text (pdftotext -enc UTF-8 -layout), and from the table of the parishes that were restored in 2025.
// Usage: node scripts/places.js <Areas_Freguesia_CAOP<year>.csv> <TabelaFreguesias.txt> <restored parishes>.xlsx
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';

const [mapFile, codesFile, restoredFile] = process.argv.slice(2);
const version = Number(/CAOP(\d{4})/.exec(path.basename(mapFile ?? ''))?.[1]);
if (!version || !codesFile || !restoredFile) {
  console.error('Usage: node scripts/places.js <Areas_Freguesia_CAOP<year>.csv> <TabelaFreguesias.txt> <restored parishes>.xlsx');
  process.exit(1);
}

/** The districts of the tax office. It divides the islands in four, which the map does not have. */
const DISTRICTS = {
  '01': 'Aveiro', '02': 'Beja', '03': 'Braga', '04': 'Bragança', '05': 'Castelo Branco', '06': 'Coimbra', '07': 'Évora', '08': 'Faro', '09': 'Guarda', 10: 'Leiria', 11: 'Lisboa',
  12: 'Portalegre', 13: 'Porto', 14: 'Santarém', 15: 'Setúbal', 16: 'Viana do Castelo', 17: 'Vila Real', 18: 'Viseu', 19: 'Angra do Heroísmo', 20: 'Horta', 21: 'Ponta Delgada', 22: 'Funchal',
};
const ISLANDS = { 'Região Autónoma dos Açores': ['19', '20', '21'], 'Região Autónoma da Madeira': ['22'] };
/** Municipalities with another name in the tax office. */
const OTHER_NAMES = { 'Calheta de São Jorge': 'Calheta', 'Praia da Vitória': 'Vila Praia da Vitória' };

/** A name without accents, abbreviations and small words, which are not the same in both tables. */
const words = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/\bn\. ?s\. ?|\bnossa sra\.? /g, 'nossa senhora ').replace(/\bv\. ?n\. ?/g, 'vila nova ').replace(/\bst\./g, 'santo ').replace(/\bs\. ?/g, 'sao ').replace(/\bd\. /g, 'dona ')
  .replace(/\buniao (das |de )?freg(uesias)?\b/g, '').split(/[^a-z0-9]+/).filter((word) => word && !/^(de|da|do|das|dos|e|a|o)$/.test(word));
const same = (a, b) => words(a).join(' ') === words(b).join(' ');
/** How much two names have in common, from 0 to 1. */
function likeness(a, b) {
  const [first, second] = [new Set(words(a)), new Set(words(b))];
  return (2 * [...first].filter((word) => second.has(word)).length) / (first.size + second.size);
}

const [head, ...lines] = (await readFile(mapFile, 'utf8')).replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean)
  .map((line) => line.split(';').map((value) => value.replace(/^"|"$/g, '').trim()));
const [region, district, municipality, parish] = ['nuts1_dsg', 'distrito_ilha_dsg', 'município_dsg', 'freguesia_dsg'].map((name) => {
  const index = head.indexOf(name);
  if (index < 0) throw new Error(`The table has no column "${name}"`);
  return index;
});

/** The parishes of the tax office: { "1306": { name, parishes: { "01": name } } }. */
const offices = {};
for (const line of (await readFile(codesFile, 'utf8')).split(/\r?\n/)) {
  const [, name, code, number, title] = /^\s*(.*?)\s*\b(\d\d \d\d) ([\dA-Z]{2}) (\S.*?)\s*$/.exec(line) ?? [];
  if (!code) continue;
  const office = offices[code.replace(' ', '')] ??= { name: '', parishes: {} };
  office.name ||= name.replace(/ \((açores|madeira|algarve)\)$/i, '');
  if (!/\(EXTINTA\)$/.test(title)) office.parishes[number] = title;
}

const sheet = unzipSync(await readFile(restoredFile));
const plain = (xml) => xml.replace(/<[^>]+>/g, '').replaceAll('&amp;', '&');
const strings = [...strFromU8(sheet['xl/sharedStrings.xml']).matchAll(/<si>(.*?)<\/si>/gs)].map(([, text]) => plain(text));
const rows = [...strFromU8(sheet['xl/worksheets/sheet1.xml']).matchAll(/<row .*?<\/row>/gs)].map(([row]) =>
  [...row.matchAll(/<c ([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)].map(([, attributes, cell = '']) => {
    const value = /<v>(.*?)<\/v>/.exec(cell)?.[1] ?? '';
    return /t="s"/.test(attributes) ? strings[value] : value;
  })).filter((row) => /^\d\d$/.test(row[9]));
// A restored parish has a new code, and the union it was in no longer exists.
for (const row of rows) delete offices[row[5] + row[6]].parishes[row[7]];
for (const row of rows) offices[row[9] + row[10]].parishes[row[11]] = row[12];

const municipalities = Map.groupBy(lines, (line) => `${line[region] === 'Continente' ? line[district] : line[region]}/${line[municipality]}`);
const districts = {};
for (const [key, list] of municipalities) {
  const [place, name] = key.split('/');
  const inside = ISLANDS[place] ?? Object.keys(DISTRICTS).filter((code) => DISTRICTS[code] === place);
  const codes = Object.keys(offices).filter((code) => inside.includes(code.slice(0, 2)) && same(offices[code].name, OTHER_NAMES[name] ?? name));
  if (codes.length !== 1) throw new Error(`${key} has ${codes.length} codes`);
  const [code] = codes;
  const left = new Map(Object.entries(offices[code].parishes));
  const found = {};
  const names = list.map((line) => line[parish]);
  for (const title of names) {
    const [number] = [...left].find(([, other]) => same(other, title)) ?? [];
    if (!number) continue;
    found[title] = number;
    left.delete(number);
  }
  // The others are written in another way. They are shown, to be checked.
  const pairs = names.filter((title) => !found[title]).flatMap((title) => [...left].map(([number, other]) => ({ title, number, other, value: likeness(title, other) })))
    .toSorted((a, b) => b.value - a.value);
  for (const { title, number, other, value } of pairs) {
    if (found[title] || !left.has(number)) continue;
    found[title] = number;
    left.delete(number);
    console.log(`${value.toFixed(2)}  ${name}: ${title} = ${number} ${other}`);
  }
  for (const title of names) if (!found[title]) throw new Error(`${key}/${title} has no code`);
  for (const [number, other] of left) console.log(`not used  ${name}: ${number} ${other}`);
  const office = `${code.slice(0, 2)} - ${DISTRICTS[code.slice(0, 2)]}`;
  (districts[office] ??= {})[`${code.slice(2)} - ${name}`] = names.map((title) => `${found[title]} - ${title}`).sort();
}

const sorted = (object) => Object.entries(object).sort(([a], [b]) => (a < b ? -1 : 1));
// One municipality in each line, so that the changes of a new version can be read.
const text = sorted(districts).map(([name, inside]) => `    ${JSON.stringify(name)}: {\n${sorted(inside)
  .map(([key, parishes]) => `      ${JSON.stringify(key)}: ${JSON.stringify(parishes)}`).join(',\n')}\n    }`).join(',\n');
await writeFile(new URL('../server/catalog/places.json', import.meta.url), `{
  "version": ${version},
  "source": "Carta Administrativa Oficial de Portugal ${version}, Direção-Geral do Território, https://www.dgterritorio.gov.pt/cartografia/cartografia-tematica/caop",
  "licence": "CC BY 4.0, https://creativecommons.org/licenses/by/4.0/",
  "codes": "Tabela de Freguesias, Autoridade Tributária e Aduaneira, https://www.portaldasfinancas.gov.pt/pt/download/TabelaFreguesias.pdf",
  "districts": {
${text}
  }
}
`);
console.log(`${lines.length} parishes, ${municipalities.size} municipalities, ${Object.keys(districts).length} districts.`);
