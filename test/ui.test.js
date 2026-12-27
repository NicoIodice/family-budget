// Runs the real interface against the real server, with dummy data and a simulated browser.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { before, test } from 'node:test';
import { JSDOM } from 'jsdom';
import { addDummyExpenses, dummyTariff, dummyYear, startApp } from './helpers/dummy.js';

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
  // The simulated browser has no popups.
  dom.window.HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function close() { this.open = false; fire(this, 'close'); };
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
    assert.deepEqual(texts('nav a'), ['Início', 'Visão Geral', 'Despesas Mensais', 'Tarifas', 'Carro', 'Despesas Anteriores']);
    assert.equal(document.querySelectorAll('.stats dd').length, 3);
  });

  await t.test('tabs still to be built say so', async () => {
    for (const page of ['previous']) {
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
    await until(() => $('h1').textContent === 'Settings');
    assert.equal(document.documentElement.lang, 'en');
    $('[name="theme"][value="dark"]').click();
    await until(() => document.documentElement.dataset.theme === 'dark');
    $('[name="accent"][value="violet"]').click();
    await until(() => document.documentElement.dataset.accent === 'violet');
    assert.deepEqual((await store.getConfig()).preferences, { language: 'en', theme: 'dark', accent: 'violet', cards: {} });
  });
});

test('the overview explains what to do when there is no data', async (t) => {
  baseUrl = (await startApp(t)).url;
  await main.start();
  await go('overview');
  assert.match($('.empty').textContent, /npm run import/);
});

test('the expenses page', async (t) => {
  const { url, store } = await startApp(t);
  baseUrl = url;
  await addDummyExpenses(store, YEAR - 1);
  await main.start();
  await go('monthly');
  const cells = (row) => [...row.children].map((cell) => cell.textContent);
  const foodTotal = () => cells($('#food .result'));
  const food = () => store.getExpenses(YEAR).then((data) => data.food.entries);

  await t.test('shows every table of the current year, empty', () => {
    assert.equal($('#expense-year').value, String(YEAR));
    assert.deepEqual(texts('#view .card h2'), ['Resumo', 'Comida', 'Pesquisar nos talões', 'Carro', 'Endesa (Luz + Gás)', 'Água', 'Vodafone', 'Condomínio']);
    assert.equal(document.querySelectorAll('#food tbody tr').length, 1);
    assert.equal(foodTotal().at(-1), 'Sem dados');
  });

  await t.test('purchases have no limit, and can be changed and removed', async () => {
    for (let count = 1; count <= 12; count += 1) {
      $('#food-form [name="amount"]').value = '1,50+1';
      $('#food-form [name="month"]').value = '0';
      fire($('#food-form'), 'submit');
      await until(() => document.querySelectorAll('#food button.cell').length === count);
    }
    assert.equal(foodTotal()[1], '30,00');
    assert.equal($('#food-form [name="amount"]').value, '');
    assert.equal($('#food-form [name="month"]').value, '0');
    assert.equal($('#food .status').className, 'status good');

    $('#food button.cell').click();
    $('#food-form [name="amount"]').value = '100';
    fire($('#food-form'), 'submit');
    await until(() => foodTotal()[1] === '127,50');
    assert.equal($('#food .status').className, 'status bad');

    $('#food button.cell').click();
    $('#food-form .danger').click();
    await until(() => foodTotal()[1] === '27,50');
    assert.equal((await food()).length, 11);
  });

  await t.test('a wrong amount is refused with a message', async () => {
    $('#endesa-0').value = '90-50';
    fire($('#endesa-0'), 'change');
    await until(() => $('.toast'));
    assert.match($('.toast').textContent, /12,50/);
    assert.equal((await store.getExpenses(YEAR)).endesa.months[0].amount, null);
  });

  await t.test('a bill starts as not paid, and the cursor stays where the user moved it', async () => {
    assert.equal($('#endesa-paid-0'), null);
    $('#endesa-0').value = '80';
    fire($('#endesa-0'), 'change');
    $('#endesa-1').focus();
    $('#endesa-1').value = '7';
    await until(() => $('#endesa-paid-0'));
    assert.equal($('#endesa-paid-0').textContent, 'Por pagar');
    assert.equal(document.activeElement.id, 'endesa-1');
    assert.equal($('#endesa-1').value, '7');
    $('#endesa-paid-0').click();
    await until(() => $('#endesa-paid-0').textContent === 'Pago');
  });

  await t.test('a reading taken now that counts for next year is mentioned below the table', async () => {
    await store.addReading('water', { date: `${YEAR}-10-22`, billMonth: `${YEAR}-12`, values: { water: 107 } });
    const input = (name) => $(`#water-form [name="${name}"]`);
    input('date').value = `${YEAR}-11-20`;
    fire(input('date'), 'change');
    assert.equal(input('billMonth').value, `${YEAR + 1}-01`);
    input('water').value = '120';
    fire($('#water-form'), 'submit');
    await until(() => $('#water .upcoming'));
    assert.match($('#water .upcoming').textContent, new RegExp(`já conta para janeiro de ${YEAR + 1}.*13`));

    $('#water .upcoming button').click();
    await until(() => $('#expense-year').value === String(YEAR + 1));
    assert.equal(cells([...document.querySelectorAll('#water tbody tr')][1])[1], '120');
    assert.equal($('#water .upcoming'), null);
  });
});

test('tariffs and the estimated bills', async (t) => {
  const { url, store } = await startApp(t);
  baseUrl = url;
  await main.start();
  await go('tariffs');
  const input = (name) => $(`#tariff-water-form [name="${name}"]`);
  const reading = (month, water) => store.addReading('water', { date: `${YEAR}-0${month}-20`, billMonth: `${YEAR}-0${month + 2}`, values: { water } });

  await t.test('a tariff is added, and the next one starts with its prices', async () => {
    assert.match($('#tariffs-water').textContent, /Ainda não há tarifas/);
    $('#tariff-water-form button').click();
    const { from, values } = dummyTariff('water', `${YEAR}-01-01`);
    input('from').value = from;
    for (const [name, value] of Object.entries(values)) input(name).value = String(value);
    fire($('#tariff-water-form'), 'submit');
    await until(() => document.querySelectorAll('#tariffs-water thead .link').length === 1);

    $('#tariff-water-form button').click();
    assert.equal(input('waste').value, '0.5');
    input('from').value = `${YEAR}-05-10`;
    input('waste').value = '0.6';
    fire($('#tariff-water-form'), 'submit');
    await until(() => document.querySelectorAll('#tariffs-water thead .link').length === 2);
    assert.match(texts('#tariffs-water thead .link')[1], new RegExp(`09/05/${YEAR % 100}`));
    assert.deepEqual(texts('#tariffs-water .status'), ['+20%']);
  });

  await t.test('a tariff can be changed and removed', async () => {
    $('#tariffs-water thead .link').click();
    assert.equal(input('from').value, `${YEAR}-05-10`);
    input('waste').value = '0.55';
    fire($('#tariff-water-form'), 'submit');
    await until(() => texts('#tariffs-water .status')[0] === '+10%');
    $('#tariffs-water thead .link').click();
    $('#tariff-water-form .danger').click();
    await until(() => document.querySelectorAll('#tariffs-water thead .link').length === 1);
  });

  await t.test('the bill is estimated, explained, and compared with the amount billed', async () => {
    await reading(1, 100);
    await reading(2, 110);
    await store.updateBill(YEAR, 'water', 3, { amount: 40 });
    await go('monthly');
    const row = (name) => [...document.querySelectorAll('#water tbody tr')].find((item) => item.firstChild.textContent === name);
    const estimate = row('Valor estimado').children[4].firstChild;
    const { total } = (await import('../public/js/tariffs.js')).withEstimates('water', (await store.getExpenses(YEAR)).readings.water, await store.getTariffs())[1].estimate;
    assert.equal(estimate.textContent, total.toFixed(2).replace('.', ','));
    assert.equal(row('Cobrado menos estimado').children[4].firstChild.className, 'status bad');
    assert.equal($('#water-details').children.length, 0);
    estimate.click();
    assert.match($('#water-details').textContent, /1\.º escalão/);
    $('#water-details button').click();
    assert.equal($('#water-details').children.length, 0);
  });

  await t.test('a reading that cannot be estimated says why', async () => {
    assert.equal($('#water .missing'), null);
    await reading(3, 90);
    await go('home');
    await go('monthly');
    assert.match($('#water .missing').textContent, /leituras sem valor estimado/);
  });
});

test('the expenses as charts, and another year to compare', async (t) => {
  const { url, store } = await startApp(t);
  baseUrl = url;
  await addDummyExpenses(store, YEAR - 2, { factor: 2 });
  await addDummyExpenses(store, YEAR - 1);
  await addDummyExpenses(store, YEAR, { months: 3 });
  await main.start();
  await go('monthly');
  const labels = (id) => texts(`#chart-${id} text.tick`).join(' ');

  await t.test('the year before is compared unless another is chosen', async () => {
    assert.equal($('#compare-year').value, String(YEAR - 1));
    assert.deepEqual([...$('#compare-year').options].map((option) => option.value), [String(YEAR - 1), String(YEAR - 2)]);
    assert.equal($('#vodafone .status').textContent, '✓ 0%');
    $('#compare-year').value = String(YEAR - 2);
    fire($('#compare-year'), 'change');
    await until(() => $('#vodafone .status').textContent === '✓ -50%');
    assert.ok(texts('#vodafone thead th').includes(`Média ${YEAR - 2}`));
  });

  await t.test('each expense has bars for both years and their averages', async () => {
    $('#show-charts').click();
    await until(() => $('#chart-vodafone'));
    assert.equal($('#food-form'), null);
    assert.deepEqual([...document.querySelectorAll('.charts .card')].map((card) => card.id),
      ['chart-summary', 'chart-food', 'chart-fuel', 'chart-carCosts', 'chart-endesa', 'chart-water', 'chart-vodafone', 'chart-condominium']);
    assert.equal(document.querySelectorAll('#chart-vodafone .bar.current').length, 3);
    assert.equal(document.querySelectorAll('#chart-vodafone .bar.compared').length, 12);
    assert.match(labels('vodafone'), new RegExp(`Média ${YEAR} 35,00\\s€ Média ${YEAR - 2} 70,00\\s€`));
    fire($('#chart-vodafone .hit'), 'pointerenter');
    assert.match($('#chart-vodafone .tooltip').textContent, /^janeiro.*35,00.*70,00/);
  });

  await t.test('changing the year goes back to comparing with the year before it, and keeps the charts', async () => {
    $('#expense-year').value = String(YEAR - 2);
    fire($('#expense-year'), 'change');
    await until(() => $('#compare-year').value === String(YEAR - 3));
    assert.equal(document.querySelectorAll('#chart-food .bar.current').length, 12);
    assert.equal($('.bar.compared'), null);
    $('#show-tables').click();
    await until(() => $('#food-form'));
  });
});

test('full receipts and the search for an ingredient', async (t) => {
  const { url, store } = await startApp(t);
  baseUrl = url;
  await store.addReceipt({ source: 'x', date: `${YEAR - 1}-05-10`, amount: 3, description: 'Mercearia', items: [{ name: 'Maçã', quantity: 2, unit: 'kg', amount: 3 }] });
  await store.addFood(YEAR, { month: 0, amount: 10, date: `${YEAR}-01-08` });
  await main.start();
  await go('monthly');
  const line = (name) => $(`dialog [name="${name}"]`);
  const add = (values) => {
    for (const [name, value] of Object.entries(values)) line(name).value = value;
    fire($('#receipt-item-form'), 'submit');
  };
  const entry = async () => (await store.getExpenses(YEAR)).food.entries[0];
  const searchFor = (values) => {
    for (const [name, value] of Object.entries(values)) $(`#search-${name}`).value = value;
    fire($('#search-form'), 'submit');
  };

  await t.test('lines are optional, and can be added to a purchase', async () => {
    $('#food button.cell').click();
    [...document.querySelectorAll('#food-form button')].find((item) => item.textContent === 'Adicionar linhas do talão').click();
    assert.equal($('dialog table'), null);
    assert.doesNotMatch($('dialog').textContent, /false|null/);
    add({ name: 'Maçã <b>', quantity: '1.5', unit: 'kg', price: '2,00', amount: '' });
    await until(() => document.querySelectorAll('dialog tbody tr').length === 2);
    assert.equal((await entry()).items[0].amount, 3);
    assert.equal($('dialog b'), null);
    assert.match($('dialog .status').textContent, /7,00/);
    add({ name: 'Pão', amount: '7' });
    await until(() => document.querySelectorAll('dialog tbody tr').length === 3);
    assert.equal($('dialog .status'), null);
  });

  await t.test('a mistake is explained inside the popup', async () => {
    add({ name: 'Leite' });
    assert.match($('dialog .problem').textContent, /quantidade e o preço/);
    add({ name: 'Leite', amount: 'x' });
    assert.match($('dialog .problem').textContent, /12,50/);
    assert.equal((await entry()).items.length, 2);
  });

  await t.test('a line can be changed and removed', async () => {
    [...document.querySelectorAll('dialog tbody .link')].at(-1).click();
    line('amount').value = '6';
    fire($('#receipt-item-form'), 'submit');
    await until(() => $('dialog .status'));
    [...document.querySelectorAll('dialog tbody .link')].at(-1).click();
    $('#receipt-item-form .danger').click();
    await until(() => document.querySelectorAll('dialog tbody tr').length === 2);
  });

  await t.test('a value with a receipt opens it, and the purchase can be edited from there', async () => {
    $('dialog .page-head button:last-child').click();
    assert.equal($('dialog'), null);
    $('#food .has-receipt').click();
    assert.match($('dialog').textContent, /Maçã/);
    $('dialog .page-head button').click();
    assert.equal($('dialog'), null);
    assert.ok($('#food-form').classList.contains('editing'));
  });

  await t.test('an ingredient is found in every year, or only in the chosen one', async () => {
    searchFor({ text: 'maca' });
    await until(() => document.querySelectorAll('#search-results tbody tr').length === 2);
    assert.match($('.found').textContent, /6,00.*2 linhas em 2 compras.*3,5 kg/);
    searchFor({ text: 'maca', year: String(YEAR - 1), month: '5', day: '10' });
    await until(() => document.querySelectorAll('#search-results tbody tr').length === 1);
    searchFor({ text: 'maca', day: '11' });
    await until(() => /Nada encontrado/.test($('#search-results').textContent));
  });

  await t.test('a result of another year opens its receipt and its purchase', async () => {
    searchFor({ text: 'maca', year: String(YEAR - 1), month: '', day: '' });
    await until(() => $('#search-results .link'));
    $('#search-results .link').click();
    assert.match($('dialog').textContent, /Mercearia/);
    $('dialog .page-head button').click();
    await until(() => $('#expense-year').value === String(YEAR - 1) && $('#food-form').classList.contains('editing'));
    assert.equal($('#food-form [name="description"]').value, 'Mercearia');
    await until(() => $('#search-results .link'));
  });
});

test('the end of a year', async (t) => {
  const open = async (today) => {
    const { url, store } = await startApp(t, { years: [dummyYear(YEAR)], today });
    baseUrl = url;
    await addDummyExpenses(store, YEAR, { months: 12 });
    await store.updateBill(YEAR, 'water', 4, { amount: null });
    window.location.hash = '#/home';
    await main.start();
    return store;
  };
  // This page is not in the menu.
  const goToClosing = () => {
    window.location.hash = '#/closing';
    return until(() => $('h1')?.textContent === 'Fecho do ano');
  };
  window.HTMLElement.prototype.scrollIntoView = function scrollIntoView() { window.scrolledTo = this.id; };

  await t.test('there is no notice before December', async () => {
    await open(`${YEAR}-11-30`);
    assert.equal($('.notice'), null);
  });

  await t.test('December says what is missing, without closing, and can be hidden', async () => {
    await open(`${YEAR}-12-10`);
    assert.match($('.notice').textContent, /Valores em falta: 1. Contas por pagar: 0/);
    assert.equal($('#close-year'), null);
    await goToClosing();
    assert.equal($('.notice'), null);
    assert.equal($('#close-year'), null);
    assert.match($('#close').textContent, new RegExp(`1 de janeiro de ${YEAR + 1}`));
    await go('home');
    $('.notice button').click();
    await until(() => !$('.notice'));
  });

  await t.test('from 1 January the notice stays, and last year is still the one in use', async () => {
    await open(`${YEAR + 1}-01-01`);
    assert.match($('.notice').textContent, new RegExp(`${YEAR} terminou.*Valores em falta: 1. Contas por pagar: 4`));
    await go('monthly');
    assert.equal($('#expense-year').value, String(YEAR));
    assert.equal($('#food-form [name="month"]').value, '11');
    assert.ok($('.notice #close-year'));
  });

  await t.test('the missing data is listed, with links to each table', async () => {
    await goToClosing();
    assert.deepEqual(texts('#missing h3'), ['Meses sem valor', 'Contas por pagar']);
    assert.match($('.missing-list li').textContent, /Água mai/);
    assert.equal(document.querySelectorAll('nav a[href="#/closing"]').length, 0);
    $('.missing-list button').click();
    await until(() => window.scrolledTo === 'water');
  });

  await t.test('closing opens the next year, empty and with every month editable', async () => {
    await goToClosing();
    $('#close-year').click();
    await until(() => $('#expense-year')?.value === String(YEAR + 1));
    assert.equal($('.notice'), null);
    assert.equal(document.querySelectorAll('#water input.cell').length, 12);
    assert.equal($('#water-11').value, '');
    assert.equal($('#food-form [name="month"]').value, '0');
    assert.ok([...$('#expense-year').options].some((option) => option.value === String(YEAR)));
    await go('overview');
    assert.equal($('#year').value, String(YEAR + 1));
    assert.ok($('#family .result'));
  });

  await t.test('it can also be closed from the notice, on the expenses page', async () => {
    await open(`${YEAR + 1}-01-01`);
    await go('monthly');
    $('.notice #close-year').click();
    await until(() => $('#expense-year').value === String(YEAR + 1) && !$('.notice'));
  });
});

test('cards can be moved', async (t) => {
  const { url, store } = await startApp(t, { years: [dummyYear(YEAR)] });
  baseUrl = url;
  const cards = () => [...document.querySelectorAll('#view .card')].map((card) => card.id);
  const saved = async () => (await store.getConfig()).preferences.cards;
  const press = (id, key) => $(`#${id} .move`).dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  const choose = (id, text) => {
    $(`#${id} .move`).click();
    [...document.querySelectorAll('.menu button')].find((option) => option.textContent === text).click();
  };
  const untilSaved = async (page, order) => {
    for (let attempt = 0; attempt < 100 && (await saved())[page]?.join() !== order?.join(); attempt += 1) await new Promise((resolve) => { setTimeout(resolve, 10); });
    assert.deepEqual((await saved())[page], order);
  };
  await main.start();

  await t.test('cards that are new follow the one they normally follow', async () => {
    const { orderCards } = await import('../public/js/cards.js');
    assert.deepEqual(orderCards(['a', 'b', 'c']), ['a', 'b', 'c']);
    assert.deepEqual(orderCards(['a', 'b', 'c', 'd'], ['d', 'gone', 'b', 'a']), ['d', 'b', 'c', 'a']);
    assert.deepEqual(orderCards(['new', 'a', 'b'], ['b', 'a']), ['new', 'b', 'a']);
  });

  await t.test('with the arrow keys, keeping what is typed in a form', async () => {
    await go('monthly');
    assert.deepEqual(cards(), ['summary', 'food', 'search', 'car', 'endesa', 'water', 'vodafone', 'condominium']);
    $('#food-amount').value = '12,50';
    press('water', 'ArrowUp');
    press('water', 'ArrowUp');
    assert.deepEqual(cards(), ['summary', 'food', 'search', 'water', 'car', 'endesa', 'vodafone', 'condominium']);
    assert.match($('#water .move').getAttribute('aria-label'), /Água, posição 4 de 8/);
    assert.equal($('#food-amount').value, '12,50');
    await untilSaved('monthly', cards());
  });

  await t.test('with the menu, and the order is there on the next visit, for each page', async () => {
    choose('condominium', 'Mover para o início');
    assert.equal(cards()[0], 'condominium');
    assert.equal($('.menu'), null);
    await untilSaved('monthly', cards());
    await go('tariffs');
    assert.equal(cards()[0], 'tariffs-water');
    await main.start();
    await go('monthly');
    assert.equal(cards()[0], 'condominium');
    $('#show-charts').click();
    await until(() => $('#chart-summary'));
    assert.equal(cards()[0], 'chart-summary');
    $('#show-tables').click();
    await until(() => $('#summary'));
  });

  await t.test('and the original order can be restored', async () => {
    choose('water', 'Repor a ordem original');
    assert.deepEqual(cards(), ['summary', 'food', 'search', 'car', 'endesa', 'water', 'vodafone', 'condominium']);
    await untilSaved('monthly', undefined);
  });

  await t.test('a single card, and the end of the year, have nothing to move', async () => {
    await go('car');
    assert.equal($('.move'), null);
  });
});

test('the car page', async (t) => {
  const { url, store } = await startApp(t, { today: `${YEAR}-08-26` });
  baseUrl = url;
  await main.start();
  await go('car');
  const input = (form, name) => $(`#${form}-form [name="${name}"]`);
  const add = (form, values) => {
    for (const [name, value] of Object.entries(values)) {
      input(form, name).value = value;
      if (name === 'date') fire(input(form, name), 'change');
    }
    fire($(`#${form}-form`), 'submit');
  };
  const rows = (id) => [...document.querySelectorAll(`#${id} tbody tr`)].map((row) => [...row.children].map((cell) => cell.textContent));

  await t.test('starts by asking for the car', async () => {
    assert.equal($('#refuels'), null);
    input('car', 'name').value = 'Carro A';
    input('car', 'year').value = '2010';
    for (const fuel of ['lpg', 'petrol']) $(`#car-form [value="${fuel}"]`).checked = true;
    fire($('#car-form'), 'submit');
    await until(() => $('#refuels'));
    assert.match($('#car').textContent, /2010 · GPL \+ Gasolina/);
    assert.equal($('#car-select'), null);
  });

  await t.test('refuels: one car, next month from day 25, and distance per fuel from last year', async () => {
    assert.equal(input('refuel', 'carId').disabled, true);
    add('refuel', { date: `${YEAR - 1}-12-20`, fuel: 'lpg', km: '1000', price: '0,9', amount: '36' });
    await until(() => /1\s?000/.test($('#car strong').textContent));
    add('refuel', { date: `${YEAR}-01-10`, fuel: 'lpg', km: '1420', price: '0,9', amount: '36' });
    await until(() => rows('refuels').length === 1);
    add('refuel', { date: `${YEAR}-08-26`, fuel: 'petrol', km: '1500', amount: '20' });
    await until(() => rows('refuels').length === 2);
    const [petrol, lpg] = rows('refuels');
    assert.deepEqual([petrol[1], petrol[4], petrol[5]], ['set', '–', '–']);
    assert.deepEqual([lpg[1], lpg[4], lpg[5], lpg[8]], ['jan', '420', '40', 'Carro A']);
    // On a phone each value has the name of its column.
    assert.deepEqual([...document.querySelectorAll('#refuels tbody tr:first-child td')].slice(0, 3).map((cell) => cell.dataset.label), ['Mês', 'Combustível', 'KM']);
  });

  await t.test('maintenance by type fills the monthly table, with the detail on hover, and the alerts', async () => {
    $('#maintenance-form [value="oil"]').checked = true;
    add('maintenance', { type: 'service', date: `${YEAR}-03-30`, km: '1450', amount: '100', title: 'Óleo <b>' });
    await until(() => rows('maintenance').length === 1);
    add('maintenance', { type: 'iuc', date: `${YEAR}-01-05`, amount: '50' });
    await until(() => rows('maintenance').length === 2);
    const line = (name) => rows('car-costs').find((row) => row[0] === name);
    assert.deepEqual([line('Revisão')[3], line('IUC')[1], line('Total')[1], line('Total').at(-1)], ['100,00', '50,00', '86,00', '206,00']);
    assert.equal($('#car-costs b'), null);
    fire([...document.querySelectorAll('#car-costs .has-tip')].at(-1), 'pointerover');
    assert.match($('.tip').textContent, /Gasolina · 20,00/);
    fire(document.body, 'pointerover');
    assert.equal($('.tip'), null);
    assert.equal($('#alerts [data-part="oil"] .status').textContent, 'Em dia');
    $('#limit-oil').value = '40';
    fire($('#limit-oil'), 'change');
    await until(() => $('#alerts [data-part="oil"] .status').textContent === 'Trocar');
  });

  await t.test('parts changed need the km', async () => {
    $('#maintenance-form [value="brakes"]').checked = true;
    add('maintenance', { type: 'repair', date: `${YEAR}-04-05`, amount: '10' });
    await until(() => $('.toast'));
    assert.match($('.toast').textContent, /KM/);
  });

  await t.test('the expenses show the sums, without a form, and highlight the month being managed', async () => {
    await go('monthly');
    const [fuel, costs, total] = rows('car');
    assert.deepEqual([fuel[1], fuel[9], costs[2], costs[3], costs[10], total[1]], ['36,00', '20,00', '0,00', '100,00', '–', '86,00']);
    assert.equal($('#car form'), null);
    assert.match($('#summary .has-tip').dataset.tip, /GPL · 36,00/);
    assert.equal($('#summary thead .now').textContent, 'set');
    assert.equal($('#food-form [name="month"]').value, '8');
  });

  await t.test('with a second car there is a choice, and each car has its own entries', async () => {
    await store.addCarItem('cars', { name: 'Carro B', year: 2030, fuels: ['diesel'] });
    await go('car');
    await until(() => $('#car-select'));
    const [first, second] = (await store.getCar()).cars;
    $('#car-select').value = second.id;
    fire($('#car-select'), 'change');
    await until(() => $('#car h2').textContent === 'Carro B');
    assert.equal(rows('refuels').length, 0);
    assert.equal(input('refuel', 'carId').disabled, false);
    assert.equal(input('refuel', 'carId').value, second.id);
    $('#car-select').value = first.id;
    fire($('#car-select'), 'change');
    await until(() => rows('refuels').length === 2);
  });

  await t.test('dates open the calendar of the application', async () => {
    $('#refuel-form .picker button').click();
    assert.ok($('.calendar'));
    $('.calendar [data-value$="-15"]').click();
    assert.equal($('.calendar'), null);
    assert.match(input('refuel', 'date').value, /-15$/);
    assert.equal(input('refuel', 'month').value, input('refuel', 'date').value.slice(0, 7));
  });

  await t.test('an empty field is explained by the application', () => {
    input('refuel', 'km').value = '';
    $('#refuel-form').reportValidity();
    assert.equal($('.tip').textContent, 'Preencha este campo.');
    assert.equal(document.activeElement, input('refuel', 'km'));
  });
});
