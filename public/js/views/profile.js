// Who the family is and what it has: members, properties with their contracts and amounts, and vehicles.
import { api } from '../api.js';
import { parseAmount } from '../budget.js';
import { FUELS, OLDEST_CAR, VEHICLE_KINDS, burnsFuel, canHaveNoFuel, carProblem, electrificationsOf, fuelsOf, savedPlate } from '../car.js';
import { h } from '../dom.js';
import { AMOUNT_KINDS, CONTRACT_KINDS, OWNERSHIPS, PROPERTY_TYPES, amountKindsOf, amountPeriods, isHome, servicesWithout } from '../household.js';
import { formatMoney, formatNumber, formatShortDate, t } from '../i18n.js';
import { GENDERS, GENDER_SYMBOLS, TAX_ROLES } from '../members.js';
import { comboInput, dateInput } from '../popups.js';
import { carDetails, powertrainName } from './car.js';
import { button as textButton, field, itemForm, markSent, options } from './forms.js';

const optional = (key) => `${t(key)} (${t('optional')})`;
const checkbox = (label, attributes) => h('label', {}, h('input', { type: 'checkbox', ...attributes }), label);
const checked = (form, name) => [...form.querySelectorAll(`[name="${name}"]:checked`)].map((input) => input.value);

/** What must exist first is explained, instead of a form that would be refused. */
const needs = (key) => h('p', { class: 'needs' }, t(key));

/** The fields of a member. What is not known yet can be left for later. */
const memberFields = (member) => [
  h('input', { name: 'name', value: member?.name, maxlength: 40, required: true, placeholder: t('name'), 'aria-label': t('name') }),
  ...[['gender', GENDERS, 'genders'], ['taxRole', TAX_ROLES, 'taxRoles']].map(([name, values, names]) => field(t(name), h('select', { name },
    h('option', { value: '' }, t('notDefined')), options(values, member?.[name], (value) => t(`${names}.${value}`))))),
];
const readMember = ({ elements }) => ({ name: elements.name.value, gender: elements.gender.value || null, taxRole: elements.taxRole.value || null });

const memberBadges = ({ gender, taxRole }) => [
  gender && h('span', { class: 'badge gender', role: 'img', tabindex: '0', 'aria-label': t(`genders.${gender}`), 'data-tip': t(`genders.${gender}`) }, `${GENDER_SYMBOLS[gender]}\uFE0E`),
  taxRole && h('span', { class: 'badge' }, t(`taxRoles.${taxRole}`)),
];

function memberRow(member, change) {
  const row = h('li', { 'data-member': member.id });
  const button = (key, onclick, className) => h('button', { type: 'button', class: className, onclick }, t(key));

  const view = () => row.replaceChildren(
    h('span', { class: 'grow' }, member.name),
    ...memberBadges(member).filter(Boolean),
    h('span', { class: 'actions' }, button('edit', edit), button('remove', askRemove, 'danger')));

  const edit = () => {
    const form = h('form', {
      class: 'inline',
      onsubmit: (event) => {
        event.preventDefault();
        change(() => api.updateMember(member.id, readMember(form)));
      },
    }, memberFields(member), h('button', { class: 'primary' }, t('save')), button('cancel', view));
    row.replaceChildren(form);
    form.elements.name.focus();
  };

  const askRemove = () => {
    const cancel = button('cancel', view);
    row.replaceChildren(
      h('span', { class: 'grow' }, t('confirmRemove', { name: member.name })),
      cancel,
      button('remove', () => change(() => api.removeMember(member.id)), 'danger'));
    cancel.focus();
  };

  view();
  return row;
}

function membersCard({ state, change }) {
  const { members } = state.config;
  const form = h('form', {
    class: 'inline',
    id: 'add-member',
    onsubmit: (event) => {
      event.preventDefault();
      change(() => api.addMember(readMember(form)));
    },
  }, memberFields(), h('button', { class: 'primary' }, t('add')));
  return h('section', { class: 'card', id: 'members' },
    h('h2', {}, t('members')),
    h('p', { class: 'muted' }, t('membersHint')),
    members.length
      ? h('ul', { class: 'rows' }, members.map((member) => memberRow(member, change)))
      : h('p', {}, t('noMembers')),
    form);
}

/** "since 01/01/2030", "until ...", or both. */
const period = ({ from, to }) => [from && t('since', { date: formatShortDate(from) }), to && t('until', { date: formatShortDate(to) })].filter(Boolean).join(' ');

function contractsOf(house, { state, change, now }, catalog) {
  const without = servicesWithout(now.getFullYear(), { houses: [house], contracts: state.household.contracts }).filter(({ months }) => months.includes(now.getMonth()));
  const contracts = state.household.contracts.filter((contract) => contract.houseId === house.id)
    .toSorted((a, b) => CONTRACT_KINDS.indexOf(a.kind) - CONTRACT_KINDS.indexOf(b.kind) || a.from.localeCompare(b.from));
  const { form, show } = itemForm({
    id: `contract-${house.id}`,
    addLabel: 'addContract',
    collapsed: true,
    build: (contract) => {
      const kind = h('select', { name: 'kind', onchange: () => { provider.querySelector('input').value = ''; } },
        options(CONTRACT_KINDS, contract?.kind, (item) => t(`billKinds.${item}`)));
      const provider = comboInput({ name: 'provider', required: true, maxlength: 100, value: contract?.provider, placeholder: t('typeToSearch') },
        () => catalog.providers.filter((item) => item.kinds.includes(kind.value)).map(({ name, place }) => ({ value: name, detail: place })));
      return [
        field(t('service'), kind), field(t('provider'), provider),
        field(t('startDate'), dateInput({ type: 'date', name: 'from', required: true, value: contract?.from })),
        field(optional('endDate'), dateInput({ type: 'date', name: 'to', value: contract?.to })),
        h('p', { class: 'muted form-hint' }, t('contractHint')),
      ];
    },
    save: (contract, { elements }) => change(() => {
      const input = { houseId: house.id, kind: elements.kind.value, provider: elements.provider.value, from: elements.from.value || null, to: elements.to.value || null };
      markSent(form);
      return contract ? api.updateInHousehold('contracts', contract.id, input) : api.addToHousehold('contracts', input);
    }),
    remove: (contract) => change(() => api.removeFromHousehold('contracts', contract.id)),
  });
  return [
    contracts.length > 0
      ? h('ul', { class: 'rows' }, contracts.map((contract) => h('li', { 'data-contract': contract.id },
        h('span', { class: 'grow' }, h('span', { class: 'muted' }, `${t(`billKinds.${contract.kind}`)}: `), contract.provider, h('span', { class: 'muted' }, ` ${period(contract)}`)),
        textButton('edit', () => show(contract)))))
      : h('p', { class: 'muted' }, t('noContracts')),
    without.length > 0 && h('p', { class: 'muted without-contract' }, t('withoutContract', { services: without.map(({ service }) => t(`billKinds.${service}`)).join(', ') })),
    form,
  ];
}

/** One kind of amount of a property: every value it had, with the current one first, and a form for the next one. */
function amountsOf(house, kind, { state, change }) {
  const periods = amountPeriods(state.household.amounts, house.id, kind).reverse();
  const { form, show } = itemForm({
    id: `${kind}-${house.id}`,
    addLabel: 'addAmount',
    collapsed: true,
    build: (item) => [
      field(t('monthlyAmount'), h('input', { name: 'amount', required: true, autocomplete: 'off', inputmode: 'decimal', value: item ? formatNumber(item.amount) : null })),
      field(t('startDate'), dateInput({ type: 'date', name: 'from', required: true, value: item?.from })),
      field(optional('endDate'), dateInput({ type: 'date', name: 'to', value: item?.to })),
      h('p', { class: 'muted form-hint' }, t(`amountHints.${kind}`)),
    ],
    save: (item, { elements }) => change(() => {
      const input = { houseId: house.id, kind, amount: parseAmount(elements.amount.value), from: elements.from.value || null, to: elements.to.value || null };
      markSent(form);
      return item ? api.updateInHousehold('amounts', item.id, input) : api.addToHousehold('amounts', input);
    }),
    remove: (item) => change(() => api.removeFromHousehold('amounts', item.id)),
  });
  return h('div', { 'data-amounts': kind },
    h('h4', {}, t(`amounts.${kind}`)),
    periods.length > 0
      ? h('ul', { class: 'rows' }, periods.map((item) => h('li', { 'data-amount': item.item.id },
        h('span', { class: 'grow' }, t('perMonth', { amount: formatMoney(item.amount) }), h('span', { class: 'muted' }, ` ${period({ from: item.from, to: [item.to, house.to].filter(Boolean).sort()[0] })}`)),
        textButton('edit', () => show(item.item)))))
      : h('p', { class: 'muted' }, t('noAmounts')),
    form);
}

/** The amounts a property has now, and those it had before. */
const amountKindsShown = (house, { state }) => AMOUNT_KINDS.filter((kind) =>
  amountKindsOf(house).includes(kind) || state.household.amounts.some((item) => item.houseId === house.id && item.kind === kind));

const houseDetails = (house) => [
  house.type ? t(`propertyTypes.${house.type}`) : t('typeMissing'),
  t(`ownerships.${house.ownership}`), t(house.paysCondominium ? 'withCondominium' : 'withoutCondominium'),
  ...(house.ownership === 'rented' ? [period(house)] : [
    house.from && t('boughtSince', { date: formatShortDate(house.from) }), house.to && t('soldSince', { date: formatShortDate(house.to) }),
  ]),
].filter(Boolean).join(' · ');

/** The form of a property only asks for what makes sense for its type and situation. */
function houseFields(house, members) {
  const select = (name, list, names) => h('select', { name, required: true, onchange: update },
    name === 'type' && house && !house.type && h('option', { value: '' }, t('notDefined')), options(list, house?.[name], (item) => t(`${names}.${item}`)));
  const type = select('type', PROPERTY_TYPES, 'propertyTypes');
  const ownership = select('ownership', OWNERSHIPS, 'ownerships');
  const pays = h('input', { type: 'checkbox', name: 'paysCondominium', checked: house?.paysCondominium, onchange: () => { chosen = true; } });
  let chosen = Boolean(house); // until it is chosen, it follows from who owns the property
  const start = h('span', {});
  const end = h('span', {});
  const endInput = dateInput({ type: 'date', name: 'to', value: house?.to });
  let wasRented = house?.ownership === 'rented';
  const legend = h('legend', {});
  const residents = h('fieldset', { class: 'checks' }, legend, members.map((member) =>
    checkbox(member.name, { name: 'residents', value: member.id, checked: house ? house.residents.includes(member.id) : true })));

  function update() {
    const values = { type: type.value, ownership: ownership.value };
    const rented = values.ownership === 'rented';
    if (!chosen) pays.checked = !rented;
    start.textContent = optional(rented ? 'startDate' : 'boughtOn');
    end.textContent = optional(rented ? 'endDate' : 'soldOn');
    if (rented !== wasRented) endInput.querySelector('input').value = ''; // the end of a rent is not a sale
    wasRented = rented;
    legend.textContent = isHome(values) ? t('residents') : optional('users');
    residents.hidden = values.ownership === 'letOut';
  }
  update();
  return [
    field(t('houseName'), h('input', { name: 'name', required: true, maxlength: 60, autocomplete: 'off', value: house?.name, placeholder: t('houseExample') })),
    field(t('propertyType'), type), field(t('ownership'), ownership),
    field(optional('description'), h('input', { name: 'description', maxlength: 200, autocomplete: 'off', value: house?.description })),
    field(start, dateInput({ type: 'date', name: 'from', value: house?.from })), field(end, endInput),
    residents,
    h('fieldset', { class: 'checks' }, h('label', {}, pays, t('paysCondominium'))),
  ];
}

function housesCard(context, catalog) {
  const { state, change } = context;
  const { members } = state.config;
  const { houses } = state.household;
  const { form, show } = itemForm({
    id: 'house',
    addLabel: 'addHouse',
    collapsed: true,
    build: (house) => houseFields(house, members),
    save: (house, { elements }) => change(() => {
      const input = {
        name: elements.name.value, description: elements.description.value, type: elements.type.value, ownership: elements.ownership.value, paysCondominium: elements.paysCondominium.checked,
        residents: checked(form, 'residents'), from: elements.from.value || null, to: elements.to.value || null,
      };
      markSent(form);
      return house ? api.updateInHousehold('houses', house.id, input) : api.addToHousehold('houses', input);
    }),
    remove: (house) => change(() => api.removeFromHousehold('houses', house.id)),
  });
  return h('section', { class: 'card', id: 'houses' },
    h('h2', {}, t('houses')),
    h('p', { class: 'muted' }, t('housesHint')),
    houses.map((house) => h('article', { class: 'item', 'data-house': house.id },
      h('div', { class: 'item-head' }, h('h3', { class: 'grow' }, house.name), textButton('edit', () => { show(house); form.scrollIntoView?.({ block: 'center' }); })),
      house.description && h('p', {}, house.description),
      h('p', { class: 'muted' }, houseDetails(house)),
      house.residents.length > 0 && h('p', {}, h('span', { class: 'muted' }, `${t(isHome(house) ? 'residents' : 'users')}: `), members.filter(({ id }) => house.residents.includes(id)).map((member) => member.name).join(', ')),
      amountKindsShown(house, context).map((kind) => amountsOf(house, kind, context)),
      h('h4', {}, t('contracts')),
      contractsOf(house, context, catalog))),
    members.length ? form : needs('errors.needMember'));
}

/** Cars, vans and motorhomes share the makes. The other kinds have their own. */
const makesOf = (catalog, kind) => (['car', 'van', 'camper'].includes(kind) ? catalog.makes : catalog.others[kind] ?? {});

/** The form of a vehicle only asks for what its kind has, and says what makes no sense while it is being filled in. */
function carFields(car, form, { state, now }, catalog) {
  const { members } = state.config;
  const newest = now.getFullYear() + 1;
  const years = (from) => Array.from({ length: newest - from + 1 }, (_, index) => newest - index);
  const kind = h('select', { name: 'vehicleKind', onchange: update }, options(VEHICLE_KINDS, car?.kind ?? 'car', (value) => t(`vehicleKinds.${value}`)));
  const model = comboInput({ name: 'model', required: true, maxlength: 60, value: car?.model, placeholder: t('typeToSearch') },
    () => (makesOf(catalog, kind.value)[make.querySelector('input').value] ?? []).map((value) => ({ value })));
  const make = comboInput({
    name: 'make', required: true, maxlength: 40, value: car?.make, placeholder: t('typeToSearch'),
    onchoose: (value) => {
      const input = model.querySelector('input');
      if (value !== lastMake) input.value = '';
      lastMake = value;
    },
  }, () => Object.keys(makesOf(catalog, kind.value)).map((value) => ({ value })));
  let lastMake = car?.make ?? '';
  const select = (name, list, selected, empty) => h('select', { name, onchange: update },
    empty && h('option', { value: '' }, empty), list.map((value) => h('option', { value, selected: value === selected }, value)));
  const electrification = h('select', { name: 'electrification', onchange: update });
  let listed = null; // the kind whose powertrains are in the list
  const fuels = h('fieldset', { class: 'checks' }, h('legend', {}, t('carFuels')), FUELS.filter((fuel) => fuel !== 'electric').map((fuel) =>
    checkbox(t(`fuels.${fuel}`), { name: 'fuels', value: fuel, checked: car?.fuels.includes(fuel), onchange: update })));
  const lpgSince = field(optional('lpgSince'), select('lpgSince', years(OLDEST_CAR), car?.lpgSince, '–'));
  const type = h('p', { class: 'car-type', role: 'status' });
  const plate = h('input', { name: 'plate', maxlength: 12, autocomplete: 'off', placeholder: 'AA-00-AA', value: car?.plate, onchange: update });

  function listElectrifications() {
    if (listed === kind.value) return;
    const list = electrificationsOf(kind.value);
    const selected = listed === null ? car?.electrification : electrification.value;
    electrification.replaceChildren(...options(list, list.includes(selected) ? selected : 'none', (value) =>
      t(value === 'none' && !burnsFuel({ kind: kind.value, electrification: value }) ? 'withoutMotor' : `electrifications.${value}`)));
    listed = kind.value;
  }

  function update() {
    listElectrifications();
    const values = readCar(form);
    if (!values) return;
    fuels.hidden = !burnsFuel(values);
    lpgSince.hidden = !values.fuels.includes('lpg');
    const missing = !values.fuels.length && !canHaveNoFuel(values);
    const problem = !missing && carProblem({ ...values, plate: savedPlate(values.kind, values.plate) }, now.getFullYear());
    type.replaceChildren(
      ...(missing ? [h('span', { class: 'muted' }, t('carTypeHint'))] : [h('span', { class: 'muted' }, `${t('carType')}: `), h('strong', {}, powertrainName(values))]),
      ...(fuels.hidden && values.electrification === 'none' ? [] : [h('span', { class: 'muted' }, t(`electrificationHints.${values.electrification}`))]),
      ...(problem ? [h('span', { class: 'status bad' }, t(`errors.${problem}`))] : []));
  }
  listElectrifications();
  queueMicrotask(update); // the fields are in the form only after this function returns
  return [
    field(t('vehicleKind'), kind),
    field(t('owner'), h('select', { name: 'ownerId' }, members.map((member) => h('option', { value: member.id, selected: member.id === car?.ownerId }, member.name)))),
    field(t('carMake'), make), field(t('carModel'), model),
    field(optional('carVersion'), h('input', { name: 'version', maxlength: 40, autocomplete: 'off', value: car?.version, placeholder: '1.2 TSI' })),
    field(t('carYear'), select('year', years(OLDEST_CAR), car?.year ?? now.getFullYear())),
    field(optional('plate'), plate),
    field(t('electrification'), electrification),
    fuels, lpgSince,
    field(optional('notes'), h('input', { name: 'notes', maxlength: 500, value: car?.notes })),
    type,
  ];
}

function readCar(form) {
  const { elements } = form;
  if (!elements.electrification) return null;
  const chosen = { kind: elements.vehicleKind.value, electrification: elements.electrification.value };
  const fuels = fuelsOf(chosen, checked(form, 'fuels'));
  return {
    ...chosen, fuels,
    ownerId: elements.ownerId.value, make: elements.make.value, model: elements.model.value, version: elements.version.value,
    year: Number(elements.year.value),
    lpgSince: fuels.includes('lpg') && elements.lpgSince.value ? Number(elements.lpgSince.value) : null,
    plate: elements.plate.value.trim(), notes: elements.notes.value,
  };
}

function carsCard(context, catalog) {
  const { state, change } = context;
  const { members } = state.config;
  const { cars } = state.household;
  const { form, show } = itemForm({
    id: 'vehicle',
    addLabel: 'addCar',
    collapsed: true,
    build: (car, target) => carFields(car, target, context, catalog),
    save: (car) => change(() => {
      const input = { ...readCar(form), limits: car?.limits ?? {} };
      markSent(form);
      return car ? api.updateInHousehold('cars', car.id, input) : api.addToHousehold('cars', input);
    }),
    remove: (car) => change(() => api.removeFromHousehold('cars', car.id)),
  });
  return h('section', { class: 'card', id: 'cars' },
    h('h2', {}, t('cars')),
    h('p', { class: 'muted' }, t('carsHint')),
    cars.length > 0 && h('ul', { class: 'rows' }, cars.map((car) => h('li', { 'data-car': car.id },
      h('div', { class: 'grow' }, h('strong', {}, car.name), h('div', { class: 'muted' }, carDetails(car)),
        h('div', {}, h('span', { class: 'muted' }, `${t('owner')}: `), members.find(({ id }) => id === car.ownerId)?.name ?? t('noOwner'))),
      textButton('edit', () => show(car))))),
    !cars.length && h('label', { class: 'no-car' }, h('input', {
      type: 'checkbox', id: 'no-car', checked: state.config.preferences.noCar, onchange: ({ target }) => change(() => api.savePreferences({ noCar: target.checked })),
    }), t('noCarHint')),
    members.length ? form : needs('errors.needMember'));
}

export async function profileView(context) {
  const catalog = await api.catalog();
  return h('div', { class: 'narrow' },
    h('h1', {}, t('tabs.profile')),
    membersCard(context),
    housesCard(context, catalog),
    carsCard(context, catalog));
}
