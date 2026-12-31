// Runs the real interface against the real server, with dummy data and a simulated browser.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { before, test } from 'node:test';
import { JSDOM } from 'jsdom';
import { addDummyExpenses, dummyCar, dummyHouse, dummyTariff, dummyYear, startApp } from './helpers/dummy.js';

const YEAR = new Date().getFullYear();
const realFetch = globalThis.fetch;
const $ = (selector) => document.querySelector(selector);
const texts = (selector) => [...document.querySelectorAll(selector)].map((node) => node.textContent);
let baseUrl;
let main;

// A save can wait about 2 seconds for each file that an antivirus has open (server/storage/json-files.js).
const PATIENCE = 15_000;

async function until(check) {
  await new Promise((resolve) => { setTimeout(resolve); }); // a refused form accepts another try only after this
  for (const start = Date.now(); Date.now() - start < PATIENCE;) {
    if (await check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  assert.fail(`Timed out waiting for: ${check}. The page says: ${$('#message')?.textContent || '–'}`);
}

/** Opens the popup of the form that adds something. */
const openForm = (id) => $(`#${id}-add`).click();
/** Closes the popup, without what was typed. */
function leaveDialog() {
  $('dialog .popup-close').click();
  $('dialog.confirm button.danger')?.click();
}
/** Presses the button that removes, and says yes. */
function pressRemove(form) {
  $(`#${form}-form .danger`).click();
  $('dialog.confirm button.danger').click();
}
const fire = (element, type) => element.dispatchEvent(new window.Event(type, { bubbles: true, cancelable: true }));

/** The years in the list of the header, which is opened to read it: the ones that can be chosen, or the others. */
function listedYears({ blocked = false } = {}) {
  $('#year').click();
  const years = [...document.querySelectorAll('.year-menu button')].filter((item) => (item.getAttribute('aria-disabled') === 'true') === blocked).map((item) => item.firstChild.textContent);
  $('#year').click();
  return years;
}
function chooseYear(year) {
  $('#year').click();
  [...document.querySelectorAll('.year-menu button')].find((item) => item.firstChild.textContent === String(year)).click();
}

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

/** Fills in the names of a member. */
function named(...names) {
  const { elements } = $('#member-form');
  ['firstName', 'lastName', 'nickname'].forEach((name, index) => { elements[name].value = names[index] ?? ''; });
}

test('the interface works from the overview to the settings', async (t) => {
  const { url, store } = await startApp(t, { years: [dummyYear(YEAR - 1, 100), dummyYear(YEAR)], members: ['Ana', 'Rui'] });
  baseUrl = url;
  const [ana] = (await store.getConfig()).members;
  await store.setOwner('revenues:vencimento-ana', ana.id);
  await main.start();

  await t.test('it opens on the overview, in Portuguese, with every tab', async () => {
    assert.equal(document.documentElement.lang, 'pt-PT');
    assert.deepEqual(texts('nav a'), ['Visão Geral', 'Despesas Mensais', 'Tarifas', 'Veículos']);
    assert.deepEqual([...document.querySelectorAll('nav a')].map((link) => [Boolean(link.querySelector('svg')), link.querySelector('span').dataset.short]), ['Visão Geral', 'Despesas', 'Tarifas', 'Veículos'].map((name) => [true, name]));
    const isOverview = () => $('nav [aria-current]').textContent === 'Visão Geral' && $('#trend') && $('#family');
    assert.ok(isOverview());
    assert.equal($('.brand').getAttribute('href'), '#/overview');
    await go('tariffs');
    window.location.hash = '#/home'; // a page that no longer exists, kept in the favourites of the browser
    await until(isOverview);
  });

  await t.test('overview opens on the current year with the trend and only the table of the family', async () => {
    await go('overview');
    assert.equal($('#year').value, String(YEAR));
    assert.deepEqual(listedYears(), [String(YEAR), String(YEAR - 1)]);
    assert.equal(document.querySelectorAll('.dot').length, 12);
    assert.match($('#family .result .total').textContent, /^7\s315,00$/);
    assert.ok($('#family .negative'));
    assert.ok($('#family td.now'));
    assert.deepEqual([...document.querySelectorAll('#view .card')].map(({ id }) => id), ['trend', 'family']);
  });

  await t.test('another year can be selected', async () => {
    chooseYear(YEAR - 1);
    await until(() => /^8\s515,00$/.test($('#family .result .total').textContent));
    assert.equal($('#family td.now'), null);
  });

  await t.test('members can be added, edited and removed', async () => {
    await go('profile');
    assert.equal($('#member-form'), null); // it is only in a popup, as the others
    openForm('member');
    assert.equal($('dialog h2').textContent, 'Adicionar membro');
    assert.deepEqual(texts('dialog #member-form .actions button'), ['Cancelar', 'Adicionar membro']);
    named('Eva', 'Exemplo', '<b>Eva</b>');
    fire($('#member-form'), 'submit');
    await until(() => texts('#members .member-name').includes('<b>Eva</b>') && !$('dialog'));
    assert.match($('.toast').textContent, /^Novo membro criado: <b>Eva<\/b>/);
    assert.equal(document.activeElement.id, 'member-add');
    assert.deepEqual(texts('#members .member:last-child .member-part p'), ['Ainda sem bens.', 'Ainda sem encargos.']);
    assert.equal($('#members b'), null);

    const row = () => [...document.querySelectorAll('#members .member')].at(-1);
    const press = (name) => row().querySelector(`[aria-label="${name}"]`).click();
    press('Editar');
    assert.deepEqual(texts('#member-form .actions button'), ['Cancelar', 'Guardar']);
    named('Eva', 'Exemplo', 'Eva');
    fire($('#member-form'), 'submit');
    await until(() => texts('#members .member-name').includes('Eva'));

    // Who left goes to the history. Only what was typed by mistake is deleted.
    press('Remover membro');
    assert.equal($('dialog h2').textContent, 'Remover membro · Eva');
    fire($('#end-member-form'), 'submit');
    await until(() => /motivo e a data/.test($('dialog .problem').textContent));
    await until(() => true);
    const { elements } = $('#end-member-form');
    [elements.reason.value, elements.date.value] = ['movedOut', `${YEAR}-01-31`];
    fire($('#end-member-form'), 'submit');
    await until(() => $('#member-history .member.ended') && !$('dialog'));
    assert.match($('.toast').textContent, /^Passou ao histórico: Eva/);
    assert.match($('#member-history').textContent, /Histórico de membros \(1\).*Eva.*Saiu de casa · até 31\/01/);
    assert.deepEqual(texts('#members > .members .member-name'), ['Ana', 'Rui']);
    assert.equal($('#member-history [aria-label="Remover membro"]'), null);

    press('Editar'); // it was not true
    $('#member-form').elements.endReason.value = '';
    fire($('#member-form'), 'submit');
    await until(() => !$('#member-history') && !$('dialog'));
    press('Remover membro');
    pressRemove('end-member');
    await until(() => document.querySelectorAll('#members .member').length === 2 && !$('dialog'));
    assert.equal((await store.getMembers()).length, 2);
  });

  await t.test('a refused change shows a message', async () => {
    openForm('member');
    assert.deepEqual([...document.querySelectorAll('#member-form .section:first-child input[required]')].map(({ name }) => name), ['firstName', 'lastName']);
    named('Outra');
    fire($('#member-form'), 'submit');
    await until(() => /último nome/.test($('dialog .problem').textContent));
    named('Outra', 'Exemplo', 'ana');
    fire($('#member-form'), 'submit');
    await until(() => /Já existe um membro/.test($('dialog .problem').textContent)); // in the popup, which stays open
    [...document.querySelectorAll('#member-form button')].find((button) => button.textContent === 'Cancelar').click();
    assert.equal($('dialog'), null);
    // It is the same when editing.
    $('#members [aria-label="Editar"]').click();
    $('#member-form input').value = 'rui';
    fire($('#member-form'), 'submit');
    await until(() => /Já existe um membro/.test($('dialog .problem').textContent));
    leaveDialog();
  });

  await t.test('a mistake stays until it is closed', async () => {
    // Without a popup, it is at the top of the page.
    globalThis.fetch = () => Promise.reject(new Error('no server'));
    $('#no-car').click();
    await until(() => $('.toast'));
    globalThis.fetch = (address, options) => realFetch(new URL(address, baseUrl), options);
    $('#no-car').checked = false;
    assert.equal($('.toast-time'), null);
    $('.toast [aria-label="Fechar"]').click();
    assert.equal($('.toast'), null);
  });

  await t.test('the settings only have how the application looks', async () => {
    assert.equal($('#design'), null);
    await go('settings');
    assert.deepEqual(texts('#view .card h2'), ['Aspeto', 'Arquivo']);
  });

  const rename = async (name) => {
    $(`[data-member="${ana.id}"] [aria-label="Editar"]`).click();
    $('#member-form input[name="firstName"]').value = name;
    fire($('#member-form'), 'submit');
    await until(() => $('.toast') && !$('dialog'));
  };

  await t.test('a change can be undone', async () => {
    await go('profile');
    await rename('Outra');
    assert.match($('.toast').textContent, /Outra/);
    $('.toast .undo').click();
    await until(() => !$('.toast'));
    assert.equal((await store.getMembers())[0].name, 'Ana');
    assert.equal($(`[data-member="${ana.id}"] .member-name`).textContent, 'Ana');
  });

  await t.test('a message leaves when its time ends, which is chosen in the settings', async () => {
    const save = async () => {
      await go('profile');
      await rename('Ana');
    };
    const choose = async (time) => {
      await go('settings');
      $(`[name="messageTime"][value="${time}"]`).click();
      await until(() => $(`[name="messageTime"][value="${time}"]`).hasAttribute('checked'));
    };
    await save();
    assert.equal($('.toast-time').style.animationDuration, '5s');
    fire($('.toast-time'), 'animationend');
    assert.equal($('.toast'), null);
    for (const time of [20, 0]) {
      await choose(time);
      await save();
      assert.equal($('.toast-time')?.style.animationDuration, time ? `${time}s` : undefined);
      $('.toast [aria-label="Fechar"]').click();
    }
    await choose(5);
  });

  await t.test('the year is only in the header of the pages that use it, and every page follows it', async () => {
    assert.equal($('#year'), null);
    await go('car');
    assert.equal($('header #year').value, String(YEAR - 1)); // chosen in the overview
    await go('monthly');
    chooseYear(YEAR);
    await until(() => $('#food-add'));
    await go('overview');
    assert.equal($('#year').value, String(YEAR));
    assert.equal(document.querySelectorAll('#year').length, 1);
    await go('settings');
  });

  await t.test('language and design are saved', async () => {
    assert.deepEqual(texts('header .tools button'), ['']); // only the bell: both are only here
    $('[name="language"][value="en"]').click();
    await until(() => $('h1').textContent === 'Settings');
    assert.equal(document.documentElement.lang, 'en');
    $('[name="theme"][value="dark"]').click();
    await until(() => document.documentElement.dataset.theme === 'dark');
    $('[name="accent"][value="violet"]').click();
    await until(() => document.documentElement.dataset.accent === 'violet');
    assert.deepEqual((await store.getConfig()).preferences, { language: 'en', theme: 'dark', accent: 'violet', messageTime: 5, cards: {}, noCar: false, tariffsChecked: null });
  });
});

test('the rent received is in the overview', async (t) => {
  const { url, store } = await startApp(t, { years: [dummyYear(YEAR)], members: ['Ana'] });
  baseUrl = url;
  const garage = await store.addHouseholdItem('houses', { name: 'Garagem', type: 'garage', ownership: 'letOut', paysCondominium: false, to: `${YEAR}-11-30` });
  await store.addHouseholdItem('amounts', { houseId: garage.id, kind: 'rentIncome', amount: 80, from: `${YEAR}-10-01` });
  await main.start();
  await go('overview');
  const line = [...document.querySelectorAll('#family tbody tr')].find((row) => row.firstChild.textContent === 'Renda · Garagem');
  assert.deepEqual([...line.children].slice(9, 14).map((cell) => cell.textContent), ['–', '80,00', '80,00', '–', '160,00']);
  assert.match($('#family .result .total').textContent, /^7\s475,00$/);
  await go('profile');
  assert.match($('#houses .item').textContent, /Vendido em30\/11/);
});

test('the overview is ready without data, and shows what is added in the other pages', async (t) => {
  const { url, store } = await startApp(t);
  baseUrl = url;
  await main.start();
  await go('overview');
  assert.match($('#trend .needs').textContent, new RegExp(`Ainda não há dados de ${YEAR}`));
  assert.ok($('#trend svg'));
  assert.deepEqual(texts('#family .group'), ['Resumo', 'Receitas', 'Despesas']);
  assert.deepEqual(texts('#family .no-lines'), ['Ainda sem receitas.', 'Ainda sem despesas.']);
  assert.doesNotMatch($('#view').textContent, /import/i);

  const house = await dummyHouse(store);
  await store.addFood(YEAR, { month: 2, amount: 30, description: 'Loja' });
  await store.updateBill(YEAR, 'water', house.id, 2, { amount: 20 });
  await main.start();
  await go('overview');
  const line = (name) => [...document.querySelectorAll('#family tbody tr')].find((row) => row.firstChild.textContent.startsWith(name));
  assert.equal(line('Comida').children[3].textContent, '30,00');
  assert.equal(line('Água').children[3].textContent, '20,00');
  assert.deepEqual(texts('#family .no-lines'), ['Ainda sem receitas.']);
  assert.match($('#family h2 .info').dataset.tip, /vêm do perfil/);

  // The condominium defined in the profile is there without a bill, and the bill counts when there is one.
  await store.addHouseholdItem('amounts', { houseId: house.id, kind: 'condominium', amount: 40, dueDay: 8, from: `${YEAR}-02-01`, to: `${YEAR}-04-30` });
  await store.updateBill(YEAR, 'condominium', house.id, 2, { amount: 45 });
  await main.start();
  await go('overview');
  assert.deepEqual([...line('Condomínio').children].slice(1, 6).map((cell) => [cell.textContent, Boolean(cell.querySelector('.planned'))]),
    [['–', false], ['40,00', true], ['45,00', false], ['40,00', true], ['–', false]]);
  await store.updateBill(YEAR, 'condominium', house.id, 2, { amount: null });
  // The same for the amount of the contract of TV and internet.
  const contract = (await store.getHousehold()).contracts.find(({ kind }) => kind === 'telecom');
  await store.updateHouseholdItem('contracts', contract.id, { ...contract, amount: 35, from: `${YEAR}-05-01` });
  await main.start();
  await go('overview');
  assert.deepEqual([...line('Tv/Net/Voz').children].slice(4, 6).map((cell) => [cell.textContent, Boolean(cell.querySelector('.planned'))]), [['–', false], ['35,00', true]]);
  assert.match($('#trend .needs').textContent, /receitas e despesas no mesmo mês/);

  await store.addHouseholdItem('amounts', { houseId: (await store.addHouseholdItem('houses', { name: 'Garagem', type: 'garage', ownership: 'letOut', paysCondominium: false })).id, kind: 'rentIncome', amount: 80, from: `${YEAR}-03-01` });
  await main.start();
  await go('overview');
  assert.equal($('#trend .needs'), null);
  assert.equal($('#family .result').children[3].textContent, '-10,00');
});

test('the month changes on the 25th, and is marked in the tables and in the charts', async (t) => {
  const { url, store } = await startApp(t, { today: `${YEAR}-12-25` });
  baseUrl = url;
  await dummyHouse(store);
  await store.startPlan(YEAR + 1, new Date(YEAR, 11, 25));
  await store.closeYear(YEAR);
  await main.start();
  await go('overview');
  assert.equal($('#year').value, String(YEAR + 1)); // the plan was closed, so December is over for the family
  assert.deepEqual(listedYears(), [String(YEAR + 1), String(YEAR)]);
  assert.deepEqual(texts('#family thead .now'), ['jan']);
  assert.equal($('#trend .tick.now').textContent, 'jan');
  assert.ok($('#trend .month-now'));
  await go('monthly');
  assert.ok([...document.querySelectorAll('table.expenses thead')].every((head) => head.querySelector('.now')?.textContent === 'jan'));
  chooseYear(YEAR);
  await until(() => $('table.expenses') && !$('table.expenses .now')); // it is of another year
});

test('what a member lives on and receives is added in the profile, and is in the overview', async (t) => {
  const { url, store } = await startApp(t, { members: ['Ana', 'Rui'], today: `${YEAR}-06-10` });
  baseUrl = url;
  const [ana, rui] = await store.getMembers();
  await main.start();
  await go('overview');
  assert.ok(texts('.notice.setup .chip').includes('Receitas')); // said once, at the top
  assert.equal($('#family .todo'), null);
  await go('profile');
  const input = (form, name) => $(`#${form}-form [name="${name}"]`);
  const type = (form, values) => { for (const [name, value] of Object.entries(values)) { input(form, name).value = value; fire(input(form, name), 'change'); } };
  const submit = (form) => fire($(`#${form}-form`), 'submit');
  const work = (member) => $(`[data-member="${member.id}"] .work-button`);
  const tick = (value) => $(`dialog [name="occupations"][value="${value}"]`).click();
  const ticked = () => [...document.querySelectorAll('dialog [name="occupations"]:checked')].map(({ value }) => value);

  // The drawing is marked until something is defined. Someone without income says so.
  assert.ok(work(rui).classList.contains('pending'));
  work(rui).click();
  assert.match($('dialog .todo').textContent, /Falta o meio de subsistência/);
  $('dialog [data-occupations] .icon-button').click();
  tick('freelancer');
  tick('employee');
  assert.match($('dialog form').textContent, /Principal: Trabalho por conta de outrem/);
  tick('inactive');
  assert.deepEqual(ticked(), ['inactive']); // it is alone
  submit(`occupations-${rui.id}`);
  await until(() => $('dialog .saved').textContent); // it stays open, to add more
  assert.equal($('dialog .todo'), null);
  leaveDialog();
  assert.ok(!work(rui).classList.contains('pending'));

  // The salary of an employee. Each bonus has its fields off until it is chosen, and no month is chosen by itself.
  work(ana).click();
  const salary = `salary-${ana.id}`;
  assert.equal($(`#${salary}-add`), null);
  $('dialog [data-occupations] .icon-button').click();
  tick('employee');
  submit(`occupations-${ana.id}`);
  await until(() => $(`#${salary}-add`));
  assert.match($('dialog .todo').textContent, /Falta o vencimento/);
  openForm(salary);
  assert.deepEqual(['mealRate', 'holidayBonus', 'christmasBonusMonth', 'prize'].map((name) => input(salary, name).closest('fieldset').disabled), [true, true, true, true]);
  for (const name of ['hasMeal', 'hasHoliday', 'hasChristmas', 'hasPrize']) input(salary, name).click();
  assert.deepEqual(['holidayBonusMonth', 'christmasBonusMonth', 'prizeMonth'].map((name) => [input(salary, name).value, input(salary, name).closest('fieldset').disabled]), Array(3).fill(['', false]));
  type(salary, { base: 'x', salaryFrom: `${YEAR}-01` });
  assert.match($('dialog .pay-summary').textContent, /Escreva o valor bruto/);
  // The amount of a bonus is only typed when it is not the same as the salary, and the tax is never typed.
  assert.deepEqual([input(salary, 'holidayBonus').disabled, input(salary, 'christmasBonus').disabled, input(salary, 'taxRate')], [true, true, null]);
  input(salary, 'christmasBonusSame').click();
  assert.deepEqual([input(salary, 'holidayBonus').disabled, input(salary, 'christmasBonus').disabled], [true, false]);
  type(salary, { base: '1000', socialSecurityRate: '10', mealRate: '5', holidayBonusMonth: '7', christmasBonus: '800', christmasBonusMonth: '11', prizeUnit: 'amount', prize: '300', prizeMonth: '4', municipal: '06-24' });
  $('dialog .add-part').click();
  const second = [...document.querySelectorAll('dialog [name="prizeMonth"]')].at(-1);
  second.value = '9';
  fire(second, 'change');
  assert.match($('dialog .pay-summary').textContent, /Por mês.*1.000,00\s€ brutos − 100,00\s€ Segurança Social − 35,00\s€ IRS865,00\s€.*Subsídio de férias conta em agosto.*Prémio do ano: 300,00\s€ brutos, em 2 partes/);
  assert.equal($('dialog [name="taxBracket"]').textContent, '12,50%');
  submit(salary);
  await until(() => $('dialog [data-salary]'));
  assert.match($('dialog [data-salary]').textContent, /865,00\s€ líquidos por mês.*Prémio: abril, setembro/);

  // The vacations are marked in a calendar, and take days away from the meal allowance.
  const vacation = `vacation-${ana.id}`;
  const days = () => Number(/jun (\d+)/.exec($(`dialog [data-year="${YEAR}"] .work-days`).textContent)[1]);
  const before = days();
  assert.equal($(`dialog [data-year="${YEAR - 1}"]`), null); // there was no salary
  $(`dialog [data-year="${YEAR}"] .icon-button`).click();
  assert.equal($(`#${vacation}-form [data-day="${YEAR}-06-24"]`), null); // a holiday cannot be marked
  assert.equal($(`#${vacation}-form .holiday[data-tip="Feriado municipal"]`)?.textContent ?? '24', '24');
  const [first, next] = [...document.querySelectorAll(`#${vacation}-form [data-day^="${YEAR}-05"]`)].slice(8);
  first.click();
  next.click();
  next.click();
  assert.deepEqual([first.getAttribute('aria-pressed'), next.getAttribute('aria-pressed')], ['true', 'false']);
  assert.match($(`#${vacation}-form [role="status"]`).textContent, /^1 dias/);
  submit(vacation);
  await until(() => !$(`#${vacation}-form`));
  assert.equal(days(), before - 1);

  // What is received apart from the salary: what it is, how much and when.
  const add = `income-${ana.id}`;
  openForm(add);
  assert.deepEqual([input(add, 'kind'), input(add, 'monthly').checked, input(add, 'to').closest('.field').hidden], [null, false, true]);
  type(add, { name: 'Venda', from: `${YEAR}-09`, amount: '70' });
  submit(add);
  await until(() => $('dialog .income-chip'));
  assert.match($('dialog .income-chip').textContent, /^Venda70,00/);
  // The next one can be added at once. Its history closes by itself when nothing is left in it.
  openForm(add);
  type(add, { name: 'Engano', from: `${YEAR}-09`, amount: '5' });
  submit(add);
  await until(() => document.querySelectorAll('dialog .income-chip').length === 2);
  [...document.querySelectorAll('dialog .income-chip')].at(-1).click();
  $('dialog:last-of-type [data-income] .icon-button').click();
  $(`#income-history-${ana.id}-form .danger`).click();
  $('.confirm button.danger').click();
  await until(() => document.querySelectorAll('dialog').length === 1);
  assert.equal(document.querySelectorAll('dialog .income-chip').length, 1);
  leaveDialog();

  await go('overview');
  assert.ok(!texts('.notice.setup .chip').includes('Receitas'));
  const line = (name) => [...document.querySelectorAll('#family tbody tr')].find((row) => row.firstChild.textContent === name);
  // The payslip of a month is paid on the 26th, so it counts in the next one.
  assert.deepEqual([line('Vencimento').children[1].textContent, line('Vencimento').children[2].textContent], ['–', '865,00']);
  assert.deepEqual([line('Subsídio de férias').children[8].textContent, line('Subsídio de Natal').children[12].textContent], ['865,00', '720,00']);
  assert.equal(line('Subsídio de refeição').children[6].textContent, `${5 * (before - 1)},00`);
  assert.deepEqual([line('Prémio').children[5].textContent, line('Prémio').children[10].textContent, line('Venda').children[9].textContent], ['100,00', '100,00', '70,00']);
  assert.ok(line('Ana').classList.contains('member-group'));
  assert.doesNotMatch($('#family table').textContent, /Rui/); // without revenues there is no line
});

test('the green receipts are frequent, for each client, or occasional', async (t) => {
  const { url, store } = await startApp(t, { members: ['Ana'], today: `${YEAR}-06-10` });
  baseUrl = url;
  const [{ id }] = await store.getMembers();
  await store.updateMember(id, { name: 'Ana', occupations: ['freelancer'] });
  await store.addHouseholdItem('incomes', { memberId: id, kind: 'freelance', name: 'Antigo', amount: 15, once: true, from: `${YEAR - 1}-03`, to: null });
  await main.start();
  await go('profile');
  const work = () => $(`[data-member="${id}"] .work-button`);
  const add = async (form, values) => {
    openForm(form);
    for (const [name, value] of Object.entries(values)) $(`#${form}-form [name="${name}"]`).value = value;
    fire($(`#${form}-form`), 'submit');
    await until(() => !$(`#${form}-form`)); // the popup stays open
  };
  work().click();
  assert.match($('dialog .occasional-receipts details').textContent, /Anos anteriores.*15,00.*Antigo/);
  await add(`frequent-${id}`, { name: 'Loja', amount: '200', from: `${YEAR}-02` });
  await add(`occasional-${id}`, { name: 'Festa', amount: '50', from: `${YEAR}-04` });
  await add(`occasional-${id}`, { amount: '30', from: `${YEAR}-04` });
  assert.match($('dialog .frequent-receipts .income-chip').textContent, /^Loja200,00/);
  assert.equal(document.querySelectorAll('dialog .occasional-receipts > .rows > li').length, 2);
  // A new amount of the same client, from its history.
  $('dialog .frequent-receipts .income-chip').click();
  const next = `income-history-${id}`;
  openForm(next);
  assert.equal($(`#${next}-form [name="name"]`).value, 'Loja');
  $(`#${next}-form [name="amount"]`).value = '250';
  $(`#${next}-form [name="from"]`).value = `${YEAR}-06`;
  fire($(`#${next}-form`), 'submit');
  await until(() => document.querySelectorAll('dialog [data-income]').length === 2);
  leaveDialog();
  leaveDialog();

  await go('overview');
  const line = (name) => [...document.querySelectorAll('#family tbody tr')].find((row) => row.firstChild.textContent === name);
  assert.deepEqual([1, 2, 5, 6].map((month) => line('Recibos verdes · Loja').children[month].textContent), ['–', '200,00', '200,00', '250,00']);
  assert.equal(line('Recibos verdes avulso').children[4].textContent, '80,00');
  assert.equal(line('Ana').children[4].textContent, '280,00');
});

test('a new member can come with the salary, and a notice says when nothing is defined', async (t) => {
  const { url, store } = await startApp(t, { members: ['Ana'], today: `${YEAR}-06-10` });
  baseUrl = url;
  await main.start();
  await go('profile');
  openForm('member');
  const input = (name) => $(`#member-form [name="${name}"]`);
  const notice = () => $('#member-form .section [role="status"]');
  assert.match(notice().textContent, /Falta o meio de subsistência/);
  assert.equal(input('base').closest('fieldset').hidden, true);
  $('#member-form [value="employee"]').click();
  assert.equal(input('base').closest('fieldset').hidden, false);
  assert.match(notice().textContent, /Falta o vencimento/);
  named('Eva', 'Exemplo');
  input('base').value = '1200';
  fire(input('base'), 'input');
  assert.equal(notice().hidden, true);
  fire($('#member-form'), 'submit');
  await until(() => !$('dialog'));
  const eva = (await store.getMembers())[1];
  assert.deepEqual([eva.occupations, (await store.getHousehold()).salaries.map(({ memberId, base }) => [memberId, base])], [['employee'], [[eva.id, 1200]]]);
});

test('the expenses page', async (t) => {
  const { url, store } = await startApp(t);
  baseUrl = url;
  await addDummyExpenses(store, YEAR - 1);
  await main.start();
  await go('monthly');
  const cells = (row) => [...row.children].map((cell) => cell.textContent);
  const { id: houseId } = await dummyHouse(store);
  const [energy, water] = [`energy-${houseId}`, `water-${houseId}`];
  const foodTotal = () => cells($('#food .result'));
  const food = () => store.getExpenses(YEAR).then((data) => data.food.entries);

  await t.test('shows every table of the current year, empty', () => {
    assert.equal($('#year').value, String(YEAR));
    assert.deepEqual(texts('#view .card h2'), ['Resumo', 'Comida', 'Luz e gás · Energia Exemplo', 'Água · Águas Exemplo', 'Tv/Net/Voz · Rede Exemplo', 'Condomínio']);
    assert.equal(document.querySelectorAll('#food tbody tr').length, 1);
    assert.deepEqual(texts('#food thead th').slice(-2), ['Total do ano', 'Média mensal']); // the years are only compared in the charts
    assert.equal($('#compare-year'), null);
  });

  await t.test('purchases have no limit, and can be changed and removed', async () => {
    const editFirst = () => { // every value opens its shopping list, which leads to the purchase
      $('#food button.cell').click();
      assert.match($('dialog').textContent, /ainda não tem produtos/);
      $('dialog .popup-head button').click();
    };
    for (let count = 1; count <= 12; count += 1) {
      openForm('food');
      if (count === 2) assert.deepEqual([$('#food-form [name="payerId"]').selectedOptions[0].textContent, $('#food-form [name="month"]').value], ['Ana', '0']); // the month of the last one
      $('#food-form [name="amount"]').value = '1,50+1';
      $('#food-form [name="month"]').value = '0';
      fire($('#food-form'), 'submit');
      await until(() => document.querySelectorAll('#food button.cell').length === count && !$('dialog'));
    }
    assert.equal(foodTotal()[1], '30,00');
    assert.match($('.toast').textContent, /Nova compra registada.*Pago por: Ana/);

    editFirst();
    $('#food-form [name="amount"]').value = '100';
    fire($('#food-form'), 'submit');
    await until(() => foodTotal()[1] === '127,50' && !$('dialog'));

    editFirst();
    pressRemove('food');
    await until(() => foodTotal()[1] === '27,50');
    assert.equal((await food()).length, 11);
  });

  await t.test('a wrong amount is refused with a message', async () => {
    $(`#${energy}-0`).value = '90-50';
    fire($(`#${energy}-0`), 'change');
    await until(() => $('.toast'));
    assert.match($('.toast').textContent, /12,50/);
    assert.equal((await store.getExpenses(YEAR)).bills[energy]?.months[0].amount ?? null, null);
  });

  await t.test('a bill starts as not paid, and the cursor stays where the user moved it', async () => {
    assert.equal($(`#${energy}-paid-0`), null);
    $(`#${energy}-0`).value = '80';
    fire($(`#${energy}-0`), 'change');
    $(`#${energy}-1`).focus();
    $(`#${energy}-1`).value = '7';
    await until(() => $(`#${energy}-paid-0`));
    const box = () => $(`#${energy}-paid-0`);
    assert.deepEqual([box().type, box().checked], ['checkbox', false]);
    assert.equal(document.activeElement.id, `${energy}-1`);
    assert.equal($(`#${energy}-1`).value, '7');
    box().click();
    const isPaid = async () => (await store.getExpenses(YEAR)).bills[energy].months[0].paid;
    await until(() => box().closest('label').dataset.tip === 'Pago' && box().checked);
    assert.equal(await isPaid(), true);
    // Taking the mark away is asked first, because it can be a mistake.
    const answer = (text) => [...document.querySelectorAll('dialog button')].find((button) => button.textContent === text).click();
    box().click();
    assert.match($('dialog').textContent, /Marcar como por pagar\?/);
    assert.equal(box().checked, true);
    answer('Cancelar');
    await until(() => !$('dialog'));
    assert.deepEqual([box().checked, await isPaid()], [true, true]);
    box().click();
    answer('Marcar por pagar');
    await until(() => box().closest('label').dataset.tip !== 'Pago');
    assert.deepEqual([box().checked, await isPaid()], [false, false]);
    box().click();
    await until(() => box().closest('label').dataset.tip === 'Pago');
  });

  await t.test('a reading taken now that counts for next year is mentioned below the table', async () => {
    await store.addReading('water', { houseId, date: `${YEAR}-10-22`, billMonth: `${YEAR}-12`, values: { water: 107 } });
    const input = (name) => $(`#${water}-form [name="${name}"]`);
    openForm(water);
    input('date').value = `${YEAR}-11-20`;
    fire(input('date'), 'change');
    assert.equal(input('billMonth').value, `${YEAR + 1}-01`);
    input('water').value = '120';
    fire($(`#${water}-form`), 'submit');
    await until(() => $(`#${water} .upcoming`));
    assert.match($(`#${water} .upcoming`).textContent, new RegExp(`já conta para janeiro de ${YEAR + 1}.*13`));

    $(`#${water} .upcoming button`).click();
    await until(() => $('#year').value === String(YEAR + 1));
    assert.equal(cells([...document.querySelectorAll(`#${water} tbody tr`)][1])[1], '120');
    assert.equal($(`#${water} .upcoming`), null);
  });
});

test('tariffs and the estimated bills', async (t) => {
  const { url, store } = await startApp(t, { today: `${YEAR}-12-01` });
  baseUrl = url;
  await main.start();
  await go('tariffs');
  assert.match($('#tariffs-need-house').textContent, /pertencem a um imóvel/);
  assert.equal($('#tariffs-water'), null);
  const { id: houseId } = await dummyHouse(store);
  const water = `water-${houseId}`;
  const input = (name) => $(`#tariff-water-form [name="${name}"]`);
  const tickChanges = (checked) => {
    $('#tariff-changes').checked = checked;
    fire($('#tariff-changes'), 'change');
  };
  await main.start();
  const reading = (month, water) => store.addReading('water', { houseId, date: `${YEAR}-0${month}-20`, billMonth: `${YEAR}-0${month + 2}`, values: { water } });

  await t.test('a tariff is added, and the next one starts with its prices', async () => {
    assert.match($('#tariffs-water .todo').textContent, /Faltam as tarifas/);
    openForm('tariff-water');
    assert.equal(input('provider').value, 'Águas Exemplo'); // the company of the contract
    const { from, values } = dummyTariff('water', `${YEAR}-01-01`);
    input('from').value = from;
    for (const [name, value] of Object.entries(values)) input(name).value = String(value);
    fire($('#tariff-water-form'), 'submit');
    await until(() => document.querySelectorAll('#tariffs-water thead .link').length === 1);

    assert.match($('#tariffs-water h2').textContent, /Água.*Águas Exemplo/);
    openForm('tariff-water');
    assert.equal(input('waste').value, '0.5');
    input('from').value = `${YEAR}-05-10`;
    input('waste').value = '0.6';
    fire($('#tariff-water-form'), 'submit');
    await until(() => new RegExp(`10/05/${YEAR % 100}`).test($('#tariffs-water thead').textContent));
    assert.equal(document.querySelectorAll('#tariffs-water thead .link').length, 1); // only the one in force
  });

  await t.test('the difference from the tariff before is only shown when it is asked for', async () => {
    assert.deepEqual([$('#tariff-changes').checked, $('#tariffs-water .status')], [false, null]);
    tickChanges(true);
    await until(() => texts('#tariffs-water .status').join() === '+20%');
    tickChanges(false);
    await until(() => !$('#tariffs-water .status'));
    tickChanges(true);
    await until(() => $('#tariffs-water .status'));
  });

  await t.test('every tariff is in the history, where it can be changed and removed', async () => {
    const openHistory = () => $('#tariffs-water [aria-label="Histórico das tarifas"]').click();
    openHistory();
    assert.equal(document.querySelectorAll('dialog thead .link').length, 2);
    assert.match(texts('dialog thead .link')[1], new RegExp(`09/05/${YEAR % 100}`));
    assert.deepEqual(texts('dialog td .status'), ['+20%']);
    $('dialog thead .link').click();
    assert.equal(document.querySelectorAll('dialog').length, 1);
    assert.equal(input('from').value, `${YEAR}-05-10`);
    input('waste').value = '0.55';
    fire($('#tariff-water-form'), 'submit');
    await until(() => texts('#tariffs-water .status')[0] === '+10%');
    $('#tariffs-water thead .link').click();
    pressRemove('tariff-water');
    await until(() => new RegExp(`01/01/${YEAR % 100}`).test($('#tariffs-water thead').textContent));
    assert.equal($('#tariffs-water [aria-label="Histórico das tarifas"]'), null); // there is only one
  });

  await t.test('the bill is estimated, explained, and compared with the amount billed', async () => {
    await reading(1, 100);
    await reading(2, 110);
    await store.updateBill(YEAR, 'water', houseId, 3, { amount: 40 });
    await go('monthly');
    const row = (name) => [...document.querySelectorAll(`#${water} tbody tr`)].find((item) => item.firstChild.textContent === name);
    const estimate = row('Valor estimado').children[4].firstChild;
    const { tariffsOf, withEstimates } = await import('../public/js/tariffs.js');
    const { total } = withEstimates('water', (await store.getExpenses(YEAR)).readings[water], tariffsOf(await store.getTariffs(), houseId))[1].estimate;
    assert.match($(`#${water} .used-tariffs`).textContent, new RegExp(`Água: Águas Exemplo desde 01/01/${YEAR % 100}`));
    assert.equal(estimate.textContent, total.toFixed(2).replace('.', ','));
    assert.equal(row('Cobrado menos estimado').children[4].firstChild.className, 'status bad');
    assert.equal($(`#${water}-details`).children.length, 0);
    estimate.click();
    assert.match($(`#${water}-details`).textContent, /1\.º escalão/);
    $(`#${water}-details button`).click();
    assert.equal($(`#${water}-details`).children.length, 0);
  });

  await t.test('a reading that cannot be estimated says why', async () => {
    assert.equal($(`#${water} .missing`), null);
    await reading(3, 90);
    await go('overview');
    await go('monthly');
    assert.match($(`#${water} .todo`).textContent, /leituras sem valor estimado/);
  });

  await t.test('with two houses, each one has its tariffs', async () => {
    const residents = (await store.getMembers()).map((member) => member.id);
    const flat = await store.addHouseholdItem('houses', { name: 'Casa B', type: 'apartment', ownership: 'rented', paysCondominium: false, residents });
    await main.start();
    await go('tariffs');
    assert.equal($('#tariff-house').value, houseId);
    $('#tariff-house').value = flat.id;
    fire($('#tariff-house'), 'change');
    await until(() => /Ainda não há tarifas/.test($('#tariffs-water').textContent));
    openForm('tariff-water');
    assert.equal(input('waste').value, '0.5'); // starts with the prices of the other house
  });
});

test('what is missing goes up to the title of every part around it', async (t) => {
  const { url, store } = await startApp(t, { members: ['Ana'] });
  baseUrl = url;
  const [ana] = await store.getMembers();
  await store.updateMember(ana.id, { ...ana, occupations: ['inactive'] });
  await store.updatePreferences({ noCar: true });
  const house = await store.addHouseholdItem('houses', { name: 'Casa A', type: 'house', ownership: 'owned', paysCondominium: false, residents: [ana.id], owners: [ana.id] });
  await store.addHouseholdItem('contracts', { houseId: house.id, kind: 'water', provider: 'Águas Exemplo', holderId: ana.id, from: `${YEAR}-01-01` });
  const hint = (selector) => $(`${selector} .mark.of-level`)?.dataset.tip;
  const open = async () => { await main.start(); await go('profile'); };
  await open();
  const water = '[data-service="water"]';
  assert.equal(hint(`${water} > summary`), 'Faltam as tarifas deste imóvel · Completar: Quem paga');
  assert.equal(hint('#houses .contracts > summary'), 'Completar: Água (Quem paga)');
  assert.equal(hint('#houses .house h3'), 'Completar: Contratos (Água)');
  assert.equal(hint('#houses > h2'), 'Completar: Casa A (Contratos)');
  assert.equal(hint('#members > h2'), 'Completar: Ana (Encargos)');
  assert.equal(hint('#cars'), undefined);

  await store.addHouseholdItem('charges', { kind: 'water', placeId: house.id, from: `${YEAR}-01-01`, shares: [{ memberId: ana.id, percent: 100 }] });
  await open();
  assert.equal(hint(`${water} > summary`), 'Faltam as tarifas deste imóvel');
  assert.equal(hint('#members'), undefined);
  $(`${water} .todo .link`).click();
  await until(() => $('h1')?.textContent === 'Tarifas');
  assert.equal(hint('#tariffs-water h2'), 'Faltam as tarifas deste imóvel');
  await store.addTariff('water', { houseId: house.id, ...dummyTariff('water', `${YEAR - 1}-01-01`) });
  await open();
  assert.equal($('.mark.of-level'), null);
});

test('the archive, and the years without data', async (t) => {
  const { url, store } = await startApp(t, { years: [dummyYear(YEAR - 7), dummyYear(YEAR - 4), dummyYear(YEAR - 3), dummyYear(YEAR - 1), dummyYear(YEAR)] });
  baseUrl = url;
  await main.start();
  await go('overview');
  const name = (...back) => back.map((years) => String(YEAR - years));

  await t.test('every year since the first folder is listed, and those without one cannot be chosen', async () => {
    assert.deepEqual(listedYears(), name(0, 1, 3, 4, 7));
    assert.deepEqual(listedYears({ blocked: true }), name(2, 5, 6));
    $('#year').click();
    const without = $('.year-menu [aria-disabled="true"]');
    assert.equal(without.dataset.tip, `Não há dados de ${YEAR - 2}`);
    without.click();
    assert.ok($('.year-menu')); // it stays open
    assert.equal($('#year').value, String(YEAR));
    $('#year').click();
  });

  await t.test('old years go to the archive together, and one can come back', async () => {
    await go('settings');
    const row = (year) => $(`#archive [data-year="${year}"]`);
    assert.equal(row(YEAR), null); // it is not over
    assert.equal($('#archive-until').value, String(YEAR - 3));
    $('#archive .archive-until button').click();
    await until(() => row(YEAR - 3).classList.contains('archived'));
    assert.deepEqual((await store.getConfig()).archivedYears, [YEAR - 7, YEAR - 4, YEAR - 3]);
    row(YEAR - 4).querySelector('[data-kind="unarchive"]').closest('button').click();
    await until(() => !row(YEAR - 4).classList.contains('archived'));
    $('.toast .undo').click();
    await until(() => row(YEAR - 4).classList.contains('archived'));
    row(YEAR - 3).querySelector('[data-kind="view"]').closest('button').click();
    await until(() => $('#family .result'));
    assert.equal($('#year').textContent, `${YEAR - 3} (arquivado)`);
    assert.equal(listedYears().length, 5); // it can still be seen
  });

  await t.test('the years in the archive are not offered to compare', async () => {
    await go('monthly');
    chooseYear(YEAR);
    await until(() => $('#year').value === String(YEAR));
    $('#show-charts').click();
    await until(() => $('#compare-year'));
    assert.deepEqual([...$('#compare-year').options].map(({ value }) => value), name(1));
    $('#show-tables').click();
    await until(() => !$('#compare-year'));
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
  const { id: houseId } = await dummyHouse(store);
  const labels = (id) => texts(`#chart-${id} text.tick`).join(' ');

  await t.test('the year before is compared unless another is chosen', async () => {
    $('#show-charts').click();
    await until(() => $('#chart-telecom'));
    assert.equal($('#compare-year').value, String(YEAR - 1));
    assert.deepEqual([...$('#compare-year').options].map((option) => option.value), [String(YEAR - 1), String(YEAR - 2)]);
    assert.equal($('#chart-telecom .status').textContent, '✓ 0%');
    $('#compare-year').value = String(YEAR - 2);
    fire($('#compare-year'), 'change');
    await until(() => $('#chart-telecom .status').textContent === '✓ -50%');
  });

  await t.test('each expense has bars for both years and their averages', async () => {
    assert.equal($('#food-add'), null);
    assert.deepEqual([...document.querySelectorAll('.charts .card')].map((card) => card.id),
      ['chart-summary', 'chart-food', 'chart-energy', 'chart-water', 'chart-telecom', 'chart-condominium']);
    assert.equal(document.querySelectorAll('#chart-telecom .bar.current').length, 3);
    assert.equal(document.querySelectorAll('#chart-telecom .bar.compared').length, 12);
    assert.match(labels('telecom'), new RegExp(`Média ${YEAR} 35,00\\s€ Média ${YEAR - 2} 70,00\\s€`));
    fire($('#chart-telecom .hit'), 'pointerenter');
    assert.match($('#chart-telecom .tooltip').textContent, /^janeiro.*35,00.*70,00/);
  });

  await t.test('changing the year goes back to comparing with the year before it, and keeps the charts', async () => {
    chooseYear(YEAR - 2);
    await until(() => $('#compare-year').value === String(YEAR - 3));
    assert.equal(document.querySelectorAll('#chart-food .bar.current').length, 12);
    assert.equal($('.bar.compared'), null);
    $('#show-tables').click();
    await until(() => $('#food-add'));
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
  const openSearch = () => $('#food [aria-label="Pesquisar nos talões"]').click();
  const searchFor = (values) => {
    for (const [name, value] of Object.entries(values)) $(`#search-${name}`).value = value;
    fire($('#search-form'), 'input');
  };

  await t.test('lines are optional, and can be added to a purchase', async () => {
    $('#food button.cell').click();
    $('dialog .popup-head button').click();
    [...document.querySelectorAll('#food-form button')].find((item) => item.textContent === 'Ver a lista de compras').click();
    await until(() => document.querySelectorAll('dialog').length === 1); // the popup of the purchase gives way to its list
    assert.equal($('dialog table'), null);
    assert.doesNotMatch($('dialog').textContent, /false|null/);
    add({ itemName: 'Maçã <b>', itemQuantity: '1.5', itemUnit: 'kg', itemPrice: '2,00', itemVat: '6', itemAmount: '' });
    await until(() => document.querySelectorAll('dialog tbody tr').length === 2);
    assert.deepEqual([(await entry()).items[0].amount, (await entry()).items[0].vat], [3, 6]);
    assert.match($('dialog .vat-included').textContent, /6% 0,17/);
    assert.equal($('dialog b'), null);
    assert.match($('dialog .status').textContent, /7,00/);
    add({ itemName: 'Pão', itemAmount: '7' });
    await until(() => document.querySelectorAll('dialog tbody tr').length === 3);
    assert.equal($('dialog .status'), null);
  });

  await t.test('a mistake is explained inside the popup', async () => {
    add({ itemName: 'Leite' });
    assert.match($('dialog .problem').textContent, /quantidade e o preço/);
    await until(() => true);
    add({ itemName: 'Leite', itemAmount: 'x' });
    assert.match($('dialog .problem').textContent, /12,50/);
    assert.equal((await entry()).items.length, 2);
  });

  await t.test('a line can be changed and removed', async () => {
    [...document.querySelectorAll('dialog tbody .link')].at(-1).click();
    line('itemAmount').value = '6';
    fire($('#receipt-item-form'), 'submit');
    await until(() => $('dialog .status'));
    [...document.querySelectorAll('dialog tbody .link')].at(-1).click();
    pressRemove('receipt-item');
    await until(() => document.querySelectorAll('dialog tbody tr').length === 2);
  });

  await t.test('a value with a receipt opens it, and the purchase can be edited from there', async () => {
    leaveDialog();
    assert.equal($('dialog'), null);
    $('#food .has-receipt').click();
    assert.match($('dialog').textContent, /Maçã/);
    $('dialog .popup-head button').click();
    assert.ok($('dialog #food-form').classList.contains('editing'));
    assert.equal($('dialog h2').textContent, 'Editar compra');
    leaveDialog();
  });

  await t.test('the search opens with the month of the budget, and finds in every year or only in the chosen one', async () => {
    assert.equal($('#food form, #food details'), null); // it is a popup, and not a part of the card
    openSearch();
    const { managedMonth } = await import('../public/js/budget.js');
    const { today } = await (await fetch(`${baseUrl}/api/state`)).json();
    const now = today ? new Date(`${today}T12:00:00`) : new Date();
    assert.deepEqual([$('#search-year').value, $('#search-month').value], [String(now.getFullYear()), String(managedMonth(now.getFullYear(), now) + 1)]);
    await until(() => $('#search-results').children.length);
    searchFor({ year: '', month: '' });
    await until(() => document.querySelectorAll('#search-results tbody tr').length === 2);
    const first = () => $('#search-results tbody tr').textContent;
    const newest = first();
    $('#search-results thead button').click();
    assert.notEqual(first(), newest);
    assert.equal($('#search-results [aria-sort]').getAttribute('aria-sort'), 'ascending');
    searchFor({ text: 'maca' });
    await until(() => document.querySelectorAll('#search-results tbody tr').length === 2);
    assert.match($('.found').textContent, /6,00.*2 linhas em 2 compras.*3,5 kg/);
    searchFor({ text: 'maca', year: String(YEAR - 1), month: '5', day: '10' });
    await until(() => document.querySelectorAll('#search-results tbody tr').length === 1);
    searchFor({ text: 'maca', day: '11' });
    await until(() => /Nada encontrado/.test($('#search-results').textContent));
    leaveDialog();
  });

  await t.test('a year in the archive is only searched when it is asked for', async () => {
    await store.archiveYears([YEAR - 1], new Date(`${YEAR}-09-15T12:00:00`));
    await main.start();
    openSearch();
    await until(() => $('#search-results').children.length);
    const years = () => [...$('#search-year').options].map(({ value }) => value);
    assert.ok(!years().includes(String(YEAR - 1)));
    searchFor({ text: 'maca', year: '', month: '' });
    const found = document.querySelectorAll('#search-results tbody tr').length;
    searchFor({ text: 'xyz' });
    [...document.querySelectorAll('#search-results button')].find((item) => item.textContent === 'Procurar no arquivo').click();
    await until(() => years().includes(String(YEAR - 1)));
    assert.ok($('#search-archive').checked);
    searchFor({ text: 'maca', year: '' });
    await until(() => document.querySelectorAll('#search-results tbody tr').length === 2);
    assert.ok(found < 2);
    leaveDialog();
    await store.archiveYears([], new Date(`${YEAR}-09-15T12:00:00`));
    await main.start();
  });

  await t.test('a new purchase can have its shopping list, which gives its amount', async () => {
    openForm('food');
    const lines = () => [...document.querySelectorAll('#food-form .item-line')];
    const press = () => [...document.querySelectorAll('#food-form button')].find((item) => item.textContent === 'Adicionar produto').click();
    const fill = (index, values) => {
      for (const [name, value] of Object.entries(values)) {
        const control = lines()[index].querySelector(`[name="${name}"]`);
        control.value = value;
        fire(control, 'input');
      }
    };
    const amount = $('#food-form [name="amount"]');
    press();
    fill(0, { itemName: 'Arroz', itemQuantity: '2', itemPrice: '1,50', itemVat: '6' });
    press();
    fill(1, { itemName: 'Detergente', itemVat: '23' });
    press(); // an empty line does not count
    assert.deepEqual([amount.placeholder, amount.required], ['3,00', false]);
    fire($('#food-form'), 'submit');
    await until(() => /quantidade e o preço/.test($('dialog .problem').textContent));
    await until(() => true);
    fill(1, { itemAmount: '4' });
    amount.value = '8';
    fire(amount, 'input');
    assert.match($('#food-form .status').textContent, /1,00/);
    amount.value = '';
    fire(amount, 'input');
    assert.equal($('#food-form .status').hidden, true);
    fire($('#food-form'), 'submit');
    await until(() => !$('dialog'));
    const { food } = await store.getExpenses(YEAR);
    assert.deepEqual([food.entries[1].amount, food.entries[1].items.map(({ name, vat, amount: value }) => [name, vat, value])], [7, [['Arroz', 6, 3], ['Detergente', 23, 4]]]);
    await store.removeFood(YEAR, food.entries[1].id);
  });

  await t.test('a result of another year opens its receipt and its purchase', async () => {
    openSearch();
    await until(() => $('#search-results').children.length);
    searchFor({ text: 'maca', year: String(YEAR - 1), month: '', day: '' });
    await until(() => $('#search-results tbody .link'));
    $('#search-results tbody .link').click();
    const receipt = [...document.querySelectorAll('dialog')].at(-1);
    assert.match(receipt.textContent, /Mercearia/);
    receipt.querySelector('.popup-head button').click(); // the first one edits the purchase
    await until(() => $('#year').value === String(YEAR - 1) && $('dialog #food-form'));
    assert.equal($('#food-form [name="description"]').value, 'Mercearia');
    assert.equal($('#search-results'), null); // the search gives way to the purchase
  });
});

test('the profile opens with members saved before they had relatives', async (t) => {
  const { url } = await startApp(t, { members: ['Ana', 'Rui'] });
  baseUrl = url;
  const send = globalThis.fetch;
  t.after(() => { globalThis.fetch = send; });
  // The answer of a server that was not started again after an update.
  globalThis.fetch = async (...input) => {
    const response = await send(...input);
    if (!String(input[0]?.url ?? input[0]).endsWith('/api/state')) return response;
    const state = await response.json();
    for (const member of state.config.members) { delete member.relatives; delete member.civilStatus; }
    return new Response(JSON.stringify(state), { headers: { 'content-type': 'application/json' } });
  };
  await main.start();
  await go('profile');
  assert.deepEqual(texts('#members .member-name'), ['Ana', 'Rui']);
  $('#members [aria-label="Editar"]').click();
  assert.equal($('#member-form [name="civilStatus"]').value, '');
  leaveDialog();
});

test('the end of a year', async (t) => {
  let store;
  let water;
  const payCondominium = async (store, houseId) => {
    await store.addHouseholdItem('amounts', { houseId, kind: 'condominium', amount: 50, dueDay: 8, from: `${YEAR}-01-01` });
    const [{ id: memberId }] = await store.getMembers();
    await store.addHouseholdItem('charges', { kind: 'condominium', placeId: houseId, from: `${YEAR}-01-01`, shares: [{ memberId, percent: 100 }] });
  };
  const open = async (today, { complete = true } = {}) => {
    const { url, store } = await startApp(t, { years: [dummyYear(YEAR)], today });
    baseUrl = url;
    await addDummyExpenses(store, YEAR, { months: 12 });
    water = `water-${(await dummyHouse(store)).id}`;
    await store.updateBill(YEAR, 'water', water.slice(6), 4, { amount: null });
    if (complete) {
      await payCondominium(store, water.slice(6));
      for (const member of await store.getMembers()) await store.updateMember(member.id, { ...member, occupations: ['inactive'] });
      await store.updatePreferences({ noCar: true });
      for (const supply of ['water', 'electricity', 'gas']) await store.addTariff(supply, { houseId: water.slice(6), ...dummyTariff(supply, `${YEAR - 1}-01-01`) });
    }
    window.location.hash = '#/overview';
    await main.start();
    return store;
  };
  // This page is not in the menu.
  const goToClosing = () => {
    window.location.hash = '#/closing';
    return until(() => $('h1')?.textContent === 'Passagem de ano');
  };
  window.HTMLElement.prototype.scrollIntoView = function scrollIntoView() { window.scrolledTo = this.id; };

  /** Says yes to closing the plan, or the year. */
  const confirmClosing = async () => {
    $('#close-year').click();
    await until(() => $('dialog.confirm button.danger'));
    $('dialog.confirm button.danger').click();
  };

  await t.test('there is no notice until 1 December', async () => {
    await open(`${YEAR}-11-30`);
    assert.equal($('.notice'), null);
  });

  await t.test('what the bills depend on comes first, and only the profile can say there is no vehicle', async () => {
    const store = await open(`${YEAR}-12-17`, { complete: false });
    assert.deepEqual(texts('.notice.setup li'), ['Receitas', 'Veículo', 'Condomínio', 'Tarifas']);
    assert.equal(document.querySelectorAll('.notice').length, 2);
    assert.match(texts('.notice')[1], new RegExp(`${YEAR} está a terminar.*Ver o que falta \\(1\\)`));
    assert.deepEqual(texts('.notice.setup button'), ['Receitas', 'Veículo', 'Condomínio', 'Tarifas']); // only what is missing
    $('.notice.setup li:last-child .chip').click();
    await until(() => $('h1').textContent === 'Tarifas');
    assert.match($(`#${window.scrolledTo} .todo`).textContent, /Faltam as tarifas/);
    // The card of the members says, for each one, that it is not known where the revenues come from.
    $('.notice.setup .chip').click();
    await until(() => window.scrolledTo === 'members');
    const members = await store.getMembers();
    const marked = () => [...document.querySelectorAll('.member .work-button.pending')];
    assert.equal(marked().length, members.length);
    assert.match(marked()[0].dataset.tip, /Falta o meio de subsistência/);
    marked()[0].click();
    assert.match($('dialog h2').textContent, /Trabalho e receitas/);
    leaveDialog();
    for (const member of members) await store.updateMember(member.id, { ...member, occupations: ['unemployed'] });
    await main.start();
    await until(() => texts('.notice.setup li').join() === 'Veículo,Condomínio,Tarifas');
    assert.equal(marked().length, 0);
    assert.match($('#cars .todo').textContent, /Falta o veículo/);
    assert.equal($('#no-car').checked, false);
    $('#no-car').click();
    await until(() => texts('.notice.setup li').join() === 'Condomínio,Tarifas');
    assert.equal((await store.getConfig()).preferences.noCar, true);
    assert.ok($('#no-car').checked);
    assert.equal($('.without-contract'), null); // a phone belongs to a member, so the house does not need it
    $('#no-car').click();
    await until(() => texts('.notice.setup li').length === 3);
    // A condominium without an amount, or that nobody pays, is missing until it has both.
    [...document.querySelectorAll('.notice.setup .chip')].find((link) => link.textContent === 'Condomínio').click();
    await until(() => window.scrolledTo === `house-${water.slice(6)}`);
    assert.match($(`#house-${water.slice(6)} .todo`).textContent, /Falta no condomínio/);
    await payCondominium(store, water.slice(6));
    await main.start();
    await until(() => texts('.notice.setup li').join() === 'Veículo,Tarifas');
  });

  await t.test('the notices are shown one at a time, with what is missing first, and only the user moves them', async () => {
    await open(`${YEAR}-12-17`, { complete: false });
    const shown = () => [...document.querySelectorAll('.notices .notice:not(.away)')].map((notice) => notice.classList[1]);
    const current = () => $('.slide-dot[aria-current]').getAttribute('aria-label');
    assert.deepEqual([shown(), current()], [['setup'], 'Aviso 1 de 2']);
    document.querySelectorAll('.slide-dot')[1].click();
    assert.deepEqual([shown(), current()], [['turn'], 'Aviso 2 de 2']);
    await go('monthly');
    assert.deepEqual(shown(), ['turn']); // the one being read stays on another page
    $('.slide-arrow').click();
    assert.deepEqual(shown(), ['setup']);
    const touch = (type, x) => $('.slides').dispatchEvent(Object.assign(new window.Event(type), { touches: [{ clientX: x, clientY: 0 }], changedTouches: [{ clientX: x, clientY: 0 }] }));
    touch('touchstart', 200);
    touch('touchend', 100);
    assert.deepEqual(shown(), ['turn']);
    // With only one left there is nothing to move.
    [...document.querySelectorAll('.notice.turn button')].at(-1).click();
    await until(() => !$('.notice.turn'));
    assert.ok($('.notice.setup'));
    assert.equal($('.slide-dot'), null);
  });

  await t.test('without members the profile does not ask about vehicles', async () => {
    const { url, store } = await startApp(t, { today: `${YEAR}-06-01` });
    baseUrl = url;
    window.location.hash = '#/profile';
    await main.start();
    assert.equal($('#no-car'), null);
    await store.addMember({ name: 'Ana' });
    await main.start();
    assert.ok($('#no-car'));
  });

  await t.test('December always has a notice, even with nothing missing', async () => {
    const store = await open(`${YEAR}-12-01`);
    await store.updateBill(YEAR, 'water', water.slice(6), 4, { amount: 1, paid: true });
    await main.render();
    assert.match($('.notice').textContent, /está a terminar.*podem mudar membros.*está tudo preenchido e pago/);
  });

  await t.test('December says what is missing, and the notice that was dismissed stays away until the stage changes', async () => {
    const store = await open(`${YEAR}-12-20`);
    assert.match($('.notice').textContent, /Ver o que falta \(1\)/);
    assert.equal($('.notice a').dataset.tip, 'Valores em falta: 1. Contas por pagar: 0.');
    assert.equal($('#close-year'), null);
    [...document.querySelectorAll('.notice button')].at(-1).click();
    await until(() => !$('.notice'));
    await main.start();
    assert.equal($('.notice'), null);
    assert.deepEqual(listedYears({ blocked: true }).slice(0, 1), [String(YEAR - 1)]); // the next year is not there before its plan
    $('.page-head a[href="#/closing"]').click();
    await until(() => $('h1')?.textContent === 'Passagem de ano');
    assert.equal($('.notice'), null);
    assert.equal($('#close'), null);
    $('#start-plan').click();
    await until(() => $('#plan-members'));
    assert.equal($('#year').value, String(YEAR));
    assert.match($('#close').textContent, /a partir de 25 de dezembro/);
    assert.equal($('#close-year'), null);
    await go('overview');
    assert.match($('.notice').textContent, new RegExp(`O plano de ${YEAR + 1} está em rascunho.*Por confirmar: Membros da família, Trabalhos e receitas`));
    assert.equal((await store.getConfig()).plan.year, YEAR + 1);
  });

  await t.test('in the last days of December the year in use and its month stay, until the plan is closed', async () => {
    const store = await open(`${YEAR}-12-28`);
    assert.equal($('#year').value, String(YEAR));
    assert.equal($('#family thead .now').textContent.toLowerCase(), 'dez');
    await store.startPlan(YEAR + 1, new Date(YEAR, 11, 28));
    await main.start();
    assert.equal($('#year').value, String(YEAR));
    chooseYear(YEAR + 1);
    await until(() => $('#year').value === String(YEAR + 1));
    assert.match($('#year').textContent, /rascunho/);
    assert.equal($('#family thead .now'), null);
    // What is confirmed is kept, and the plan can then be closed.
    await goToClosing();
    for (const step of ['members', 'work', 'contracts', 'tariffs']) {
      $(`#plan-${step}`).click();
      await until(() => $(`#plan-${step}`)?.defaultChecked); // drawn again with what was saved
    }
    await go('overview');
    assert.match($('.notice').textContent, /está revisto\. Já o pode fechar/);
    await goToClosing();
    await confirmClosing();
    await until(() => window.location.hash === '#/monthly' && $('#year')?.value === String(YEAR + 1));
    await main.start();
    await go('overview');
    assert.equal($('#year').textContent, String(YEAR + 1));
    assert.equal($('#family thead .now').textContent.toLowerCase(), 'jan');
    assert.equal($('.turn'), null);
  });

  await t.test('from 1 January the notice returns, and last year is still the one in use', async () => {
    store = await open(`${YEAR + 1}-01-01`);
    assert.match($('.notice').textContent, new RegExp(`${YEAR} terminou e o plano de ${YEAR + 1} ainda não foi iniciado.*Ver o que falta \\(5\\)`));
    await go('monthly');
    assert.equal($('#year').value, String(YEAR));
    openForm('food');
    assert.equal($('#food-form [name="month"]').value, '11');
    leaveDialog();
    assert.ok($('.notice #start-plan'));
    assert.equal($('.notice #close-year'), null);
  });

  await t.test('the missing data is listed, with links to each table', async () => {
    // The bill of December has no contract, so it is not checked.
    const telecom = (await store.getHousehold()).contracts.find(({ kind }) => kind === 'telecom');
    await store.updateHouseholdItem('contracts', telecom.id, { ...telecom, to: `${YEAR}-11-30` });
    await main.start();
    await goToClosing();
    assert.deepEqual(texts('#missing h3'), ['Meses sem valor', 'Contas por pagar', 'Serviços não verificados']);
    assert.match($('.missing-list li').textContent, /Água · Águas Exemplo mai/);
    assert.match(texts('#missing .missing-list li').at(-1), /Tv\/Net\/Voz dez$/);
    assert.equal(document.querySelectorAll('nav a[href="#/closing"]').length, 0);
    $('.missing-list button').click();
    await until(() => window.scrolledTo === water);
  });

  await t.test('closing opens the next year, empty and with every month editable', async () => {
    await goToClosing();
    $('#start-plan').click();
    await until(() => $('#close-year'));
    // It is only closed after saying yes to what is missing.
    $('#close-year').click();
    await until(() => $('dialog.confirm'));
    assert.match($('dialog.confirm').textContent, /Por confirmar: Membros da família.*Valores em falta: 1\./);
    $('dialog.confirm .popup-foot button').click();
    assert.deepEqual((await store.getConfig()).closedYears, []);
    await confirmClosing();
    await until(() => $('#year')?.value === String(YEAR + 1));
    // The new year asks to confirm the prices, once.
    assert.match($('.tariffs-notice').textContent, new RegExp(`Confirme as tarifas de ${YEAR + 1}.*Água, Luz, Gás`));
    [...document.querySelectorAll('.tariffs-notice button')].at(-1).click();
    await until(() => !$('.notice'));
    assert.equal(document.querySelectorAll(`#${water} input.cell`).length, 12);
    assert.equal($(`#${water}-11`).value, '');
    openForm('food');
    assert.equal($('#food-form [name="month"]').value, '0');
    leaveDialog();
    assert.ok(listedYears().includes(String(YEAR)));
    await go('overview');
    assert.equal($('#year').value, String(YEAR + 1));
    assert.ok($('#family .result'));
  });

  await t.test('a closed year only shows its values, until it is opened again', async () => {
    chooseYear(YEAR);
    await until(() => $('.notice.closed'));
    assert.equal($('#year').textContent, `${YEAR} (fechado)`);
    await go('monthly');
    assert.equal($('#food-add'), null);
    assert.equal(document.querySelectorAll('#view input, #view .cell').length, 0);
    assert.match($(`#${water}`).textContent, /Valor final a pagar30,00.*Pago/);
    $('.notice .actions button').click();
    assert.match($('.notice').textContent, new RegExp(`Reabrir ${YEAR}\\?`));
    $('.notice .primary').click();
    await until(() => $('#food-add'));
    assert.equal(document.querySelectorAll(`#${water} input.cell`).length, 12);
  });

  await t.test('the new year shows the estimate of last year\'s readings, and the car starts without costs but keeps its alerts', async () => {
    const store = await open(`${YEAR + 1}-01-01`);
    const houseId = water.slice(6);
    for (const [month, used] of [['10', 100], ['11', 112]]) {
      await store.addReading('water', { houseId, date: `${YEAR}-${month}-20`, billMonth: month === '10' ? `${YEAR}-12` : `${YEAR + 1}-01`, values: { water: used } });
    }
    const car = await dummyCar(store);
    await store.addCarEntry('maintenance', { carId: car.id, type: 'service', date: `${YEAR}-03-01`, month: `${YEAR}-03`, amount: 90, km: 1000, title: '', notes: '', parts: ['oil'] });
    await store.addCarEntry('refuels', { carId: car.id, fuel: 'petrol', date: `${YEAR}-11-01`, month: `${YEAR}-11`, km: 15_000, price: 1, amount: 10 });
    await store.closeYear(YEAR);
    await main.start();
    await go('monthly');
    assert.equal($('#year').value, String(YEAR + 1));
    assert.equal($(`#${water}-0`).value, '');
    const estimated = [...document.querySelectorAll(`#${water} tbody tr`)].find((row) => /estimad/i.test(row.querySelector('th').textContent));
    assert.match(estimated.querySelector('td').textContent, /\d,\d{2}/);
    await go('car');
    assert.match($('#refuels .found').textContent, new RegExp(String(YEAR + 1)));
    assert.match($('#alerts [data-part="oil"]').textContent, /14\s?000/);
  });

  await t.test('the plan can be started from the notice, which opens it', async () => {
    await open(`${YEAR + 1}-01-01`);
    await go('monthly');
    $('.notice #start-plan').click();
    await until(() => $('h1').textContent === 'Passagem de ano' && $('#plan-members'));
    assert.equal($('#year').value, String(YEAR));
  });
});

test('cards can be moved', async (t) => {
  const { url, store } = await startApp(t, { years: [dummyYear(YEAR)] });
  baseUrl = url;
  const { id: houseId } = await dummyHouse(store);
  await store.addHouseholdItem('amounts', { houseId, kind: 'condominium', amount: 40, dueDay: 8, from: `${YEAR}-01-01` });
  const [energy, water, telecom, condominium] = ['energy', 'water', 'telecom', 'condominium'].map((kind) => `${kind}-${houseId}`);
  const cards = () => [...document.querySelectorAll('#view .card')].map((card) => card.id);
  const saved = async () => (await store.getConfig()).preferences.cards;
  const press = (id, key) => $(`#${id} .move`).dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  const choose = (id, text) => {
    $(`#${id} .move`).click();
    [...document.querySelectorAll('.menu button')].find((option) => option.textContent === text).click();
  };
  const untilSaved = async (page, order) => {
    for (const start = Date.now(); Date.now() - start < PATIENCE && (await saved())[page]?.join() !== order?.join();) await new Promise((resolve) => { setTimeout(resolve, 10); });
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
    assert.deepEqual(cards(), ['summary', 'food', energy, water, telecom, condominium]);
    $(`#${energy}-0`).value = '12';
    press(water, 'ArrowUp');
    press(water, 'ArrowUp');
    assert.deepEqual(cards(), ['summary', water, 'food', energy, telecom, condominium]);
    assert.match($(`#${water} .move`).getAttribute('aria-label'), /Água · Águas Exemplo, posição 2 de 6/);
    assert.equal($(`#${energy}-0`).value, '12');
    await untilSaved('monthly', cards());
  });

  await t.test('with the menu, and the order is there on the next visit, for each page', async () => {
    choose(condominium, 'Mover para o início');
    assert.equal(cards()[0], condominium);
    assert.equal($('.menu'), null);
    await untilSaved('monthly', cards());
    await go('tariffs');
    assert.equal(cards()[0], 'tariffs-water');
    await main.start();
    await go('monthly');
    assert.equal(cards()[0], condominium);
    $('#show-charts').click();
    await until(() => $('#chart-summary'));
    assert.equal(cards()[0], 'chart-summary');
    $('#show-tables').click();
    await until(() => $('#summary'));
  });

  await t.test('and the original order can be restored', async () => {
    choose(water, 'Repor a ordem original');
    assert.deepEqual(cards(), ['summary', 'food', energy, water, telecom, condominium]);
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
  const add = (form, values, parts = []) => {
    openForm(form);
    for (const part of parts) $(`#${form}-form [value="${part}"]`).checked = true;
    for (const [name, value] of Object.entries(values)) {
      input(form, name).value = value;
      if (name === 'date') fire(input(form, name), 'change');
    }
    fire($(`#${form}-form`), 'submit');
  };
  const rows = (id) => [...document.querySelectorAll(`#${id} tbody tr`)].map((row) => [...row.children].map((cell) => cell.textContent));
  const picked = () => $('#vehicle-picker strong')?.textContent;
  const pick = (id) => $(`#pick-${id}`).click();

  await t.test('without a car it links to the profile', async () => {
    assert.equal($('#refuels'), null);
    assert.equal($('#car a').getAttribute('href'), '#/profile');
    await dummyCar(store);
    await main.start();
    await until(() => $('#refuels'));
    assert.equal($('#car'), null); // only the drawing at the top
    assert.deepEqual([picked(), document.querySelectorAll('.vehicle-symbol').length, $('#vehicle-after')], ['Marca A', 1, null]);
    fire($('.vehicle-symbol'), 'pointerover');
    assert.match($('.tip .vehicle-tip').textContent, /^Marca A/);
    assert.ok($('.tip .person-picture'));
    fire(document.body, 'pointerover');
  });

  await t.test('refuels: one car, next month from day 25, and distance per fuel from last year', async () => {
    openForm('refuel');
    // The vehicle is the one of the page, at the top of the form, and the month follows from the date.
    assert.equal($('#refuel-form .section').querySelector('.chosen-vehicle').textContent, 'Marca A');
    assert.deepEqual([input('refuel', 'carId'), input('refuel', 'month')], [null, null]);
    leaveDialog();
    add('refuel', { date: `${YEAR - 1}-12-20`, fuel: 'lpg', km: '1000', price: '0,9', amount: '36' });
    await until(() => /1\s?000/.test($('#vehicle-picker .picked-km')?.textContent));
    add('refuel', { date: `${YEAR}-01-10`, fuel: 'lpg', km: '1420', price: '0,9', amount: '36' });
    await until(() => rows('refuels').length === 1);
    add('refuel', { date: `${YEAR}-08-26`, fuel: 'petrol', km: '1500', amount: '20' });
    await until(() => rows('refuels').length === 2);
    assert.match($('.toast').textContent, /Conta para: setembro/i);
    const [petrol, lpg] = rows('refuels');
    assert.deepEqual([petrol[1], petrol[4], petrol[5]], ['set', '–', '–']);
    assert.deepEqual([lpg[1], lpg[4], lpg[5], lpg[8]], ['jan', '420', '40', 'Marca A']);
    openForm('refuel');
    assert.equal(input('refuel', 'fuel').value, 'petrol'); // the same as the last time
    leaveDialog();
    // On a phone each value has the name of its column.
    assert.deepEqual([...document.querySelectorAll('#refuels tbody tr:first-child td')].slice(0, 3).map((cell) => cell.dataset.label), ['Mês', 'Combustível', 'KM']);
  });

  await t.test('maintenance by type fills the monthly table, with the detail on hover, and the alerts', async () => {
    add('maintenance', { type: 'service', date: `${YEAR}-03-20`, km: '1450', amount: '100', title: 'Óleo <b>' }, ['oil']);
    await until(() => rows('maintenance').length === 1);
    add('maintenance', { type: 'iuc', date: `${YEAR}-01-05`, amount: '50' });
    await until(() => rows('maintenance').length === 2);
    const line = (name) => rows('car-costs').find((row) => row[0] === name);
    assert.deepEqual([line('Revisão')[3], line('IUC')[1], line('Total do veículo')[1], line('Total do veículo').at(-1)], ['100,00', '50,00', '86,00', '206,00']);
    assert.deepEqual(rows('car-costs').map((row) => row[0]), ['Manutenções e encargos', 'IUC', 'Seguro', 'Inspeção', 'Revisão', 'Reparação', 'Outro', 'Total sem combustível',
      'Combustível', 'Gasolina', 'GPL', 'Total de combustível', 'Total do veículo']);
    assert.equal($('#car-costs b'), null);
    fire([...document.querySelectorAll('#car-costs .has-tip')].at(-1), 'pointerover');
    assert.match($('.tip').textContent, /Gasolina · 20,00/);
    fire(document.body, 'pointerover');
    assert.equal($('.tip'), null);
    assert.equal($('#alerts [data-part="oil"] .status').textContent, 'Em dia');
    assert.match($('#alerts [data-part="oil"]').textContent, /Faltam 14\s?950 km · 50 km feitos/);
    assert.equal($('#alerts [data-part="oil"] [role="meter"]').getAttribute('aria-valuenow'), '50');
    $('#limit-oil').value = '40';
    fire($('#limit-oil'), 'change');
    await until(() => $('#alerts [data-part="oil"] .status').textContent === 'Trocar');
    assert.equal($('#alerts li').dataset.part, 'oil'); // what is closest to its limit comes first
  });

  await t.test('the bell says how many notifications are not read, and shows ten at a time', async () => {
    const [car] = (await store.getCar()).cars;
    const bell = () => $('#notifications');
    const count = () => (bell().querySelector('.bell-count').hidden ? 0 : Number(bell().querySelector('.bell-count').textContent));
    const items = () => [...document.querySelectorAll('.notification')];
    assert.equal(count(), 1); // the oil, whose limit was changed to 40 km
    assert.ok(bell().querySelector('.bell-count.bad'));
    bell().click();
    assert.equal(items().length, 1);
    assert.match(items()[0].textContent, /Óleo · Marca APassou 10 km do limite de 40 km/);
    const toggle = () => items()[0].querySelector('.notification-foot .link');
    assert.deepEqual([toggle().textContent, items()[0].matches('.unread')], ['Marcar como lida', true]);
    toggle().click();
    assert.deepEqual([toggle().textContent, items()[0].matches('.unread'), count()], ['Marcar como não lida', false, 0]);
    await until(async () => Object.values((await store.getConfig()).notifications).includes(true));
    toggle().click();
    assert.equal(count(), 1);
    await until(async () => Object.values((await store.getConfig()).notifications).includes(false));
    bell().click(); // it closes
    assert.equal(items().length, 0);

    // Clicking one shows its part in the vehicle, and marks it as read, which stays after the page is opened again.
    await go('overview');
    bell().click();
    items()[0].querySelector('.notification-open').click();
    await until(() => $('#alert-oil'));
    assert.equal(picked(), car.name);
    assert.equal(count(), 0);
    await until(async () => Object.values((await store.getConfig()).notifications).every(Boolean));
    await main.start();
    assert.equal(count(), 0);

    // With more than ten, the others come while scrolling, or with the button at the end.
    const saved = [];
    for (let index = 0; index < 12; index += 1) {
      saved.push(await store.addCarEntry('maintenance', { carId: car.id, type: 'service', date: `${YEAR - 5}-01-${10 + index}`, month: `${YEAR - 5}-01`, amount: 1, km: 100 + index * 60, title: '', notes: '', parts: ['oil'] }));
      saved.push(await store.addCarEntry('maintenance', { carId: car.id, type: 'other', date: `${YEAR - 5}-01-${10 + index}`, month: `${YEAR - 5}-01`, amount: 1, km: 150 + index * 60, title: '', notes: '', parts: [] }));
    }
    await main.start();
    assert.equal(count(), 0); // those of parts already changed have nothing to do
    bell().click();
    assert.equal(items().length, 10);
    assert.match(items()[1].textContent, /Trocado em/);
    $('.notification-more').click();
    assert.equal(items().length, 13);
    assert.equal($('.notification-more').hidden, true);
    items()[2].querySelector('.notification-foot .link').click();
    assert.equal(count(), 1);
    $('.notification-head .link').click();
    assert.equal(count(), 0);
    bell().click();
    for (const { id } of saved) await store.removeCarEntry('maintenance', id);
    await main.start();
  });

  await t.test('a refuel is edited in a popup, with what it has', () => {
    $('#refuels tbody .link').click();
    assert.match($('dialog h2').textContent, /^Editar · Gasolina · 26\/08/);
    assert.deepEqual([input('refuel', 'km').value, input('refuel', 'amount').value, input('refuel', 'date').value], ['1500', '20,00', `${YEAR}-08-26`]);
    [...document.querySelectorAll('#refuel-form .actions button')].find((button) => button.textContent === 'Cancelar').click();
    assert.equal($('dialog'), null);
  });

  await t.test('the month follows from the date, and one that is edited keeps it while the date is the same', async () => {
    const [{ id: carId }] = (await store.getCar()).cars;
    const saved = await store.addCarEntry('maintenance', { carId, type: 'other', date: `${YEAR}-05-28`, month: `${YEAR}-05`, amount: 5, km: null, title: 'Lavagem', notes: '', parts: [] });
    await main.start();
    const latest = async () => (await store.getCar()).maintenance.find(({ id }) => id === saved.id);
    const edit = async (values) => {
      [...document.querySelectorAll('#maintenance tbody tr')].find((row) => /Lavagem/.test(row.textContent)).querySelector('.link').click();
      for (const [name, value] of Object.entries(values)) input('maintenance', name).value = value;
      submitForm('maintenance');
      await until(() => !$('dialog'));
    };
    const submitForm = (form) => fire($(`#${form}-form`), 'submit');
    assert.equal(input('maintenance', 'notes'), null);
    await edit({ notes: 'Uma linha\nOutra linha' });
    assert.deepEqual([(await latest()).month, (await latest()).notes], [`${YEAR}-05`, 'Uma linha\nOutra linha']);
    await edit({ date: `${YEAR}-05-29` });
    assert.equal((await latest()).month, `${YEAR}-06`);
    await store.removeCarEntry('maintenance', saved.id);
    await main.start();
  });

  await t.test('parts changed need the km', async () => {
    add('maintenance', { type: 'repair', date: `${YEAR}-04-05`, amount: '10' }, ['brakes']);
    await until(() => /KM/.test($('dialog .problem').textContent));
    leaveDialog();
  });

  await t.test('the expenses show the sums, without a form, and highlight the month being managed', async () => {
    await go('monthly');
    const [fuel, costs, total] = rows('car');
    assert.deepEqual([fuel[1], fuel[9], costs[2], costs[3], costs[10], total[1]], ['36,00', '20,00', '0,00', '100,00', '–', '86,00']);
    assert.equal($('#car form'), null);
    // The names of the lines open the card where the entries are.
    assert.deepEqual([...document.querySelectorAll('#car tbody .link')].map((link) => link.textContent), ['Combustível', 'Manutenção e encargos dos veículos']);
    document.querySelector('#car tbody .link').click();
    await until(() => $('#refuels'));
    await go('monthly');
    assert.match($('#summary .has-tip').dataset.tip, /GPL · 36,00/);
    assert.equal($('#summary thead .now').textContent, 'set');
    openForm('food');
    assert.equal($('#food-form [name="month"]').value, '8');
    leaveDialog();
  });

  await t.test('with a second car there is a choice, and each car has its own entries', async () => {
    await dummyCar(store, { model: 'B', year: 2020, electrification: 'phev', fuels: ['diesel'] });
    await go('car');
    const [first, second] = (await store.getCar()).cars;
    await until(() => $(`#pick-${second.id}`));
    pick(second.id);
    await until(() => picked() === 'Marca B');
    assert.equal($(`#pick-${second.id}`).getAttribute('aria-pressed'), 'true');
    assert.equal(rows('refuels').length, 0);
    openForm('refuel');
    assert.deepEqual([...input('refuel', 'fuel').options].map((option) => option.value), ['diesel', 'electric']);
    assert.match($('#refuel-form').textContent, /Custo\/L \/ kWh/);
    assert.equal($('#refuel-form .chosen-vehicle').textContent, 'Marca B');
    leaveDialog();
    // The arrows and a wheel move along them too. At the end, the wheel moves the page.
    $('#vehicle-after').click();
    await until(() => picked() === 'Marca A' && rows('refuels').length === 2);
    const wheel = (deltaY) => {
      const event = Object.assign(new window.Event('wheel', { bubbles: true, cancelable: true }), { deltaX: 0, deltaY });
      $('.vehicle-strip').dispatchEvent(event);
      return event.defaultPrevented;
    };
    assert.equal(wheel(-100), false);
    assert.equal(wheel(100), true);
    await until(() => picked() === 'Marca B');
    $('#vehicle-before').click();
    await until(() => picked() === 'Marca A' && rows('refuels').length === 2);
  });

  await t.test('the maintenance of every year and vehicle can be searched', async () => {
    const [first, second] = (await store.getCar()).cars;
    const add = (carId, year, title, parts) => store.addCarEntry('maintenance', { carId, type: 'repair', date: `${year}-05-02`, month: `${year}-05`, amount: 80, km: 900, title, notes: '', parts });
    const saved = [await add(first.id, YEAR - 3, 'Troca', ['frontTyres']), await add(second.id, YEAR - 1, 'Pneu furado', [])];
    await main.start();
    const search = (id, value, event) => fire(Object.assign($(`#maintenance-${id}`), { value }), event);
    assert.equal($('#maintenance-found').textContent, '');
    search('text', 'pneus', 'input');
    const found = () => rows('maintenance-found').map(([date, name]) => `${date.slice(-2)} ${name}`);
    assert.deepEqual(found(), [`${(YEAR - 1) % 100} ${second.name}`, `${(YEAR - 3) % 100} ${first.name}`]);
    assert.match($('#maintenance-found .found').textContent, /^Última vez em 02\/05/);
    search('car', first.id, 'change');
    assert.equal(found().length, 1);
    search('text', 'xyz', 'input');
    assert.match($('#maintenance-found').textContent, /Nada encontrado/);
    $('#maintenance-search-form button').click();
    assert.equal($('#maintenance-found').textContent, '');
    assert.equal($('#maintenance-archive'), null); // nothing is in the archive
    await store.archiveYears([YEAR - 3], new Date(`${YEAR}-09-15T12:00:00`));
    await main.start();
    search('text', 'pneus', 'input');
    assert.equal(found().length, 1);
    $('#maintenance-archive').click();
    assert.equal(found().length, 2);
    $('#maintenance-archive').click();
    $('#maintenance-search-form button').click();
    await store.archiveYears([], new Date(`${YEAR}-09-15T12:00:00`));
    for (const { id } of saved) await store.removeCarEntry('maintenance', id);
    await main.start();
  });

  await t.test('a car that left the family is only in the years when it was used', async () => {
    const [first, second] = (await store.getCar()).cars;
    const leave = (car, endedOn) => store.updateHouseholdItem('cars', car.id, { ...car, endedOn, endReason: endedOn && 'scrapped' });
    await leave(second, `${YEAR - 1}-10-01`);
    await main.start();
    assert.deepEqual([document.querySelectorAll('.vehicle-symbol').length, picked()], [1, first.name]);

    // In the year before it is there, with what it cost and no alerts.
    chooseYear(YEAR - 1);
    await until(() => $(`#pick-${second.id}`));
    if (picked() !== 'Marca B') pick(second.id);
    await until(() => picked() === 'Marca B');
    assert.match($('#vehicle-picker .badge').textContent, /^abatido em 01\/10/);
    assert.deepEqual([Boolean($('#refuels')), $('#alerts')], [true, null]);

    // The costs of this year stay, but the months after the end do not count as zero.
    await leave(first, `${YEAR}-08-27`);
    await main.start();
    assert.equal(rows('car-costs').find((row) => row[0] === 'Total sem combustível')[9], '–');
    assert.deepEqual([rows('refuels').length, $('#alerts')], [2, null]);
    await main.start();
    await leave(first, null);
    await leave(second, null);
    await main.start();
  });

  await t.test('a cost of 25 December counts for January, which can only be opened when the plan of that year is started', async () => {
    const { url: other, store: december } = await startApp(t, { today: `${YEAR}-12-26` });
    baseUrl = other;
    await dummyCar(december);
    await main.start();
    add('maintenance', { type: 'other', date: `${YEAR}-12-24`, amount: '3' });
    await until(() => rows('maintenance').length === 1);
    add('maintenance', { type: 'other', date: `${YEAR}-12-25`, amount: '5' });
    await until(() => $('#maintenance .upcoming'));
    assert.deepEqual((await december.getCar()).maintenance.map(({ month }) => month).sort(), [`${YEAR}-12`, `${YEAR + 1}-01`]);
    assert.equal(rows('maintenance').length, 1);
    assert.match($('#maintenance .upcoming').textContent, new RegExp(`já conta para janeiro.*${YEAR + 1}`, 'i'));
    assert.equal($('#maintenance .upcoming button'), null);
    await december.startPlan(YEAR + 1, new Date(`${YEAR}-12-26T12:00:00`));
    await main.start();
    $('#maintenance .upcoming button').click();
    await until(() => $('#year').value === String(YEAR + 1) && rows('maintenance').length === 1);
    assert.equal(rows('maintenance')[0][1], 'jan');
    chooseYear(YEAR);
    await until(() => $('#year').value === String(YEAR));
    baseUrl = url;
    await main.start();
  });

  await t.test('without any car in the year there is nothing to calculate', async () => {
    const { url: other, store: empty } = await startApp(t, { today: `${YEAR}-08-26` });
    baseUrl = other;
    await dummyCar(empty, { endedOn: `${YEAR - 1}-03-01`, endReason: 'sold' });
    await main.start();
    assert.equal($('#car h2').textContent, `Nenhum veículo em ${YEAR}`);
    assert.deepEqual([$('#car-costs'), $('#refuel-add'), $('#maintenance-add')], [null, null, null]);
    await go('monthly');
    assert.equal($('#car'), null);
    baseUrl = url;
    await go('car');
    await main.start();
  });

  await t.test('dates open the calendar of the application', async () => {
    openForm('refuel');
    $('#refuel-form .picker button').click();
    assert.ok($('.calendar'));
    $('.calendar [data-value$="-15"]').click();
    assert.equal($('.calendar'), null);
    assert.match(input('refuel', 'date').value, /-15$/);
  });

  await t.test('an empty field is explained by the application', () => {
    input('refuel', 'km').value = '';
    $('#refuel-form').reportValidity();
    assert.equal($('.tip').textContent, 'Preencha este campo.');
    assert.equal(document.activeElement, input('refuel', 'km'));
  });
});

test('the profile: members, houses, contracts and cars', async (t) => {
  const { url, store } = await startApp(t);
  baseUrl = url;
  await main.start();
  await go('profile');
  const input = (form, name) => $(`#${form}-form [name="${name}"]`);
  const type = (form, values) => {
    for (const [name, value] of Object.entries(values)) {
      input(form, name).value = value;
      fire(input(form, name), 'input');
      fire(input(form, name), 'change');
    }
  };
  const tick = (form, name, value, on = true) => {
    const box = $(`#${form}-form [name="${name}"]${value ? `[value="${value}"]` : ''}`);
    box.checked = on;
    fire(box, 'change');
  };
  const open = openForm;
  const cancel = (form) => {
    [...document.querySelectorAll(`#${form}-form .actions button`)].find((button) => button.textContent === 'Cancelar').click();
    $('dialog.confirm button.danger')?.click();
  };
  const submit = (form) => fire($(`#${form}-form`), 'submit');
  let house;

  await t.test('without members there are no houses and no cars to add', async () => {
    assert.equal($('#house-add'), null);
    assert.equal($('#vehicle-add'), null);
    assert.deepEqual(texts('.needs:not(.pending)'), Array(2).fill('Primeiro adicione um membro da família.'));
    for (const name of ['Ana', 'Rui']) {
      open('member');
      named(name, 'Exemplo');
      fire($('#member-form'), 'submit');
      await until(() => texts('#members .member-name').includes(`${name} Exemplo`) && !$('dialog'));
    }
    // From here on they are as those saved before the last name was asked for.
    for (const { id, firstName } of await store.getMembers()) await store.updateMember(id, { name: firstName });
    await main.start();
    assert.equal($('.needs:not(.pending)'), null);
  });

  await t.test('a member has a gender and a place in the tax return, shown with the name', async () => {
    const row = () => $('#members .members > li');
    row().querySelector('[aria-label="Editar"]').click();
    const { elements } = $('#member-form');
    [elements.gender.value, elements.taxRole.value] = ['female', 'taxpayerA'];
    fire($('#member-form'), 'submit');
    await until(() => row().querySelector('.gender'));
    assert.equal(row().querySelector('.gender').getAttribute('aria-label'), 'Feminino');
    assert.ok(row().querySelector('.gender').classList.contains('female')); // gives the colour
    assert.match(row().textContent, /Ana♀.*Sujeito A/);
    const [ana] = await store.getMembers();
    assert.deepEqual([ana.gender, ana.taxRole], ['female', 'taxpayerA']);
  });

  await t.test('the relation between two members is filled in on both sides, with the civil status of the couple', async () => {
    const rowOf = (name) => [...document.querySelectorAll('#members .members > li')].find((item) => item.querySelector('.member-name').textContent === name);
    const editMember = (name) => rowOf(name).querySelector('[aria-label="Editar"]').click();
    const relation = () => $('#member-form [name^="relation-"]');
    editMember('Rui');
    assert.deepEqual([...relation().querySelectorAll('optgroup')].map(({ label }) => label), ['Casal', 'Ascendentes', 'Descendentes', 'Outros familiares', 'Por casamento ou união']);
    relation().value = 'spouse';
    fire(relation(), 'change');
    const status = $('#member-form [name="civilStatus"]');
    assert.deepEqual([status.value, status.disabled], ['married', true]);
    fire($('#member-form'), 'submit');
    await until(() => !$('dialog') && rowOf('Ana').querySelector('.relatives'));
    assert.match(rowOf('Ana').querySelector('.relatives').textContent, /^Casad.* com Rui$/);
    assert.match(rowOf('Rui').querySelector('.relatives').textContent, /^Casad.* com Ana$/);
    editMember('Ana');
    relation().value = '';
    fire(relation(), 'change');
    $('#member-form [name="civilStatus"]').value = '';
    fire($('#member-form'), 'submit');
    await until(() => !$('dialog') && !$('#members .relatives'));
  });

  await t.test('a rented house does not pay the condominium unless it is ticked', async () => {
    open('house');
    assert.equal(input('house', 'paysCondominium').checked, true);
    const isHidden = () => input('house', 'residents').closest('fieldset').hidden;
    const endName = () => input('house', 'to').closest('.field').textContent;
    assert.match(endName(), /^Vendido em$/);
    type('house', { ownership: 'letOut', to: `${YEAR}-12-31` });
    assert.equal(isHidden(), true);
    type('house', { name: 'Casa <b>', description: 'Perto do rio', type: 'villa', ownership: 'rented' });
    assert.match(endName(), /^Até$/);
    assert.deepEqual([isHidden(), input('house', 'to').value], [false, '']); // a sale is not the end of a rent
    assert.equal(input('house', 'paysCondominium').checked, false);
    // Nobody is chosen at first. The mistake is at the top, with the field in red until it is corrected.
    assert.equal(document.querySelectorAll('#house-form [name="residents"]:checked').length, 0);
    submit('house');
    const group = () => input('house', 'residents').closest('fieldset');
    await until(() => group().getAttribute('aria-invalid') === 'true');
    assert.match($('dialog .problem').textContent, /pelo menos uma pessoa/);
    assert.ok($('dialog .problem').compareDocumentPosition($('#house-form')) & 4); // the form comes after
    await until(() => true);
    for (const { value } of document.querySelectorAll('#house-form [name="residents"]')) tick('house', 'residents', value);
    assert.equal(group().hasAttribute('aria-invalid'), false);
    submit('house');
    await until(() => $('#houses .item') && !$('dialog'));
    assert.match($('.toast').textContent, /^Novo imóvel criado: Casa <b>Quem vive nele: Ana, Rui/);
    assert.equal($('#houses [aria-label="Remover"]'), null); // a property always stays
    [house] = (await store.getHousehold()).houses;
    assert.equal(house.residents.length, 2);
    assert.match($('#houses .item').textContent, /Casa <b>Vivenda.*Arrendado a um senhorio.*Quem vive neleAna, Rui.*CondomínioNão.*DescriçãoPerto do rio/);
  });

  await t.test('the tax number of a member and the tax document of a property can be read without editing', async () => {
    const row = () => $('#members .members > li');
    row().querySelector('[aria-label="Editar"]').click();
    $('#member-form').elements.nif.value = '123456789';
    fire($('#member-form'), 'submit');
    await until(() => /Sujeito A · NIF: 123 456 789/.test(row().textContent));
    assert.equal($('#houses .about .fold'), null); // nothing is known yet
    $('#houses .about [aria-label="Editar"]').click();
    type('house', { initialValue: '1 000,50', parish: 'Freguesia Exemplo', buildingType: 'urban', article: '12', matrixYear: '1999' });
    submit('house');
    await until(() => $('#houses .about .fold'));
    const facts = [...document.querySelectorAll('#houses .about .fold .facts > div')].map((fact) => [...fact.children].map((part) => part.textContent.replace(/\s/g, ' ')));
    assert.deepEqual(facts, [['Freguesia', 'Freguesia Exemplo'], ['Valor inicial (€)', '1 000,50'], ['Tipo de prédio', 'Urbano'], ['Artigo', '12'], ['Ano de inscrição na matriz', '1999']]);
    assert.doesNotMatch($('#houses .about').textContent, /Morada/); // the parish alone is not an address
    $('#houses .about [aria-label="Editar"]').click();
    assert.deepEqual(['district', 'municipality', 'parish', 'street'].map((name) => input('house', name).closest('details')?.querySelector('h3').textContent), [...Array(3).fill('Caderneta predial'), undefined]);
    assert.equal(input('house', 'initialValue').value.replace(/\s/g, ' '), '1 000,50');
    cancel('house');
  });

  await t.test('the district, the municipality and the parish are chosen from lists that depend on each other', async () => {
    $('#houses .about [aria-label="Editar"]').click();
    const choose = (name, value) => fire(Object.assign(input('house', name), { value }), 'change');
    const values = () => ['district', 'municipality', 'parish'].map((name) => input('house', name).value);
    const offered = (name) => {
      input('house', name).click();
      const found = [...document.querySelectorAll('#house-form .options [role="option"]')].map((option) => option.dataset.value);
      fire(input('house', name), 'blur');
      return found;
    };
    choose('parish', '');
    choose('municipality', 'sintra'); // fills the district, and adds the code
    assert.deepEqual(values(), ['11 - Lisboa', '11 - Sintra', '']);
    assert.ok(offered('parish').includes('05 - Colares'));
    choose('parish', 'Colares');
    choose('municipality', 'Cascais');
    assert.deepEqual(values(), ['11 - Lisboa', '05 - Cascais', '']);
    choose('parish', 'Nome antigo'); // is not in the list
    choose('district', 'Faro');
    assert.deepEqual(values(), ['08 - Faro', '', '']);
    assert.ok(offered('municipality').includes('14 - Tavira') && !offered('municipality').includes('11 - Sintra'));
    choose('country', 'Espanha');
    assert.deepEqual(offered('district'), []);
    cancel('house');
  });

  await t.test('each member has a badge for the houses they own or live in, which says what they are', async () => {
    const [ana, rui] = await store.getMembers();
    const badges = () => [...document.querySelectorAll('#members .house-badge')];
    assert.deepEqual(badges().map((badge) => badge.querySelector('svg').dataset.kind), ['rented', 'rented']);
    assert.match(badges()[0].dataset.tip, /^Casa <b> · Arrendado a um senhorio · vive nele/);
    $('#houses .about [aria-label="Editar"]').click();
    assert.equal(input('house', 'owners').closest('fieldset').hidden, true); // it belongs to the landlord
    type('house', { ownership: 'owned' });
    assert.equal(input('house', 'owners').closest('fieldset').hidden, false);
    document.querySelector(`#house-form [name="owners"][value="${ana.id}"]`).click();
    document.querySelector(`#house-form [name="residents"][value="${rui.id}"]`).click();
    input('house', 'mainHome').click();
    submit('house');
    await until(() => badges().length === 1);
    assert.equal(badges()[0].querySelector('svg').dataset.kind, 'main');
    assert.equal(badges()[0].dataset.tip, 'Casa <b> · Habitação principal · proprietário · vive nele');
    assert.match($('#houses .about').textContent, /ProprietáriosAna.*FreguesiaFreguesia Exemplo/);
    badges()[0].click();
    assert.equal(document.activeElement, $('#houses .house'));
    await store.updateHouseholdItem('houses', house.id, { ...(await store.getHousehold()).houses[0], ownership: 'rented', mainHome: false, residents: [ana.id, rui.id] });
    await main.start();
    await until(() => badges().length === 2);
  });

  await t.test('a new rent closes the one before, and fills the month in the expenses', async () => {
    const form = `rent-${house.id}`;
    for (const [amount, from] of [['500', `${YEAR}-01-01`], ['520,50', `${YEAR}-03-01`]]) {
      open(form);
      type(form, { amount, from });
      submit(form);
      await until(() => texts('[data-amount]').some((text) => text.startsWith(amount)));
    }
    const [current, before] = texts('[data-amount]');
    assert.match(current, /520,50.*por mês desde 01\/03/);
    assert.doesNotMatch(current, /até/);
    assert.match(before, /500,00.*desde 01\/01.*até 2[89]\/02/);
    await go('monthly');
    const key = `rent-${house.id}`;
    assert.equal($(`#${key} h2`).textContent, 'Renda');
    $(`#${key}-defined-2`).click();
    await until(() => $(`#${key}-2`).value === '520,50');
    assert.equal($(`#${key}-defined-2`), null);
    assert.equal((await store.getExpenses(YEAR)).bills[key].months[2].paid, false);
    await go('profile');
  });

  await t.test('the company comes from a list that is searched while typing', async () => {
    const [ana] = await store.getMembers();
    const form = `contract-${house.id}`;
    // Each service has a drawing, which is grey until it has a contract.
    const tile = (service) => $(`#houses [data-tile="${service}"]`);
    const grey = () => [...document.querySelectorAll('#houses .service-tile.missing')].map((item) => item.dataset.tile);
    assert.deepEqual(grey(), ['water', 'electricity', 'gas', 'telecom']);
    assert.match($('#houses .house').textContent, /Ainda não há contratos/);
    tile('gas').click();
    assert.deepEqual([...input(form, 'kind').options].map(({ value }) => value), ['energy', 'gas']); // it can come with the electricity
    assert.equal(input(form, 'kind').value, 'gas');
    assert.equal(input(form, 'amount').closest('.field').hidden, true); // it depends on what is used
    assert.equal($(`#${form}-form .joint`).hidden, true);
    cancel(form);
    tile('water').click();
    type(form, { holderId: ana.id, from: `${YEAR}-01-01` });
    assert.equal(input(form, 'payer').value, ana.id); // who has the contract pays it, until someone else is chosen
    input(form, 'provider').value = 'aguas coimbra';
    fire(input(form, 'provider'), 'input');
    const options = [...document.querySelectorAll('.options [role="option"]')];
    const found = options.find((option) => option.dataset.value === 'Águas de Coimbra');
    assert.ok(found && options.length < 6);
    found.click();
    assert.equal($('.options'), null);
    assert.equal(input(form, 'provider').value, 'Águas de Coimbra');
    submit(form);
    await until(() => $('[data-contract]') && !$('dialog'));
    assert.match($('.toast').textContent, /^Novo contrato criado: Água · Águas de CoimbraImóvel: Casa <b>Em nome de: AnaQuem paga: Ana/);
    // What is not in the list can be used, and is there the next time.
    assert.deepEqual(grey(), ['electricity', 'gas', 'telecom']);
    tile('water').click(); // now it leads to the contract
    assert.equal(document.activeElement.dataset.service, 'water');
    tile('telecom').click();
    assert.equal(input(form, 'amount').closest('.field').hidden, false);
    type(form, { provider: 'Rede Nova', amount: '35,5', holderId: ana.id, from: `${YEAR}-01-01` });
    submit(form);
    await until(() => document.querySelectorAll('[data-contract]').length === 2);
    assert.match($('[data-service="telecom"] [data-contract]').textContent, /35,50\s€ por mês/);
    assert.ok((await store.getCatalog()).providers.some(({ name }) => name === 'Rede Nova'));
    await go('monthly');
    assert.deepEqual(texts('#view .card h2').slice(-3), ['Água · Águas de Coimbra', 'Tv/Net/Voz · Rede Nova', 'Renda']);
    await go('profile');
  });

  await t.test('a contract ends after its bills are paid, and the next one can be paid by two people', async () => {
    const [ana, rui] = await store.getMembers();
    const row = () => $('[data-service="water"] [data-contract]');
    const press = (element, text) => [...element.querySelectorAll('button')].find((button) => button.textContent === text).click();
    const form = `end-contract-${house.id}`;
    await store.updateBill(YEAR, 'water', house.id, 0, { amount: 20 });
    assert.match(row().textContent, /em nome de Ana/);
    press(row(), 'Terminar contrato');
    await until(() => $('.billsToPay'));
    assert.match($('.billsToPay').textContent, new RegExp(`janeiro de ${YEAR}`));
    type(form, { to: `${YEAR}-03-31` });
    submit(form);
    await until(() => /Há contas por pagar/.test($('dialog .problem').textContent));
    await store.updateBill(YEAR, 'water', house.id, 0, { paid: true });
    assert.equal($('.next-contract').hidden, true);
    tick(form, 'startsNext');
    assert.equal(input(form, 'nextFrom').value, `${YEAR}-04-01`);
    assert.equal(input(form, 'payer').value, ana.id);
    type(form, { provider: 'Outra Água', payer: 'several' });
    assert.equal($('.next-contract .divide').getAttribute('aria-pressed'), 'true');
    type(form, { [`share-${ana.id}`]: '25', [`share-${rui.id}`]: '75' });
    submit(form);
    await until(() => document.querySelectorAll('[data-service="water"] [data-contract]').length === 2);
    assert.match(row().textContent, /^Outra Água/);
    assert.deepEqual(texts('[data-service="water"] [data-charge] .grow').map((text) => text.split(' desde')[0]), ['AN25%RU75%', 'AN']);
    assert.match(texts('[data-service="water"] [data-charge]')[1], /Contas até agora: 20,00/);
    // Each member has what they own and what they are in charge of, apart from each other.
    const charges = $(`[data-member="${ana.id}"] .member-part.charges`);
    assert.match(charges.querySelector('.year-part').textContent, new RegExp(`^20,00.* em ${YEAR} \\(100%\\)`));
    const tips = [...charges.querySelectorAll('.mini')].map((item) => item.dataset.tip);
    assert.ok(tips.includes('Tv/Net/Voz · Casa <b>'), tips.join());
    [...charges.querySelectorAll('.mini')].find((tile) => tile.dataset.tip.startsWith('Tv')).click();
    assert.equal(document.activeElement.dataset.payers, `telecom-${house.id}`);
    assert.equal($(`[data-member="${rui.id}"] .belongings .mini svg`).dataset.kind, 'rented');
  });

  await t.test('a phone is added to a member in a popup, with its insurance, and ends in another', async () => {
    const [, rui] = await store.getMembers();
    const own = (selector) => $(`[data-member="${rui.id}"] ${selector}`);
    const tile = () => own('.phone-badge');
    const press = (text, element = $('dialog')) => [...element.querySelectorAll('button')].find((button) => button.textContent === text).click();
    own('[aria-label="Adicionar encargo"]').click();
    assert.match($('dialog h2').textContent, /Novo encargo de Rui/);
    const telecom = (await store.getHousehold()).contracts.find(({ kind }) => kind === 'telecom');
    type('charge', { linkedTo: telecom.id });
    assert.equal(input('charge', 'provider').value, 'Rede Nova');
    assert.deepEqual([input('charge', 'holderId').value, input('charge', 'payer').value], [rui.id, rui.id]);
    assert.equal($('.insurance').hidden, true);
    tick('charge', 'isInsured');
    assert.equal($('.insurance').hidden, false);
    type('charge', { amount: 'x', from: `${YEAR}-01-01`, insurer: 'Seguros Exemplo', insuranceAmount: '3' });
    submit('charge');
    await until(() => $('dialog .problem').textContent); // a mistake is shown in the popup, which stays open
    type('charge', { amount: '12,50' });
    submit('charge');
    await until(() => tile() && !$('dialog'));
    assert.match($('.toast').textContent, /^Novo contrato criado: Telemóvel · Rede NovaMembro: Rui.*Relacionado com: Rede Nova.*Seguradora: Seguros Exemplo/);
    assert.equal(tile().querySelector('svg').dataset.kind, 'insured');
    assert.match(tile().dataset.tip, /^Telemóvel · Rede Nova · 12,50.* por mês · pago por Rui · com seguro \(Seguros Exemplo\)$/);

    // In the expenses, it is in the card of the contract of the house, with a line for each one and the total at the end.
    await go('monthly');
    const card = $(`#telecom-${house.id}`);
    const [main, ...others] = [...card.querySelectorAll('.bill-line th')].map((item) => item.textContent);
    assert.match(main, /^Tv\/Net\/Voz · .*Rede Nova$/);
    assert.deepEqual(others, ['Telemóvel · Rui', 'Seguro de telemóvel · Rui']);
    assert.equal(card.querySelector('tbody').lastElementChild.querySelector('th').textContent, 'Total');
    assert.ok(!texts('#view .card h2').some((text) => /^(Telemóvel|Seguro)/.test(text)));
    assert.ok(![...document.querySelectorAll('#summary th[scope="row"]')].some((item) => /^Telemóvel/.test(item.textContent)));
    const totalOf = () => card.isConnected ? null : $(`#telecom-${house.id} tbody`).lastElementChild.querySelectorAll('td')[0].textContent;
    const before = parseFloat(card.querySelector('tbody').lastElementChild.querySelectorAll('td')[0].textContent.replace(',', '.')) || 0;
    $(`#mobile-${rui.id}-defined-0`).click();
    await until(() => totalOf() && parseFloat(totalOf().replace(',', '.')) === before + 12.5);
    await store.updateBill(YEAR, 'mobile', rui.id, 0, { amount: null });
    await go('profile');

    tile().click();
    assert.match($('dialog').textContent, /em nome de Rui.*relacionado com Rede Nova.*Seguros Exemplo.*3,00/);
    const [phone, insurance] = document.querySelectorAll('dialog .service');
    assert.ok(insurance);
    press('Terminar contrato', phone);
    const form = `end-contract-mobile-${rui.id}`;
    assert.equal(input(form, 'startsNext').checked, true); // the next one is suggested
    type(form, { to: `${YEAR}-03-31`, provider: 'Outra Rede', amount: '9' });
    assert.equal(input(form, 'nextFrom').value, `${YEAR}-04-01`);
    submit(form);
    await until(() => !$('dialog'));
    const contracts = (await store.getHousehold()).contracts.filter(({ kind }) => kind === 'mobile');
    assert.deepEqual(contracts.map(({ provider, amount, to }) => [provider, amount, to]), [['Rede Nova', 12.5, `${YEAR}-03-31`], ['Outra Rede', 9, null]]);

    await go('monthly');
    const key = `mobile-${rui.id}`;
    assert.ok(texts('#view .card h2').some((text) => /^Telemóvel · .*Rui$/.test(text)));
    $(`#${key}-defined-0`).click();
    await until(() => $(`#${key}-0`).value === '12,50');
    await go('profile');
  });

  await t.test('what nobody was chosen to pay is a mark in the charges of a member, until someone is', async () => {
    const [ana] = await store.getMembers();
    const marks = () => [...document.querySelectorAll('.member-part.charges .unassigned')];
    const rent = () => marks().find((item) => /^Falta dizer quem paga: .*Renda/.test(item.dataset.tip));
    assert.ok(rent(), marks().map((item) => item.dataset.tip).join());
    // It is added in the last card of the charges, also when there are none.
    for (const part of document.querySelectorAll('.member-part.charges')) assert.ok(part.querySelector('.minis').lastElementChild.matches('.add-charge'));
    assert.ok($('#houses .without-contract').compareDocumentPosition($('#houses .services')) & window.Node.DOCUMENT_POSITION_FOLLOWING);
    rent().click();
    [...document.querySelectorAll('dialog .unassigned-list button')].find((item) => item.textContent.startsWith('Renda'))?.click();
    assert.equal($('dialog'), null);
    assert.equal(document.activeElement.dataset.payers, `rent-${house.id}`);
    const charge = await store.addHouseholdItem('charges', { kind: 'rent', placeId: house.id, from: `${YEAR}-01-01`, shares: [{ memberId: ana.id, percent: 100 }] });
    await main.start();
    await until(() => !rent());
    await store.removeHouseholdItem('charges', charge.id);
    await main.start();
    await until(rent);
  });

  await t.test('the form of a vehicle follows its kind and powertrain, and mistakes are shown at once', async () => {
    open('vehicle');
    const kind = () => $('.car-type').textContent;
    await until(() => /combustíveis/.test(kind()));
    type('vehicle', { make: 'renault' });
    assert.equal(input('vehicle', 'make').value, 'Renault');
    input('vehicle', 'model').click();
    assert.ok(texts('.options [role="option"]').includes('Clio'));
    type('vehicle', { model: 'clio', year: '2020' });
    tick('vehicle', 'fuels', 'petrol');
    assert.match(kind(), /Gasolina/);
    tick('vehicle', 'fuels', 'lpg');
    assert.match(kind(), /Bicombustível/);
    assert.equal(input('vehicle', 'lpgSince').closest('label').hidden, false);
    tick('vehicle', 'fuels', 'lpg', false);
    tick('vehicle', 'fuels', 'diesel');
    assert.match(kind(), /gasolina e gasóleo ao mesmo tempo/);
    tick('vehicle', 'fuels', 'diesel', false);
    type('vehicle', { electrification: 'mhev' });
    assert.match(kind(), /Mild hybrid \(MHEV\).*Não carrega na tomada/);
    const fuelsHidden = () => input('vehicle', 'fuels').closest('fieldset').hidden;
    const boxes = () => [...document.querySelectorAll('#vehicle-form [name="fuels"]')];
    assert.deepEqual(boxes().map((box) => box.value), ['petrol', 'diesel', 'lpg']);
    type('vehicle', { electrification: 'bev' });
    assert.deepEqual([fuelsHidden(), boxes()[0].closest('fieldset').disabled, boxes().some((box) => box.checked)], [false, true, false]);
    type('vehicle', { electrification: 'none' });
    assert.deepEqual([boxes()[0].closest('fieldset').disabled, boxes().map((box) => box.checked)], [false, [true, false, false]]);
    type('vehicle', { electrification: 'bev' });
    type('vehicle', { vehicleKind: 'bicycle' });
    assert.deepEqual([...input('vehicle', 'electrification').options].map((option) => option.textContent), ['Sem motor', '100% elétrico (EV)']);
    assert.equal(fuelsHidden(), true);
    type('vehicle', { vehicleKind: 'car', electrification: 'phev' });
    assert.equal(fuelsHidden(), false);
    type('vehicle', { plate: 'aa 00 aa' });
    submit('vehicle');
    await until(() => $('[data-car]') && !$('dialog'));
    assert.match($('.toast').textContent, /^Novo veículo criado: Renault ClioProprietário: Ana/);
    assert.match($('[data-car]').textContent, /Renault ClioCarro · 2020Ativo.*ProprietárioAna.*Híbrido plug-in \(PHEV\): Gasolina \+ Eletricidade.*AA-00-AA/);
  });

  await t.test('the registration certificate of a vehicle can be filled in as it is printed', async () => {
    const edit = () => $('[data-car] [aria-label="Editar"]').click();
    edit();
    const block = () => $('#vehicle-form .registration');
    type('vehicle', { vehicleKind: 'bicycle' });
    assert.equal(block().hidden, true);
    type('vehicle', { vehicleKind: 'car' });
    assert.equal(block().hidden, false);
    type('vehicle', { registeredOn: '2015-06-07' });
    assert.deepEqual([input('vehicle', 'year').value, input('vehicle', 'year').disabled], ['2015', true]);
    type('vehicle', { registeredOn: '' });
    assert.equal(input('vehicle', 'year').disabled, false);
    type('vehicle', {
      registeredOn: '2020-02-03', color: 'Azul e Outra', category: 'light', engineSize: '1200', chassis: 'xxx00000000000001', power: 'abc', voltage: '-',
      grossWeight: '1500', towingWeight: '700', co2: '150', co2Method: 'NEDC', wankel: 'no', notes: 'GPL-REG 00',
    });
    assert.match($('.car-type').textContent, /potência/);
    submit('vehicle');
    await until(() => /potência/.test($('dialog .problem').textContent));
    assert.equal((await store.getHousehold()).cars[0].registration.color, ''); // nothing is lost in silence
    type('vehicle', { power: '40.5' });
    assert.doesNotMatch($('.car-type').textContent, /potência/);
    submit('vehicle');
    await until(() => !$('.registration'));
    assert.deepEqual((await store.getHousehold()).cars[0].registration, {
      date: '2020-02-03', color: 'Azul e Outra', category: 'light', engineSize: 1200, chassis: 'XXX00000000000001', power: 40.5, voltage: null,
      grossWeight: 1500, towingWeight: 700, co2: 150, co2Method: 'NEDC', wankel: false,
    });
    edit();
    assert.deepEqual(['registeredOn', 'power', 'voltage', 'wankel', 'co2Method'].map((name) => input('vehicle', name).value), ['2020-02-03', '40,5', '', 'no', 'NEDC']);
    cancel('vehicle');
  });

  await t.test('what is edited opens in a popup, with what it has', () => {
    for (const [form, item, title, name, value] of [
      ['member', '#members .member', 'Editar · Ana', 'firstName', 'Ana'], ['vehicle', '[data-car]', 'Editar · Renault Clio', 'model', 'Clio'],
      ['house', '#houses .about', 'Editar · Casa <b>', 'name', 'Casa <b>'],
      [`contract-${house.id}`, '#houses [data-service="water"] [data-contract]', 'Editar · Água · Outra Água', 'provider', 'Outra Água'],
      [`rent-${house.id}`, '[data-amount]', 'Editar', 'amount', '520,50'],
    ]) {
      $(`${item} [aria-label="Editar"]`).click();
      assert.equal($('dialog h2').textContent, title);
      assert.ok($('dialog').contains($(`#${form}-form`)));
      assert.equal(input(form, name).value, value);
      cancel(form);
      assert.equal($('dialog'), null);
    }
  });

  await t.test('only what has to be filled in has a mark', () => {
    open('house');
    const marked = [...document.querySelectorAll('#house-form .star')].map((mark) => mark.parentElement.textContent);
    assert.deepEqual(marked, ['Nome do imóvel *', 'Quem vive nele *', 'Valor por mês *', 'Pagar até ao dia *', 'Desde *', 'Quem paga *']);
    assert.match($('#house-form .required-note').textContent, /Obrigatório/);
    cancel('house');
  });

  await t.test('everything known about a vehicle can be read without editing it', async () => {
    const { registration } = (await store.getHousehold()).cars[0];
    const facts = Object.fromEntries([...document.querySelectorAll('[data-car] .facts > div')].map((fact) => [...fact.children].map((part) => part.textContent)));
    assert.equal(facts['Número de quadro'], registration.chassis);
    assert.equal(facts['Motor Wankel'], 'Não');
    assert.equal('Voltagem (V)' in facts, false); // what is not known is not shown
    assert.equal($('[data-car] details').open, false);
  });

  await t.test('each member has a badge for every vehicle, which leads to its card', () => {
    const badges = [...document.querySelectorAll('#members .vehicle-badge')];
    assert.deepEqual(badges.map((badge) => badge.dataset.tip), ['Renault Clio']);
    assert.match(badges[0].closest('.member').textContent, /^ANAna/);
    assert.equal(badges[0].querySelector('svg').dataset.kind, 'car');
    badges[0].click();
    assert.equal(document.activeElement, $('[data-car]'));
    assert.ok($('[data-car]').classList.contains('found-here'));
  });

  await t.test('a vehicle that is removed goes to the history, with the reason and the date', async () => {
    assert.deepEqual(texts('#view .card h2').slice(0, 3), ['Membros da família', 'Imóveis', 'Veículos']);
    assert.equal($('#vehicle-history'), null);
    const { id: carId } = (await store.getHousehold()).cars[0];
    await store.addCarEntry('refuels', { carId, fuel: 'petrol', date: `${YEAR}-01-01`, month: `${YEAR}-01`, km: 1, price: null, amount: 1 });
    $('[data-car] [aria-label="Remover veículo"]').click();
    assert.deepEqual([input('end-vehicle', 'reason').required, input('end-vehicle', 'date').required], [true, true]);
    submit('end-vehicle');
    await until(() => /motivo e a data/.test($('dialog .problem').textContent));
    pressRemove('end-vehicle'); // it has costs, so it is not a mistake
    await until(() => /Passe-o ao histórico/.test($('dialog .problem').textContent));
    type('end-vehicle', { reason: 'sold', date: `${YEAR}-03-04` });
    submit('end-vehicle');
    await until(() => $('#vehicle-history [data-car].ended') && !$('dialog'));
    assert.match($('.toast').textContent, /^Passou ao histórico: Renault Clio/);
    assert.match($('#vehicle-history .status').textContent, /^vendido em 04\/03/);
    assert.deepEqual([$('#members .vehicle-badge'), $('#vehicle-history [aria-label="Remover veículo"]')], [null, null]);
    assert.equal((await store.getCar()).refuels.length, 1);

    // It can come back when it was not true.
    $('#vehicle-history [aria-label="Editar"]').click();
    assert.equal(input('vehicle', 'endReason').closest('.section').hidden, false);
    type('vehicle', { endReason: '' });
    submit('vehicle');
    await until(() => $('[data-car]') && !$('#vehicle-history'));
    assert.equal((await store.getHousehold()).cars[0].endedOn, null);
  });

  await t.test('a picture is added, changed and removed without touching the information', async () => {
    const image = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 1]).toString('base64')}`;
    window.createImageBitmap = async (file) => { if (file.type !== 'image/png') throw new Error(); return { width: 1600, height: 400 }; };
    let size;
    window.HTMLCanvasElement.prototype.getContext = () => ({ fillRect() {}, drawImage: (...values) => { size = values.slice(3); } });
    window.HTMLCanvasElement.prototype.toDataURL = () => image;
    const picture = () => $('#members .item-picture');
    const choose = (type) => {
      Object.defineProperty($('#picture-file'), 'files', { value: [new window.File(['x'], 'x', { type })], configurable: true });
      fire($('#picture-file'), 'change');
    };
    assert.equal(picture().getAttribute('aria-label'), 'Adicionar imagem de Ana');
    picture().click();
    choose('text/plain');
    await until(() => /JPG, PNG ou WebP/.test($('dialog .problem').textContent));
    choose('image/png');
    await until(() => picture().querySelector('img') && !$('dialog'));
    assert.deepEqual(size, [800, 200]);
    assert.match($('.toast').textContent, /^Imagem adicionada: Ana/);
    const address = picture().querySelector('img').getAttribute('src');
    picture().click();
    assert.equal($('dialog img').getAttribute('src'), address);
    choose('image/png');
    await until(() => !$('dialog') && picture().querySelector('img').getAttribute('src') !== address);
    picture().click();
    $('dialog .danger').click();
    await until(() => !$('dialog') && !picture().querySelector('img'));
    assert.equal(document.querySelectorAll('[data-car] .item-picture, #houses .item-picture').length, 2);

    // It is also in the popup that edits, where what was typed stays.
    $('#members .member [aria-label="Editar"]').click();
    input('member', 'firstName').value = 'Ana Maria';
    $('#member-form .item-picture').click();
    choose('image/png');
    await until(() => $('#member-form .item-picture img') && picture().querySelector('img'));
    assert.deepEqual([document.querySelectorAll('dialog').length, input('member', 'firstName').value], [1, 'Ana Maria']);
    $('#member-form .item-picture').click();
    [...document.querySelectorAll('dialog')].at(-1).querySelector('.danger').click();
    await until(() => !$('#member-form .item-picture img') && !picture().querySelector('img'));
    cancel('member');

    // The picture of a new member is saved with it.
    open('member');
    $('#member-form .item-picture').click();
    choose('image/png');
    await until(() => $('#member-form .item-picture img'));
    assert.deepEqual(Object.keys((await store.getPictures()).members), []);
    type('member', { firstName: 'Eva', lastName: 'Exemplo', nickname: 'Eva' });
    submit('member');
    await until(() => texts('#members .member-name').includes('Eva') && !$('dialog'));
    const eva = (await store.getMembers()).find(({ name }) => name === 'Eva');
    assert.deepEqual(Object.keys((await store.getPictures()).members), [eva.id]);
    $('.toast .link, .toast button').click();
    await until(() => !texts('#members .member-name').includes('Eva'));
    assert.deepEqual((await store.getPictures()).members, {});
  });

  await t.test('the owner of a vehicle is in charge of its refuels and maintenance, which are given to others in the row of the member', async () => {
    const { id: placeId, ownerId } = (await store.getHousehold()).cars[0];
    const rui = (await store.getMembers()).find(({ name }) => name === 'Rui');
    const tiles = (id) => [...document.querySelectorAll(`[data-member="${id}"] .charge-tile`)].filter((tile) => /Clio/.test(tile.dataset.tip));
    const names = (id) => tiles(id).map((tile) => tile.dataset.tip);
    const people = () => [...document.querySelectorAll('dialog .person')];
    const chosen = () => people().filter((person) => person.getAttribute('aria-pressed') === 'true').map((person) => person.getAttribute('aria-label'));
    const saved = async (kind) => (await store.getHousehold()).charges.filter((charge) => charge.kind === kind).map(({ from, shares }) => [from, shares.map(({ memberId, percent }) => (memberId === ownerId ? `ana ${percent}` : `rui ${percent}`)).join()]);
    assert.equal($('[data-car] .payers'), null); // it is not in the vehicle
    assert.deepEqual([names(ownerId), names(rui.id)], [['Abastecimentos · Renault Clio', 'Manutenções · Renault Clio'], []]);
    assert.deepEqual(tiles(ownerId).map((tile) => tile.querySelector('svg').dataset.kind), ['refuels', 'maintenance']);

    const id = `in-charge-refuels-${placeId}`;
    tiles(ownerId)[0].click();
    assert.deepEqual([$('dialog h2').textContent, chosen()], ['Abastecimentos · Renault Clio', ['Ana']]);
    assert.equal($('dialog .divide').textContent, 'Dividir'); // it does not look like a person
    people().find((person) => person.getAttribute('aria-label') === 'Rui').click();
    assert.match($('dialog').textContent, /Rui passa a ser responsável.*Ana fica no histórico/);
    const today = input(id, 'from').value;
    submit(id);
    await until(() => names(rui.id).length === 1 && !$('dialog'));
    assert.match($('.toast').textContent, /^Novo responsável pelo encargo: Abastecimentos · Renault Clio.*Antes: Ana/);
    assert.deepEqual([names(ownerId), names(rui.id), await saved('refuels'), await saved('maintenance')],
      [['Manutenções · Renault Clio'], ['Abastecimentos · Renault Clio'], [[today, 'rui 100']], []]);

    // The date cannot be before the last change, and going back on the same day leaves nothing.
    tiles(rui.id)[0].click();
    assert.match(texts('dialog .payers li')[1], /^AN .*até/);
    people().find((person) => person.getAttribute('aria-label') === 'Ana').click();
    type(id, { from: '2001-01-01' });
    submit(id);
    await until(() => /última mudança/.test($('dialog .problem').textContent));
    assert.equal(input(id, 'from').getAttribute('aria-invalid'), 'true');
    await until(() => true);
    type(id, { from: today });
    submit(id);
    await until(() => names(rui.id).length === 0 && !$('dialog'));
    assert.deepEqual(await saved('refuels'), []);

    // Anything of the family can be added to a member, alone or with a part.
    $(`[data-member="${rui.id}"] [aria-label="Adicionar encargo"]`).click();
    const kinds = [...input('charge', 'kind').options].map((option) => option.textContent);
    assert.equal(input('charge', 'kind').selectedOptions[0].textContent, 'Novo telemóvel');
    // Properties, vehicles and phones, everywhere.
    const places = ['Renda', 'Manutenções', 'Novo telemóvel'].map((kind) => kinds.indexOf(kind));
    assert.ok(places[0] >= 0 && places[0] < places[1] && places[1] < places[2], kinds.join());
    assert.deepEqual([...document.querySelectorAll('#view .card')].map((card) => card.id), ['members', 'houses', 'cars']);
    const order = (selector) => [...document.querySelectorAll(`[data-member="${ownerId}"] ${selector} .mini`)].map((tile) => (tile.classList.contains('phone-badge') ? 2 : Number(/Clio/.test(tile.dataset.tip))));
    for (const selector of ['.belongings', '.charges']) assert.deepEqual(order(selector), order(selector).toSorted(), selector);
    assert.deepEqual([...new Set(order('.belongings'))], [0, 1]);
    type('charge', { kind: 'maintenance' });
    assert.match($('#charge-form').textContent, /Agora paga: Ana/);
    type('charge', { payer: 'several', [`share-${ownerId}`]: '60', [`share-${rui.id}`]: '30' });
    submit('charge');
    await until(() => /somar 100/.test($('dialog .problem').textContent));
    await until(() => true);
    type('charge', { [`share-${rui.id}`]: '40' });
    submit('charge');
    await until(() => names(rui.id).length === 1 && !$('dialog'));
    assert.deepEqual([names(rui.id), await saved('maintenance')], [['Manutenções · Renault Clio · paga 40%'], [[today, 'ana 60,rui 40']]]);
    await store.removeHouseholdItem('charges', (await store.getHousehold()).charges.find(({ kind }) => kind === 'maintenance').id);
    await main.start();

    // Another member can pay a single cost.
    await go('car');
    openForm('maintenance');
    const options = () => [...input('maintenance', 'payerId').options].map((option) => option.textContent);
    assert.deepEqual(options(), ['Ana (responsável)', 'Rui']);
    type('maintenance', { type: 'repair', date: `${YEAR}-02-03`, amount: '15', payerId: rui.id });
    submit('maintenance');
    await until(() => /Rui/.test($('#maintenance tbody')?.textContent) && !$('dialog'));
    const [cost] = (await store.getCar()).maintenance;
    assert.equal(cost.payerId, rui.id);
    await store.removeCarEntry('maintenance', cost.id);
    await go('profile');
    await main.start();
  });

  await t.test('a new owner pays the costs from the day chosen', async () => {
    const [ana, rui] = await store.getMembers();
    const car = (await store.getHousehold()).cars[0];
    $('[data-car] [aria-label="Editar"]').click();
    const block = () => input('vehicle', 'chargesFrom').closest('.fields');
    assert.equal(block().hidden, true);
    type('vehicle', { ownerId: rui.id });
    assert.equal(block().hidden, false);
    submit('vehicle');
    await until(() => /Responsável pelo encargo: Rui \(Abastecimentos, Manutenções\)/.test($('.toast')?.textContent) && !$('dialog'));
    const { charges, cars } = await store.getHousehold();
    const own = charges.filter(({ placeId }) => placeId === car.id);
    assert.deepEqual([own.map(({ kind }) => kind), cars[0].firstPayerId], [['refuels', 'maintenance'], ana.id]);
    for (const { id } of own) await store.removeHouseholdItem('charges', id);
    await store.updateHouseholdItem('cars', car.id, { ...cars[0], ownerId: ana.id });
    await main.start();
  });

  await t.test('who has a house or a car is not deleted, and leaves after someone else pays', async () => {
    const [ana] = await store.getMembers();
    const { id: carId } = (await store.getHousehold()).cars[0];
    $(`[data-member="${ana.id}"] [aria-label="Remover membro"]`).click();
    pressRemove('end-member');
    await until(() => /Tem imóveis ou veículos.*histórico/.test($('dialog .problem').textContent));
    // What is still theirs is listed, and leads to where it is given to someone else.
    const list = () => [...document.querySelectorAll('#end-member-form .billsToPay .link')]; // it changes with the date
    assert.ok(list().some((link) => link.textContent === 'Abastecimentos · Renault Clio'), list().map((link) => link.textContent).join());
    await until(() => true);
    type('end-member', { reason: 'other', date: `${YEAR}-12-31` });
    submit('end-member');
    await until(() => /Ainda paga/.test($('dialog .problem').textContent));
    list().find((link) => link.textContent === 'Abastecimentos · Renault Clio').click();
    assert.equal($('dialog .payers').dataset.payers, `refuels-${carId}`);
    leaveDialog();
  });

  await t.test('with two houses, the expenses show one of them or all together', async () => {
    const [ana, rui] = await store.getMembers();
    const flat = await store.addHouseholdItem('houses', { name: 'Casa B', type: 'apartment', ownership: 'owned', paysCondominium: true, residents: [rui.id] });
    await store.updateHouseholdItem('houses', house.id, { ...house, residents: [ana.id] });
    await store.addHouseholdItem('contracts', { houseId: flat.id, kind: 'water', provider: 'Outra', holderId: rui.id, from: `${YEAR}-01-01` });
    await store.updateBill(YEAR, 'water', house.id, 0, { amount: 10 });
    await store.updateBill(YEAR, 'water', flat.id, 0, { amount: 5 });
    await store.addFood(YEAR, { month: 0, amount: 7 }); // without a house, it is for the first one
    await store.addFood(YEAR, { month: 0, amount: 2, houseId: flat.id });
    await main.start();
    await go('monthly');
    const january = (name) => [...document.querySelectorAll('#summary tbody tr')].find((row) => row.firstChild.textContent.startsWith(name))?.children[1].textContent;
    assert.deepEqual([january('Água'), january('Comida')], ['15,00', '9,00']);
    assert.ok($('#car'));
    const choose = async (id) => {
      const before = $('#summary');
      $('#house').value = id;
      fire($('#house'), 'change');
      await until(() => $('#summary') && $('#summary') !== before);
      assert.equal($('#house').value, id);
    };
    await choose(flat.id);
    assert.deepEqual([january('Água'), january('Comida')], ['5,00', '2,00']);
    assert.equal($('#car'), null);
    open('food');
    assert.equal(input('food', 'houseId').value, flat.id);
    leaveDialog();
    await choose(house.id);
    assert.ok($('#car'));
    assert.deepEqual([january('Água'), january('Comida')], ['10,00', '7,00']);
    await choose('');
  });

  await t.test('a member has a first name, a last name and a nickname, and a circle with the initials', async () => {
    const [, rui] = await store.getMembers();
    await main.start();
    await go('profile');
    const row = () => $(`[data-member="${rui.id}"]`);
    const edit = () => row().querySelector('[aria-label="Editar"]').click();
    edit();
    type('member', { lastName: 'Exemplo' });
    assert.equal($('#member-form .item-picture .initials').textContent, 'RE'); // before it is saved
    submit('member');
    await until(() => !$('dialog') && row().querySelector('.member-name').textContent === 'Rui Exemplo');
    assert.equal(row().querySelector('.item-picture .initials').textContent, 'RE');
    edit();
    type('member', { nickname: 'Ruca' });
    submit('member');
    await until(() => !$('dialog') && row().querySelector('.member-name').textContent === 'Ruca');
    const saved = (await store.getMembers()).find(({ id }) => id === rui.id);
    assert.deepEqual([saved.name, saved.firstName, saved.lastName, saved.nickname], ['Ruca', 'Rui', 'Exemplo', 'Ruca']);
    await store.updateMember(rui.id, { ...saved, firstName: undefined, name: 'Rui', nickname: '' });
    await main.start();
  });

  await t.test('what a property costs each month is in sections that close, and who pays is chosen by picture', async () => {
    const [ana, rui] = await store.getMembers();
    const garage = await store.addHouseholdItem('houses', { name: 'Garagem X', type: 'garage', ownership: 'owned', paysCondominium: true });
    await main.start();
    await go('profile');
    const section = (kind) => $(`[data-house="${garage.id}"] [data-amounts="${kind}"]`);
    const people = (form) => [...document.querySelectorAll(`#${form}-form .person`)];
    const saved = async () => (await store.getHousehold()).charges.filter(({ placeId }) => placeId === garage.id).map(({ kind, from, shares }) => [kind, from, shares[0].memberId === ana.id ? 'ana' : 'rui']);
    assert.deepEqual(['mortgage', 'condominium', 'rent'].map((kind) => section(kind)?.open), [false, false, undefined]);

    const form = `condominium-${garage.id}`;
    open(form);
    assert.deepEqual(people(form).map((person) => [person.getAttribute('aria-label'), person.querySelector('.initials').textContent]), [['Ana', 'AN'], ['Rui', 'RU']]);
    type(form, { amount: '12', dueDay: '8', from: `${YEAR}-01-01` });
    assert.equal(input(form, 'to').value, `${YEAR}-12-31`); // 12 months
    // Dividing is a button of its own, with a small popup that starts with half for each one.
    const divide = () => $(`#${form}-form .divide`);
    const division = () => $('dialog .share-form');
    const parts = () => [...division().querySelectorAll('input')].map(({ value }) => value);
    const write = (index, value) => { const field = division().querySelectorAll('input')[index]; field.value = value; fire(field, 'input'); };
    people(form)[1].click();
    assert.deepEqual([people(form).map((person) => person.getAttribute('aria-pressed')), divide().getAttribute('aria-pressed'), $(`#${form}-form .chosen-people`).textContent], [['false', 'true'], 'false', 'Rui']);
    divide().click();
    assert.deepEqual([parts(), division().querySelector('[role="status"]').textContent], [['50', '50'], 'Total: 100%']);
    write(0, '70');
    assert.deepEqual(parts(), ['70', '30']); // one gets what the other leaves
    write(0, '170');
    assert.match(division().querySelector('[role="status"]').textContent, /a mais$/);
    fire(division(), 'submit');
    assert.match(division().closest('dialog').querySelector('.problem').textContent, /somar 100/);
    write(0, '70');
    fire(division(), 'submit');
    assert.deepEqual([division(), readChosen()], [null, ['70%', '30%', 'Ana 70% · Rui 30%', 'true']]);
    divide().click();
    assert.deepEqual(parts(), ['70', '30']);
    write(1, '100'); // it is no longer divided
    fire(division(), 'submit');
    assert.deepEqual([people(form).map((person) => person.getAttribute('aria-pressed')), input(form, 'payer').value], [['false', 'true'], rui.id]);
    function readChosen() {
      return [...people(form).map((person) => person.querySelector('.person-mark').textContent), $(`#${form}-form .chosen-people`).textContent, divide().getAttribute('aria-pressed')];
    }
    submit(form);
    const summary = () => section('condominium').querySelector('summary');
    await until(() => !$('dialog') && summary().querySelector('[aria-label="Rui"]') && /12,00/.test(summary().textContent));
    assert.match($('.toast').textContent, /Pagar até ao dia: 8Quem paga: Rui/);
    assert.deepEqual(await saved(), [['condominium', `${YEAR}-01-01`, 'rui']]);
    assert.equal(section('condominium').querySelector('button.person'), null); // only to be seen
    assert.ok(section('condominium').querySelector('.person-shown [data-tip="Rui"] .initials'));

    // The next one starts with the same day, and a correction can change who pays.
    open(form);
    assert.equal(input(form, 'dueDay').value, '8');
    assert.deepEqual([...input(form, 'dueDay').options].map(({ value }) => Number(value)), Array.from({ length: 31 }, (_, index) => index + 1));
    cancel(form);
    section('condominium').querySelector('[data-amount] [aria-label="Editar"]').click();
    people(form)[0].click();
    type(form, { from: `${YEAR}-02-01` });
    submit(form);
    await until(() => !$('dialog') && section('condominium').querySelector('summary [aria-label="Ana"]'));
    assert.deepEqual(await saved(), [['condominium', `${YEAR}-02-01`, 'ana']]);

    const loan = `mortgage-${garage.id}`;
    open(loan);
    type(loan, { amount: '300', from: `${YEAR}-01-01` });
    submit(loan);
    await until(() => !$('dialog') && /300,00/.test(section('mortgage').textContent));
    assert.ok([...document.querySelectorAll('.member .unassigned')].every((item) => item.dataset.tip.includes('Crédito habitação · Garagem X'))); // nobody was chosen, and it has no owners
    await go('monthly');
    assert.ok($(`#mortgage-${garage.id}`));
    assert.match($(`#condominium-${garage.id}`).textContent, /Pagar até.*08\/02/);
    await go('profile');
  });

  await t.test('the condominium is in the form of the property, in its own popup and in the charges of a member', async () => {
    const [ana, rui] = await store.getMembers();
    const shop = await store.addHouseholdItem('houses', { name: 'Loja X', type: 'shop', ownership: 'owned', paysCondominium: true });
    await main.start();
    await go('profile');
    const card = (selector) => $(`[data-house="${shop.id}"] ${selector}`);
    const edit = () => card('.about [aria-label="Editar"]').click();
    const section = () => card('[data-amounts="condominium"]');
    const amounts = async () => (await store.getHousehold()).amounts.filter(({ houseId }) => houseId === shop.id).map(({ amount, from, to }) => [amount, from, to]);
    const note = () => $('#house-form .condominium [role="status"]').textContent;

    // It is there, and can stay for later.
    edit();
    assert.equal(input('house', 'condominiumAmount').closest('fieldset').hidden, false);
    assert.equal(input('house', 'condominiumAmount').required, false);
    submit('house');
    await until(() => !$('dialog'));
    assert.deepEqual(await amounts(), []);

    edit();
    type('house', { condominiumAmount: '20', dueDay: '5', condominiumFrom: `${YEAR - 1}-01-01` });
    submit('house');
    await until(() => !$('dialog') && section().querySelector('[data-amount]'));
    assert.match(section().textContent, /terminou em 31\/12.*Defina o novo valor/); // it was only for last year

    // A later start is a new amount, and is said before saving.
    edit();
    assert.equal(input('house', 'condominiumAmount').value, '20,00');
    assert.match(note(), /^Corrige o valor atual/);
    type('house', { condominiumAmount: '22', condominiumFrom: `${YEAR}-01-01` });
    assert.match(note(), /^É um novo valor: o atual fica no histórico até 31\/12/);
    assert.equal(input('house', 'condominiumTo').value, `${YEAR}-12-31`);
    $(`#house-form [data-person="${ana.id}"]`).click();
    submit('house');
    await until(() => !$('dialog') && /AN22,00/.test(section().querySelector('summary').textContent));
    assert.deepEqual(await amounts(), [[20, `${YEAR - 1}-01-01`, `${YEAR - 1}-12-31`], [22, `${YEAR}-01-01`, `${YEAR}-12-31`]]);
    assert.doesNotMatch(section().textContent, /20,00/); // only what is paid now

    section().querySelector('[aria-label="Histórico do condomínio"]').click();
    assert.equal(document.querySelectorAll('dialog [data-amount]').length, 2);
    document.querySelectorAll('dialog [data-amount]')[1].querySelector('[aria-label="Editar"]').click();
    const old = `condominium-history-${shop.id}`;
    type(old, { amount: '19' });
    submit(old);
    await until(() => !$('dialog'));
    assert.equal((await amounts())[0][0], 19);

    // Someone else starts to pay it, and what was before stays.
    const addCharge = (member) => {
      $(`[data-member="${member.id}"] [aria-label="Adicionar encargo"]`).click();
      type('charge', { kind: 'condominium' });
    };
    addCharge(rui);
    type('charge', { houseId: shop.id });
    assert.match($('#charge-form').textContent, /22,00.*Agora paga: Ana/);
    type('charge', { from: `${YEAR}-01-02` });
    submit('charge');
    await until(() => !$('dialog') && section().querySelector('summary [aria-label="Rui"]'));
    assert.equal((await amounts()).length, 2);
    // Who pays changed after the amount started, so the form of the property does not change it.
    edit();
    assert.equal($(`#house-form [data-person="${ana.id}"]`).closest('[hidden]') !== null, true);
    assert.match(note(), /Quem paga altera-se no histórico/);
    cancel('house');

    // A property that pays it without an amount says so, and only those that pay it are offered.
    const flat = await store.addHouseholdItem('houses', { name: 'Loja Y', type: 'shop', ownership: 'owned', paysCondominium: true });
    const free = await store.addHouseholdItem('houses', { name: 'Loja W', type: 'shop', ownership: 'owned', paysCondominium: false });
    await main.start();
    await go('profile');
    const missing = () => $(`[data-house="${flat.id}"] [data-amounts="condominium"] .todo`)?.textContent;
    assert.match(missing(), /Falta no condomínio: o valor atual, quem paga/);
    const isIncomplete = () => $(`[data-house="${flat.id}"] [data-amounts="condominium"] summary .mark`) !== null;
    assert.equal(isIncomplete(), true); // its section has the mark too
    assert.equal($(`[data-house="${free.id}"] [data-amounts="condominium"]`), null);
    addCharge(rui);
    assert.ok(![...input('charge', 'houseId').options].some(({ value }) => value === free.id));
    type('charge', { houseId: flat.id });
    type('charge', { condominiumAmount: '9', dueDay: '3' });
    submit('charge');
    await until(() => !$('dialog') && /^CondomínioRU9,00/.test($(`[data-house="${flat.id}"] [data-amounts="condominium"] summary`)?.textContent));
    assert.equal(missing(), undefined);
    assert.equal(isIncomplete(), false);

    // The property and its condominium are marked together, with the same colour.
    const cards = () => [...document.querySelectorAll(`.mini[data-place="${flat.id}"]`)];
    await store.updateHouseholdItem('houses', flat.id, { ...flat, owners: [rui.id] });
    await main.start();
    await go('profile');
    assert.equal(cards().length, 2);
    assert.ok(cards().every(({ classList }) => classList.contains('house-owned')));
    fire(cards()[0], 'pointerover');
    assert.deepEqual([...document.querySelectorAll('.mini.related')], cards());
    fire($('#members'), 'pointerleave');
    assert.equal($('.mini.related'), null);

    // A new property that pays it needs to know who does.
    open('house');
    for (const { value } of document.querySelectorAll('#house-form [name="residents"]')) tick('house', 'residents', value);
    type('house', { name: 'Loja K', condominiumAmount: '5', dueDay: '1' });
    submit('house');
    await until(() => /quem paga o condomínio/.test($('dialog .problem').textContent));
    // What was typed is not lost by accident.
    $('dialog .popup-close').click();
    assert.match($('dialog.confirm').textContent, /Descartar as alterações/);
    [...document.querySelectorAll('dialog.confirm button')].find((button) => button.textContent === 'Continuar a editar').click();
    await until(() => true);
    assert.equal(input('house', 'name').value, 'Loja K');
    cancel('house');
    await until(() => !$('dialog'));
    $(`[data-member="${rui.id}"] [aria-label="Condomínio · Loja Y"]`).click();
    assert.match($('dialog h2').textContent, /Histórico do condomínio/);
    leaveDialog();
  });

  await t.test('the gas of the company of the electricity goes to the same contract, which is said before saving', async () => {
    const [ana] = await store.getMembers();
    const { id: houseId } = await store.addHouseholdItem('houses', { name: 'Casa Y', type: 'house', ownership: 'owned', paysCondominium: false, residents: [ana.id] });
    await store.addHouseholdItem('contracts', { houseId, kind: 'electricity', provider: 'Energia Z', holderId: ana.id, from: `${YEAR}-01-01`, to: null });
    await main.start();
    await go('profile');
    const form = `contract-${houseId}`;
    const contracts = $(`[data-house="${houseId}"] .contracts`);
    assert.match(contracts.querySelector('summary').textContent, /^Contratos1$/);
    assert.match(contracts.querySelector('.mark').dataset.tip, /^Completar: Luz \(Quem paga\)/); // it has contracts, but one has nobody to pay it
    contracts.querySelector('[data-tile="gas"]').click();
    const note = () => $(`#${form}-form .joint`);
    type(form, { kind: 'gas', provider: 'Gás W', holderId: ana.id, from: `${YEAR}-01-01` });
    assert.equal(note().hidden, true);
    type(form, { provider: 'Energia Z' });
    assert.match(note().textContent, /mesma empresa de Luz · Energia Z/);
    submit(form);
    await until(() => !$('dialog') && $(`[data-house="${houseId}"] [data-service="energy"]`));
    assert.match($('.toast').textContent, /Luz e gás · Energia Z/);
    assert.equal($(`[data-house="${houseId}"] [data-service="electricity"]`), null);
    await go('monthly');
    assert.deepEqual([$(`#energy-${houseId}`) !== null, $(`#electricity-${houseId}`), $(`#gas-${houseId}`)], [true, null, null]);
  });

  await t.test('a home loan that is repaid in full makes the house paid, with its price', async () => {
    const [ana] = await store.getMembers();
    const { id } = await store.addHouseholdItem('houses', { name: 'Casa Z', type: 'house', ownership: 'owned', paysCondominium: false, residents: [ana.id] });
    await main.start();
    await go('profile');
    const card = (selector) => $(`[data-house="${id}"] ${selector}`);
    card('.about [aria-label="Editar"]').click();
    type('house', { purchasePrice: '1 000,00' });
    submit('house');
    await until(() => !$('dialog') && /Valor de compra1.000,00/.test(card('.about').textContent));

    const form = `loan-${id}`;
    const summary = () => card('[data-amounts="mortgage"] summary').textContent;
    open(form);
    type(form, { debt: '500', date: `${YEAR}-01-01` });
    submit(form);
    await until(() => !$('dialog') && /Em dívida: 500,00/.test(card('[data-amounts="mortgage"]').textContent));
    open(form);
    input(form, 'repaid').value = '200';
    fire(input(form, 'repaid'), 'input');
    assert.equal(input(form, 'debt').value, '300,00'); // what is left
    input(form, 'allPaid').click();
    assert.equal(input(form, 'date').required, true);
    type(form, { repaid: '500', date: `${YEAR}-02-01` });
    submit(form);
    await until(() => !$('dialog') && /Casa paga/.test(summary()));
    assert.match(card('.paid-off').textContent, /totalmente pago desde 01\/02.*Valor de compra: 1.000,00/);
    assert.equal(card('.paid-off [hidden] button') !== null, true); // nothing more to repay
    card('[data-loan] [aria-label="Editar"]').click(); // it can be corrected
    assert.equal(input(form, 'allPaid').checked, true);
    cancel(form);
  });
});
