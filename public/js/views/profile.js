// Who the family is and what it has: members, properties with their contracts and amounts, and vehicles.
import { api } from '../api.js';
import { parseAmount } from '../budget.js';
import {
  CATEGORIES, CO2_METHODS, END_REASONS, FUELS, OLDEST_CAR, REGISTRATION_NUMBERS, VEHICLE_KINDS, burnsFuel, canHaveNoFuel, carProblem, electrificationsOf, fuelsOf, hasRegistration,
  parseRegistrationNumber, registrationProblem, savedChassis, savedPlate, vehicleYear,
} from '../car.js';
import { h } from '../dom.js';
import { AMOUNT_KINDS, CONTRACT_KINDS, OWNERSHIPS, PROPERTY_TYPES, amountKindsOf, amountPeriods, isHome, servicesWithout } from '../household.js';
import { formatMoney, formatNumber, formatPlain, formatShortDate, t } from '../i18n.js';
import { GENDERS, GENDER_SYMBOLS, TAX_ROLES } from '../members.js';
import { comboInput, dateInput } from '../popups.js';
import { vehicleIcon } from '../vehicle-icons.js';
import { endText, powertrainName, powertrainText } from './car.js';
import { button as textButton, field, itemForm, markSent, options, requiredNote, section, star } from './forms.js';

const checkbox = (label, attributes) => h('label', {}, h('input', { type: 'checkbox', ...attributes }), label);
const checked = (form, name) => [...form.querySelectorAll(`[name="${name}"]:checked`)].map((input) => input.value);

/** What must exist first is explained, instead of a form that would be refused. */
const needs = (key) => h('p', { class: 'needs' }, t(key));

/** The fields of a member. What is not known yet can be left for later. */
const memberFields = (member) => [
  field(t('name'), h('input', { name: 'name', value: member?.name, maxlength: 40, required: true, autocomplete: 'off' }), 'wide'),
  ...[['gender', GENDERS, 'genders'], ['taxRole', TAX_ROLES, 'taxRoles']].map(([name, values, names]) => field(t(name), h('select', { name },
    h('option', { value: '' }, t('notDefined')), options(values, member?.[name], (value) => t(`${names}.${value}`))))),
];
const readMember = ({ elements }) => ({ name: elements.name.value, gender: elements.gender.value || null, taxRole: elements.taxRole.value || null });

const memberBadges = ({ gender, taxRole }) => [
  gender && h('span', { class: `badge gender ${gender}`, role: 'img', tabindex: '0', 'aria-label': t(`genders.${gender}`), 'data-tip': t(`genders.${gender}`) }, `${GENDER_SYMBOLS[gender]}\uFE0E`),
  taxRole && h('span', { class: 'badge' }, t(`taxRoles.${taxRole}`)),
];

/** Those in use come first. */
const inUseFirst = (cars) => cars.toSorted((a, b) => Boolean(a.endedOn) - Boolean(b.endedOn));

/** Shows the card of a vehicle, and marks it for a moment. */
function goToVehicle(id) {
  const card = document.getElementById(`vehicle-${id}`);
  card.scrollIntoView?.({ block: 'center' });
  card.focus({ preventScroll: true });
  card.classList.remove('found-here');
  card.getBoundingClientRect(); // so that the mark starts again when the same one is chosen twice
  card.classList.add('found-here');
}

const vehicleBadge = (car) => h('button', {
  type: 'button', class: car.endedOn ? 'badge vehicle-badge ended' : 'badge vehicle-badge', 'aria-label': t('seeVehicle', { name: car.name }), 'data-tip': endText(car), onclick: () => goToVehicle(car.id),
}, vehicleIcon(car.kind, 18), car.name);

function memberRow(member, cars, change) {
  const row = h('li', { 'data-member': member.id });
  const button = (key, onclick, className) => h('button', { type: 'button', class: className, onclick }, t(key));

  const view = () => row.replaceChildren(
    h('div', { class: 'grow' }, member.name, cars.length > 0 && h('div', { class: 'vehicle-badges' }, inUseFirst(cars).map(vehicleBadge))),
    ...memberBadges(member).filter(Boolean),
    h('span', { class: 'actions' }, button('edit', edit), button('remove', askRemove, 'danger')));

  const edit = () => {
    const form = h('form', {
      class: 'entry-form editing',
      onsubmit: (event) => {
        event.preventDefault();
        change(() => api.updateMember(member.id, readMember(form)));
      },
    }, memberFields(member), h('div', { class: 'actions' }, h('button', { class: 'primary' }, t('save')), button('cancel', view)), requiredNote());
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
  const { cars } = state.household;
  const form = h('form', {
    class: 'entry-form',
    id: 'add-member',
    onsubmit: (event) => {
      event.preventDefault();
      change(() => api.addMember(readMember(form)));
    },
  }, memberFields(), h('div', { class: 'actions' }, h('button', { class: 'primary' }, t('add'))), requiredNote());
  return h('section', { class: 'card', id: 'members' },
    h('h2', {}, t('members')),
    h('p', { class: 'muted' }, t('membersHint')),
    members.length
      ? h('ul', { class: 'rows' }, members.map((member) => memberRow(member, cars.filter(({ ownerId }) => ownerId === member.id), change)))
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
        field(t('service'), kind, 'wide'), field(t('provider'), provider, 'wide'),
        field(t('startDate'), dateInput({ type: 'date', name: 'from', required: true, value: contract?.from })),
        field(t('endDate'), dateInput({ type: 'date', name: 'to', value: contract?.to })),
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
        h('button', { type: 'button', onclick: ({ target }) => show(contract, target.closest('li')) }, t('edit')))))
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
      field(t('endDate'), dateInput({ type: 'date', name: 'to', value: item?.to })),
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
        h('button', { type: 'button', onclick: ({ target }) => show(item.item, target.closest('li')) }, t('edit')))))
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
    start.textContent = t(rented ? 'startDate' : 'boughtOn');
    end.textContent = t(rented ? 'endDate' : 'soldOn');
    if (rented !== wasRented) endInput.querySelector('input').value = ''; // the end of a rent is not a sale
    wasRented = rented;
    legend.replaceChildren(...(isHome(values) ? [t('residents'), star()] : [t('users')]));
    residents.hidden = values.ownership === 'letOut';
  }
  update();
  return [
    field(t('houseName'), h('input', { name: 'name', required: true, maxlength: 60, autocomplete: 'off', value: house?.name, placeholder: t('houseExample') }), 'wide'),
    field(t('propertyType'), type), field(t('ownership'), ownership),
    field(t('description'), h('input', { name: 'description', maxlength: 200, autocomplete: 'off', value: house?.description }), 'wide'),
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
      h('div', { class: 'about' },
        h('div', { class: 'item-head' }, h('h3', { class: 'grow' }, house.name),
          h('button', { type: 'button', onclick: ({ target }) => show(house, target.closest('.about')) }, t('edit'))),
        house.description && h('p', {}, house.description),
        h('p', { class: 'muted' }, houseDetails(house)),
        house.residents.length > 0 && h('p', {}, h('span', { class: 'muted' }, `${t(isHome(house) ? 'residents' : 'users')}: `), members.filter(({ id }) => house.residents.includes(id)).map((member) => member.name).join(', '))),
      amountKindsShown(house, context).map((kind) => amountsOf(house, kind, context)),
      h('h4', {}, t('contracts')),
      contractsOf(house, context, catalog))),
    members.length ? form : needs('errors.needMember'));
}

/** Cars, vans and motorhomes share the makes. The other kinds have their own. */
const makesOf = (catalog, kind) => (['car', 'van', 'camper'].includes(kind) ? catalog.makes : catalog.others[kind] ?? {});

/** What is printed in the registration certificate: what is about the engine, and the rest. */
function registrationFields(saved, onchange) {
  const text = (name, value, { size, ...attributes }) => field(t(`registration.${name}`), h('input', { name, value, autocomplete: 'off', onchange, ...attributes }), size);
  const number = (name) => text(name, formatPlain(saved?.[name] ?? null), { maxlength: 12, inputmode: REGISTRATION_NUMBERS[name].decimals ? 'decimal' : 'numeric' });
  const choice = (name, values, selected, label) => field(t(`registration.${name}`), h('select', { name, onchange },
    h('option', { value: '' }, '–'), options(values, selected, label)));
  const wankel = { true: 'yes', false: 'no' }[saved?.wankel];
  return {
    engine: [...['engineSize', 'power', 'voltage'].map(number), choice('wankel', ['no', 'yes'], wankel, (value) => t(`registration.${value}`))],
    certificate: [
      text('color', saved?.color, { maxlength: 60 }),
      choice('category', CATEGORIES, saved?.category, (value) => t(`registration.categories.${value}`)),
      text('chassis', saved?.chassis, { maxlength: 40, spellcheck: 'false', size: 'wide' }),
      ...['grossWeight', 'towingWeight', 'co2'].map(number),
      choice('co2Method', CO2_METHODS, saved?.co2Method, (value) => value),
    ],
  };
}

function readRegistration({ elements }) {
  return {
    date: elements.registeredOn.value || null, color: elements.color.value.trim(), category: elements.category.value || null,
    chassis: savedChassis(elements.chassis.value), co2Method: elements.co2Method.value || null,
    wankel: { yes: true, no: false }[elements.wankel.value] ?? null,
    ...Object.fromEntries(Object.keys(REGISTRATION_NUMBERS).map((name) => [name, parseRegistrationNumber(name, elements[name].value)])),
  };
}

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
  const fuelStar = star();
  const fuels = h('fieldset', { class: 'checks wide' }, h('legend', {}, t('carFuels'), fuelStar), FUELS.filter((fuel) => fuel !== 'electric').map((fuel) =>
    checkbox(t(`fuels.${fuel}`), { name: 'fuels', value: fuel, checked: car?.fuels.includes(fuel), onchange: update })));
  const lpgSince = field(t('lpgSince'), select('lpgSince', years(OLDEST_CAR), car?.lpgSince, '–'));
  const type = h('p', { class: 'car-type', role: 'status' });
  const plate = h('input', { name: 'plate', maxlength: 12, autocomplete: 'off', placeholder: 'AA-00-AA', value: car?.plate, onchange: update });

  const { engine, certificate } = registrationFields(car?.registration, update);
  const registration = section(t('registration.title'), certificate, { class: 'registration', closed: true });
  const registeredOn = field(t('registration.date'), dateInput({ type: 'date', name: 'registeredOn', value: car?.registration?.date, onchange: update }));
  const year = select('year', years(OLDEST_CAR), car?.year ?? now.getFullYear());
  let burned = null; // the fuels chosen before the vehicle became electric
  // Only a vehicle that is already in the profile can leave it. The date is asked for when there is a reason.
  const reason = h('select', { name: 'endReason', onchange: update },
    h('option', { value: '' }, t('stillUsed')), options(END_REASONS, car?.endReason, (value) => t(`endReasons.${value}`)));
  const endDate = field(t('endedOn'), dateInput({ type: 'date', name: 'endedOn', value: car?.endedOn, onchange: update }));
  const ending = section(t('vehicleEnd'), [field(t('vehicleState'), reason), endDate, h('p', { class: 'muted' }, t('vehicleEndHint'))], { hidden: !car });

  function listElectrifications() {
    if (listed === kind.value) return;
    const list = electrificationsOf(kind.value);
    const selected = listed === null ? car?.electrification : electrification.value;
    electrification.replaceChildren(...options(list, list.includes(selected) ? selected : 'none', (value) =>
      t(value === 'none' && !burnsFuel({ kind: kind.value, electrification: value }) ? 'withoutMotor' : `electrifications.${value}`)));
    listed = kind.value;
  }

  /** An electric vehicle shows the fuels, but none can be chosen. They come back when it is not electric any more. */
  function updateFuels() {
    const electric = electrification.value === 'bev';
    fuels.hidden = !burnsFuel({ kind: kind.value, electrification: 'none' });
    if (electric === fuels.disabled) return;
    const boxes = [...fuels.querySelectorAll('input')];
    if (electric) burned = boxes.filter((box) => box.checked);
    boxes.forEach((box) => { box.checked = !electric && Boolean(burned?.includes(box)); });
    fuels.disabled = electric;
  }

  function update() {
    listElectrifications();
    updateFuels();
    const values = readCar(form);
    if (!values) return;
    lpgSince.hidden = !values.fuels.includes('lpg');
    registration.hidden = !hasRegistration(values.kind);
    [registeredOn, ...engine].forEach((element) => { element.hidden = registration.hidden; });
    fuelStar.hidden = values.electrification === 'bev' || canHaveNoFuel(values);
    // The year is part of the registration date, so it is only chosen when the date is not known.
    year.disabled = Boolean(values.registration?.date);
    if (year.disabled && [...year.options].some(({ value }) => value === String(values.year))) year.value = values.year;
    endDate.hidden = !values.endReason;
    const missing = !values.fuels.length && !canHaveNoFuel(values);
    const wrong = values.registration && registrationProblem(values.registration, now.getFullYear());
    if (wrong && ['invalidChassis', 'invalidGrossWeight', 'invalidTowingWeight', 'invalidCo2'].includes(wrong)) registration.open = true; // where it is
    const problem = (!missing && carProblem({ ...values, plate: savedPlate(values.kind, values.plate) }, now.getFullYear())) || wrong;
    type.replaceChildren(
      ...(missing ? [h('span', { class: 'muted' }, t('carTypeHint'))] : [h('span', { class: 'muted' }, `${t('carType')}: `), h('strong', {}, powertrainName(values))]),
      ...(fuels.hidden && values.electrification === 'none' ? [] : [h('span', { class: 'muted' }, t(`electrificationHints.${values.electrification}`))]),
      ...(problem ? [h('span', { class: 'status bad' }, t(`errors.${problem}`))] : []));
  }
  listElectrifications();
  queueMicrotask(update); // the fields are in the form only after this function returns
  return [
    section(t('vehicleSections.identity'), [
      field(t('vehicleKind'), kind),
      field(t('owner'), h('select', { name: 'ownerId' }, members.map((member) => h('option', { value: member.id, selected: member.id === car?.ownerId }, member.name)))),
      field(t('carMake'), make, 'wide'), field(t('carModel'), model, 'wide'),
      field(t('carVersion'), h('input', { name: 'version', maxlength: 40, autocomplete: 'off', value: car?.version, placeholder: '1.2 TSI' }), 'wide'),
      field(t('plate'), plate), registeredOn, field(t('carYear'), year),
    ]),
    section(t('vehicleSections.engine'), [field(t('electrification'), electrification, 'wide'), fuels, lpgSince, engine]),
    registration,
    section(t('vehicleSections.other'), [field(t('remarks'), h('input', { name: 'notes', maxlength: 500, value: car?.notes }), 'full')]),
    ending, type,
  ];
}

function readCar(form) {
  const { elements } = form;
  if (!elements.electrification) return null;
  const chosen = { kind: elements.vehicleKind.value, electrification: elements.electrification.value };
  const fuels = fuelsOf(chosen, checked(form, 'fuels'));
  const registration = hasRegistration(chosen.kind) ? readRegistration(form) : undefined;
  return {
    ...chosen, fuels,
    ownerId: elements.ownerId.value, make: elements.make.value, model: elements.model.value, version: elements.version.value,
    year: vehicleYear(registration, Number(elements.year.value)),
    lpgSince: fuels.includes('lpg') && elements.lpgSince.value ? Number(elements.lpgSince.value) : null,
    plate: elements.plate.value.trim(), notes: elements.notes.value,
    endReason: elements.endReason.value || null, endedOn: elements.endReason.value ? elements.endedOn.value || null : null,
    registration,
  };
}

/** A vehicle: what it is, whether it is still used, and what is known about it. */
function vehicleCard(car, members, edit) {
  const { registration } = car;
  const engine = [registration?.engineSize && `${formatPlain(registration.engineSize)} cm³`, registration?.power && `${formatPlain(registration.power)} kW`].filter(Boolean).join(' · ');
  const facts = [
    [t('owner'), members.find(({ id }) => id === car.ownerId)?.name ?? t('noOwner')],
    [t('electrification'), powertrainText(car)],
    [t('engine'), engine],
    [t('lpgSince'), car.lpgSince],
    [t('plate'), car.plate],
    [t('registration.date'), registration?.date && formatShortDate(registration.date)],
    [t('registration.color'), registration?.color],
    [t('remarks'), car.notes],
  ];
  const number = (name) => [t(`registration.${name}`), registration?.[name] != null && formatPlain(registration[name])];
  const others = registration ? [
    [t('registration.category'), registration.category && t(`registration.categories.${registration.category}`)],
    [t('registration.chassis'), registration.chassis],
    ...['voltage', 'grossWeight', 'towingWeight', 'co2'].map(number),
    [t('registration.co2Method'), registration.co2Method],
    [t('registration.wankel'), registration.wankel != null && t(`registration.${registration.wankel ? 'yes' : 'no'}`)],
  ].filter(([, value]) => value) : [];
  const list = (items) => h('dl', { class: 'facts' }, items.filter(([, value]) => value).map(([name, value]) => h('div', {}, h('dt', {}, name), h('dd', {}, value))));
  return h('li', { class: car.endedOn ? 'item vehicle ended' : 'item vehicle', id: `vehicle-${car.id}`, 'data-car': car.id, tabindex: '-1' },
    h('div', { class: 'item-head' },
      h('span', { class: 'vehicle-picture' }, vehicleIcon(car.kind, 30)),
      h('div', { class: 'grow' }, h('h3', {}, car.name), h('div', { class: 'muted' }, `${t(`vehicleKinds.${car.kind}`)} · ${car.year}`)),
      h('span', { class: car.endedOn ? 'status neutral' : 'status good' }, endText(car) ?? t('vehicleActive')),
      h('button', { type: 'button', onclick: ({ target }) => edit(car, target.closest('li')) }, t('edit'))),
    list(facts),
    others.length > 0 && h('details', { class: 'all-data' }, h('summary', {}, t('seeAllData')), list(others)));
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
      // A number that cannot be read would be sent as empty.
      const problem = input.registration && registrationProblem(input.registration, context.now.getFullYear());
      if (problem) throw new Error(problem);
      markSent(form);
      return car ? api.updateInHousehold('cars', car.id, input) : api.addToHousehold('cars', input);
    }),
    remove: (car) => change(() => api.removeFromHousehold('cars', car.id)),
  });
  return h('section', { class: 'card', id: 'cars' },
    h('h2', {}, t('cars')),
    h('p', { class: 'muted' }, t('carsHint')),
    cars.length > 0 && h('ul', { class: 'vehicles' }, inUseFirst(cars).map((car) => vehicleCard(car, members, show))),
    members.length > 0 && !cars.length && h('label', { class: 'no-car' }, h('input', {
      type: 'checkbox', id: 'no-car', checked: state.config.preferences.noCar, onchange: ({ target }) => change(() => api.savePreferences({ noCar: target.checked })),
    }), t('noCarHint')),
    members.length ? form : needs('errors.needMember'));
}

export async function profileView(context) {
  const catalog = await api.catalog();
  return h('div', { class: 'narrow' },
    h('h1', {}, t('tabs.profile')),
    membersCard(context),
    carsCard(context, catalog),
    housesCard(context, catalog));
}
