import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { dummyYear, startApp } from './helpers/dummy.js';

const send = (url, method, body, headers = { 'Content-Type': 'application/json' }) =>
  fetch(url, { method, headers, body: JSON.stringify(body) });

test('an empty data folder gives the defaults', async (t) => {
  const { url } = await startApp(t);
  const state = await (await fetch(`${url}/api/state`)).json();
  assert.deepEqual(state.years, []);
  assert.deepEqual(state.config.members, []);
  assert.equal(state.config.preferences.language, 'pt-PT');
});

test('years are listed in order and can be read', async (t) => {
  const { url } = await startApp(t, { years: [dummyYear(2031), dummyYear(2030)] });
  assert.deepEqual((await (await fetch(`${url}/api/state`)).json()).years, [2030, 2031]);
  assert.deepEqual(await (await fetch(`${url}/api/years/2030`)).json(), dummyYear(2030));
  assert.equal((await fetch(`${url}/api/years/1999`)).status, 404);
});

test('members can be added, renamed and removed', async (t) => {
  const { url, store } = await startApp(t);
  const added = await send(`${url}/api/members`, 'POST', { name: '  Ana ' });
  assert.equal(added.status, 201);
  const { id, name } = await added.json();
  assert.equal(name, 'Ana');

  assert.equal((await send(`${url}/api/members/${id}`, 'PUT', { name: 'Eva' })).status, 200);
  await send(`${url}/api/owners`, 'PUT', { line: 'revenues:vencimento-ana', memberId: id });
  assert.deepEqual((await store.getConfig()).owners, { 'revenues:vencimento-ana': id });

  assert.equal((await fetch(`${url}/api/members/${id}`, { method: 'DELETE' })).status, 200);
  const config = await store.getConfig();
  assert.deepEqual(config.members, []);
  assert.deepEqual(config.owners, {});
});

test('invalid changes are refused and nothing is saved', async (t) => {
  const { url, store } = await startApp(t, { members: ['Ana'] });
  const before = await store.getConfig();
  const cases = [
    ['members', 'POST', { name: ' ' }, 400, 'invalidName'],
    ['members', 'POST', { name: 'x'.repeat(41) }, 400, 'invalidName'],
    ['members', 'POST', { name: 'ANA' }, 409, 'duplicateName'],
    ['members/unknown', 'PUT', { name: 'Eva' }, 404, 'memberNotFound'],
    ['owners', 'PUT', { line: 'revenues:x', memberId: 'unknown' }, 404, 'memberNotFound'],
    ['owners', 'PUT', { line: '__proto__', memberId: null }, 400, 'invalidLine'],
    ['preferences', 'PUT', { theme: 'pink' }, 400, 'invalidPreferences'],
    ['preferences', 'PUT', { other: 1 }, 400, 'invalidPreferences'],
  ];
  for (const [route, method, body, status, error] of cases) {
    const response = await send(`${url}/api/${route}`, method, body);
    assert.equal(response.status, status, `${route} ${JSON.stringify(body)}`);
    assert.equal((await response.json()).error, error);
  }
  assert.deepEqual(await store.getConfig(), before);
});

test('parallel changes are all kept, without leftover files', async (t) => {
  const { url, store, dataDir } = await startApp(t);
  await Promise.all(Array.from({ length: 10 }, (_, index) => send(`${url}/api/members`, 'POST', { name: `P${index}` })));
  assert.equal((await store.getConfig()).members.length, 10);
  assert.deepEqual(await readdir(dataDir), ['config.json']);
});

test('a damaged config file is never overwritten', async (t) => {
  const { url, dataDir } = await startApp(t, { members: ['Ana'] });
  t.mock.method(console, 'error', () => {});
  const file = path.join(dataDir, 'config.json');
  await writeFile(file, '{ damaged');
  assert.equal((await send(`${url}/api/members`, 'POST', { name: 'Eva' })).status, 500);
  assert.equal(await readFile(file, 'utf8'), '{ damaged');
});

test('requests from other sites and files outside public are refused', async (t) => {
  const { url } = await startApp(t);
  const raw = (target, headers) => new Promise((resolve, reject) => {
    const { port } = new URL(url);
    http.get({ host: '127.0.0.1', port, path: target, headers }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(await raw('/api/state', { Host: 'evil.example' }), 403);
  assert.equal(await raw('/api/state', { Origin: 'https://evil.example' }), 403);
  assert.equal(await raw('/..%2fpackage.json', {}), 404);
  assert.equal(await raw('/..%2fserver%2fapp.js', {}), 404);
  assert.equal(await raw('/%', {}), 400);
  assert.equal(await raw('/', {}), 200);
  assert.equal((await send(`${url}/api/members`, 'POST', { name: 'Eva' }, { 'Content-Type': 'text/plain' })).status, 415);
});
