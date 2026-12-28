// Checks the syntax of every script, and that no personal file or value can reach git.
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv, promisify } from 'node:util';
import { addedByPatch, findPersonal, personalValues } from './personal.js';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 2 ** 29, stdio: ['ignore', 'pipe', 'ignore'] });
const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard')
  .split('\0').filter(Boolean);

const personal = files.filter((file) =>
  /\.(xlsx?|xlsm|csv)$/i.test(file) || /^(data|excel)\//.test(file) || /(^|\/)\.env(\.(?!example$).*)?$/.test(file));
if (personal.length) {
  console.error(`Personal files must not be in git:\n  ${personal.join('\n  ')}`);
  process.exit(1);
}

const scripts = files.filter((file) => file.endsWith('.js'));
const results = await Promise.allSettled(scripts.map((file) => promisify(execFile)(process.execPath, ['--check', file])));
const failures = results.filter((result) => result.status === 'rejected');
failures.forEach(({ reason }) => console.error(reason.stderr || reason.message));
if (failures.length) process.exit(1);
console.log(`${scripts.length} scripts checked, no personal files found.`);

/** The data folders of this folder and of the main one, because a worktree often has a .env for tests. */
function dataFolders() {
  const main = path.dirname(git('rev-parse', '--path-format=absolute', '--git-common-dir').trim());
  const folders = [process.cwd(), main].filter((root) => existsSync(path.join(root, '.env'))).map((root) => {
    const { DATA_DIR } = parseEnv(readFileSync(path.join(root, '.env'), 'utf8'));
    return DATA_DIR && path.resolve(root, DATA_DIR);
  });
  return [...new Set(folders)].filter((folder) => folder && existsSync(folder));
}

const folders = dataFolders();
if (!folders.length) {
  console.log('There is no data folder here, so the code was not compared with real values.');
} else {
  const values = await personalValues(...folders);
  const published = ['origin/main', 'main'].find((name) => { try { return git('rev-parse', '--verify', '--quiet', name); } catch { return false; } });
  // Every place in Portugal is in the list of places, so it says nothing about the family.
  const GENERATED = ['package-lock.json', 'server/catalog/places.json'];
  const generated = (file) => GENERATED.includes(file);
  const others = ['--', '.', ...GENERATED.map((file) => `:!${file}`)];
  const texts = files.filter((file) => !generated(file) && existsSync(file)).map((file) => ({ place: file, text: readFileSync(file, 'utf8') }));
  if (published) {
    // What a commit adds is published with the branch, even when a later commit removes it.
    for (const commit of git('rev-list', '--no-merges', `${published}..HEAD`).split('\n').filter(Boolean)) {
      const name = `commit ${commit.slice(0, 7)}`;
      texts.push({ place: `${name}, message`, text: git('show', '--no-patch', '--format=%B', commit) });
      const patch = git('show', '--format=', '--unified=0', '--no-ext-diff', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', commit, ...others);
      texts.push(...addedByPatch(patch).map(({ place, text }) => ({ place: `${name}, ${place}`, text })));
    }
  }
  const known = published ? git('grep', '-I', '-h', '-e', '', published, ...others) : '';
  const found = findPersonal(values, texts, known);
  // The value itself is not shown, so that this message can be shared.
  const list = (items) => items.map(({ place, line, source }) => `  ${place}:${line} has the value of ${source}`).join('\n');
  const [wrong, doubtful] = [found.filter(({ identifies }) => identifies), found.filter(({ identifies }) => !identifies)];
  if (doubtful.length) console.warn(`Check that these are invented, because the family data has the same value:\n${list(doubtful)}`);
  if (wrong.length) {
    console.error(`Values that identify the family must not be in git:\n${list(wrong)}`);
    process.exit(1);
  }
  console.log(`Compared with ${values.length} values of the family data.`);
}
