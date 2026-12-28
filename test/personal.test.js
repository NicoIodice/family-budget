import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { addedByPatch, findPersonal, personalValues } from '../scripts/personal.js';

async function dataFolder(files) {
  const folder = await mkdtemp(path.join(tmpdir(), 'family-budget-'));
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(folder, name)), { recursive: true });
    await writeFile(path.join(folder, name), JSON.stringify(content));
  }
  return folder;
}

const folder = await dataFolder({
  'household/members.json': { members: [{ id: 'm1', name: 'Zulmira', nif: '299999998' }] },
  'household/vehicles.json': { vehicles: [{ plate: 'ZZ-98-ZZ', registration: { engineSize: 7654, co2: 12 } }] },
  'years/2030/food.json': { entries: [{ amount: 8765.4 }, { amount: 91.37, description: 'Mercearia Fictícia' }, { amount: 5 }, { amount: 0.0043 }] },
  'backup/2030/household/members.json': { members: [{ name: 'Antiga' }] },
  'catalog/providers.json': { providers: [{ name: 'Empresa Conhecida' }] },
});
const values = await personalValues(folder, folder); // the same data twice counts once
const find = (text, known) => findPersonal(values, [{ place: 'a.js', text }], known);

test('names and plates of the family are found in any text, with the line', () => {
  assert.deepEqual(find('first\nconst name = "Zulmira";'), [{ place: 'a.js', line: 2, source: 'household/members.json, name', identifies: true }]);
  for (const text of ['ZZ-98-ZZ', 'zz ZZ98ZZ']) assert.equal(find(text)[0].identifies, true, text);
  for (const text of ['299999998', '299 999 998']) assert.equal(find(text)[0].identifies, true, text);
  assert.deepEqual(find('Zulmirando'), []); // part of another word
});

test('figures are found however they are written, only as a warning', () => {
  for (const text of ['[91.37, 1]', "'91,37'", '7654', '[1, 7654]', '7 654', '7.654', '8765.4', '8 765,40', '8.765,40']) {
    assert.deepEqual(find(text).map(({ identifies }) => identifies), [false], text);
  }
  for (const text of ['191.37', '91.375', '76540', '5', '12', '2030', '0.00']) assert.deepEqual(find(text), [], text);
  assert.equal(find('Mercearia Fictícia')[0].identifies, false);
});

test('only what a commit adds is read, with the number of its line, and not what git writes around it', () => {
  const patch = ['diff --git a/a.js b/a.js', 'index 1..2 100644', '--- a/a.js', '+++ b/a.js', '@@ -7654 +91,37 @@ function zulmira() {', '-Zulmira',
    '+first', '+Zulmira', '@@ -8 +120 @@', '+++ x', 'diff --git a/old.js b/old.js', '--- a/old.js', '+++ /dev/null', '@@ -1 +0,0 @@', '-Zulmira'].join('\n');
  const added = addedByPatch(patch);
  assert.equal(added[0].text.split('\n')[119], '++ x');
  assert.deepEqual(findPersonal(values, added).map(({ place, line }) => [place, line]), [['a.js', 92]]);
});

test('what is published, the backups and the lists of the application are left out', () => {
  assert.deepEqual(find('Zulmira 91.37', 'text with Zulmira and 91,37'), []);
  assert.deepEqual(find('Antiga, Empresa Conhecida'), []);
});
