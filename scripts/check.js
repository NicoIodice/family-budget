// Checks the syntax of every script and that no personal file can reach git.
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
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
