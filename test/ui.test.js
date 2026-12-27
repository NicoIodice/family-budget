// Runs the real interface against the real server, with dummy data and a simulated browser.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { before, test } from 'node:test';
import { JSDOM } from 'jsdom';
import { dummyYear, startApp } from './helpers/dummy.js';

const YEAR = new Date().getFullYear();
const realFetch = globalThis.fetch;
const $ = (selector) => document.querySelector(selector);
const texts = (selector) => [...document.querySelectorAll(selector)].map((node) => node.textContent);
let baseUrl;
let main;

async function until(check) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  assert.fail(`Timed out waiting for: ${check}`);
}

const fire = (element, type) => element.dispatchEvent(new window.Event(type, { bubbles: true, cancelable: true }));

function go(page) {
  window.location.hash = `#/${page}`;
  return until(() => $(`header [aria-current][href="#/${page}"]`));
}

before(async () => {
  const dom = new JSDOM(await readFile(new URL('../public/index.html', import.meta.url), 'utf8'), { url: 'http://localhost/' });
  dom.window.scrollTo = () => {};
  Object.assign(globalThis, {
    window: dom.window, document: dom.window.document, location: dom.window.location, localStorage: dom.window.localStorage,
    fetch: (url, options) => realFetch(new URL(url, baseUrl), options),
  });
  main = await import('../public/js/main.js');
});

test('the interface works from the landing page to the settings', async (t) => {
  const { url, store } = await startApp(t, { years: [dummyYear(YEAR - 1, 100), dummyYear(YEAR)], members: ['Ana', 'Rui'] });
  baseUrl = url;
  const [ana] = (await store.getConfig()).members;
  await store.setOwner('revenues:vencimento-ana', ana.id);
  await main.start();

  await t.test('landing page in Portuguese, with every tab', () => {
    assert.equal(document.documentElement.lang, 'pt-PT');
    assert.deepEqual(texts('nav a'), ['Início', 'Visão Geral', 'Gráficos', 'Despesas Mensais', 'Carro', 'Despesas Anteriores']);
    assert.equal(document.querySelectorAll('.stats dd').length, 3);
  });

  await t.test('tabs still to be built say so', async () => {
    for (const page of ['charts', 'monthly', 'car', 'previous']) {
      await go(page);
      assert.equal($('#view .badge').textContent, 'Em construção');
    }
  });

  await t.test('overview opens on the current year with the trend and one table per member', async () => {
    await go('overview');
    assert.equal($('#year').value, String(YEAR));
    assert.deepEqual([...$('#year').options].map((option) => option.value), [String(YEAR), String(YEAR - 1)]);
    assert.equal(document.querySelectorAll('.dot').length, 12);
    assert.match($('#family .result .total').textContent, /^7\s315,00$/);
    assert.ok($('#family .negative'));
    assert.ok($('#family td.now'));
    assert.match($(`[data-member="${ana.id}"] tbody .total`).textContent, /^12\s000,00$/);
    assert.equal(document.querySelectorAll('[data-member]').length, 2);
    assert.equal(document.querySelectorAll('[data-member] table').length, 1);
  });

  await t.test('another year can be selected', async () => {
    $('#year').value = String(YEAR - 1);
    fire($('#year'), 'change');
    await until(() => /^8\s515,00$/.test($('#family .result .total').textContent));
    assert.equal($('#family td.now'), null);
  });

  await t.test('members can be added, edited and removed', async () => {
    await go('settings');
    $('#add-member input').value = '<b>Eva</b>';
    fire($('#add-member'), 'submit');
    await until(() => texts('#members .grow').includes('<b>Eva</b>'));
    assert.equal($('#members b'), null);

    const row = () => [...document.querySelectorAll('#members li')].at(-1);
    row().querySelector('button').click();
    row().querySelector('input').value = 'Eva';
    fire(row().querySelector('form'), 'submit');
    await until(() => texts('#members .grow').includes('Eva'));

    row().querySelector('.danger').click();
    assert.match(row().textContent, /Remover Eva\?/);
    assert.equal((await store.getConfig()).members.length, 3);
    row().querySelector('.danger').click();
    await until(() => document.querySelectorAll('#members li').length === 2);
  });

  await t.test('a refused change shows a message', async () => {
    $('#add-member input').value = 'ana';
    fire($('#add-member'), 'submit');
    await until(() => $('.toast'));
    assert.match($('.toast').textContent, /Já existe um membro/);
  });

  await t.test('a line can be given to a member', async () => {
    const select = $('[data-line="expenses:casa"]');
    select.value = ana.id;
    fire(select, 'change');
    await until(() => !$('.toast'));
    assert.equal((await store.getConfig()).owners['expenses:casa'], ana.id);
  });

  await t.test('language and design are saved', async () => {
    $('header [lang="en"]').click();
    await until(() => document.documentElement.lang === 'en');
    assert.equal($('h1').textContent, 'Settings');
    $('[name="theme"][value="dark"]').click();
    await until(() => document.documentElement.dataset.theme === 'dark');
    $('[name="accent"][value="violet"]').click();
    await until(() => document.documentElement.dataset.accent === 'violet');
    assert.deepEqual((await store.getConfig()).preferences, { language: 'en', theme: 'dark', accent: 'violet' });
  });
});

test('the overview explains what to do when there is no data', async (t) => {
  baseUrl = (await startApp(t)).url;
  await main.start();
  await go('overview');
  assert.match($('.empty').textContent, /npm run import/);
});
