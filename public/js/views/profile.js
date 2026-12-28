// Everything the family has: members, houses with their contracts, and cars. Also the look of the application.
import { api } from '../api.js';
import { FUELS, OLDEST_CAR, carProblem, powertrain } from '../car.js';
import { h } from '../dom.js';
import { CONTRACT_KINDS, servicesWithout } from '../household.js';
import { formatShortDate, t } from '../i18n.js';
import { comboInput, dateInput } from '../popups.js';
import { carDetails } from './car.js';
import { button as textButton, field, itemForm, markSent, options } from './forms.js';

const optional = (key) => `${t(key)} (${t('optional')})`;
const checkbox = (label, attributes) => h('label', {}, h('input', { type: 'checkbox', ...attributes }), label);
const checked = (form, name) => [...form.querySelectorAll(`[name="${name}"]:checked`)].map((input) => input.value);

/** What must exist first is explained, instead of a form that would be refused. */
const needs = (key) => h('p', { class: 'needs' }, t(key));

function memberRow(member, change) {
  const row = h('li', { 'data-member': member.id });
  const button = (key, onclick, className) => h('button', { type: 'button', class: className, onclick }, t(key));

  const view = () => row.replaceChildren(
    h('span', { class: 'grow' }, member.name),
    button('edit', edit),
    button('remove', askRemove, 'danger'));

  const edit = () => {
    const input = h('input', { name: 'name', value: member.name, maxlength: 40, required: true, 'aria-label': t('name') });
    row.replaceChildren(h('form', {
      class: 'inline',
      onsubmit: (event) => {
        event.preventDefault();
        change(() => api.updateMember(member.id, input.value));
      },
    }, input, h('button', { class: 'primary' }, t('save')), button('cancel', view)));
    input.focus();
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
  const input = h('input', { name: 'name', maxlength: 40, required: true, placeholder: t('name'), 'aria-label': t('name') });
  return h('section', { class: 'card', id: 'members' },
    h('h2', {}, t('members')),
    h('p', { class: 'muted' }, t('membersHint')),
    members.length
      ? h('ul', { class: 'rows' }, members.map((member) => memberRow(member, change)))
      : h('p', {}, t('noMembers')),
    h('form', {
      class: 'inline',
      id: 'add-member',
      onsubmit: (event) => {
        event.preventDefault();
        change(() => api.addMember(input.value));
      },
    }, input, h('button', { class: 'primary' }, t('add'))));
}

function ownersCard({ state, change }, years) {
  const { members, owners } = state.config;
  const group = (kind) => {
    // Later years replace earlier ones, so each line shows its most recent name.
    const lines = new Map(years.flatMap((data) => data[kind].map((line) => [line.id, line.name])));
    return [h('h3', {}, t(kind)), h('ul', { class: 'rows' }, [...lines].map(([id, name]) => {
      const key = `${kind}:${id}`;
      return h('li', {}, h('label', {}, h('span', { class: 'grow' }, name),
        h('select', { 'data-line': key, onchange: (event) => change(() => api.setOwner(key, event.target.value || null)) },
          h('option', { value: '' }, t('shared')),
          members.map((member) => h('option', { value: member.id, selected: owners[key] === member.id }, member.name)))));
    }))];
  };
  return h('section', { class: 'card', id: 'owners' },
    h('h2', {}, t('owners')),
    h('p', { class: 'muted' }, t('ownersHint')),
    group('revenues'), group('expenses'));
}

function designCard({ state, change }) {
  const { preferences } = state.config;
  const choice = (name, values, label) => h('fieldset', {},
    h('legend', {}, t(name)),
    h('div', { class: 'choices' }, values.map((value) => h('label', { class: 'choice' },
      h('input', {
        type: 'radio', name, value, checked: preferences[name] === value,
        onchange: () => change(() => api.savePreferences({ [name]: value })),
      }),
      name === 'accent' && h('span', { class: `swatch ${value}` }),
      t(`${label}.${value}`)))));
  return h('section', { class: 'card', id: 'design' },
    h('h2', {}, t('design')),
    choice('theme', ['light', 'dark', 'system'], 'themes'),
    choice('accent', ['teal', 'blue', 'violet', 'rose'], 'accents'));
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

function housesCard(context, catalog) {
  const { state, change } = context;
  const { members } = state.config;
  const { houses } = state.household;
  const { form, show } = itemForm({
    id: 'house',
    addLabel: 'addHouse',
    collapsed: true,
    build: (house) => {
      const pays = h('input', { type: 'checkbox', name: 'paysCondominium', checked: house ? house.paysCondominium : true, onchange: () => { chosen = true; } });
      let chosen = Boolean(house); // until it is chosen, it follows from who owns the house
      return [
        field(t('houseName'), h('input', { name: 'name', required: true, maxlength: 60, autocomplete: 'off', value: house?.name, placeholder: t('houseExample') })),
        field(optional('description'), h('input', { name: 'description', maxlength: 200, autocomplete: 'off', value: house?.description })),
        field(t('ownership'), h('select', { name: 'ownership', onchange: ({ target }) => { if (!chosen) pays.checked = target.value === 'owned'; } },
          options(['owned', 'rented'], house?.ownership, (item) => t(`ownerships.${item}`)))),
        field(optional('startDate'), dateInput({ type: 'date', name: 'from', value: house?.from })),
        field(optional('endDate'), dateInput({ type: 'date', name: 'to', value: house?.to })),
        h('fieldset', { class: 'checks' }, h('legend', {}, t('residents')), members.map((member) =>
          checkbox(member.name, { name: 'residents', value: member.id, checked: house ? house.residents.includes(member.id) : true }))),
        h('fieldset', { class: 'checks' }, h('label', {}, pays, t('paysCondominium'))),
      ];
    },
    save: (house, { elements }) => change(() => {
      const input = {
        name: elements.name.value, description: elements.description.value, ownership: elements.ownership.value, paysCondominium: elements.paysCondominium.checked,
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
      h('p', { class: 'muted' }, [t(`ownerships.${house.ownership}`), t(house.paysCondominium ? 'withCondominium' : 'withoutCondominium'), period(house)].filter(Boolean).join(' · ')),
      h('p', {}, h('span', { class: 'muted' }, `${t('residents')}: `), members.filter(({ id }) => house.residents.includes(id)).map((member) => member.name).join(', ')),
      h('h4', {}, t('contracts')),
      contractsOf(house, context, catalog))),
    members.length ? form : needs('errors.needMember'));
}

/** The form of a car says what kind it is, and what makes no sense, while it is being filled in. */
function carFields(car, form, { state, now }, catalog) {
  const { members } = state.config;
  const newest = now.getFullYear() + 1;
  const years = (from) => Array.from({ length: newest - from + 1 }, (_, index) => newest - index);
  const model = comboInput({ name: 'model', required: true, maxlength: 60, value: car?.model, placeholder: t('typeToSearch') },
    () => (catalog.makes[make.querySelector('input').value] ?? []).map((value) => ({ value })));
  const make = comboInput({
    name: 'make', required: true, maxlength: 40, value: car?.make, placeholder: t('typeToSearch'),
    onchoose: (value) => {
      const input = model.querySelector('input');
      if (value !== lastMake) input.value = '';
      lastMake = value;
    },
  }, () => Object.keys(catalog.makes).map((value) => ({ value })));
  let lastMake = car?.make ?? '';
  const select = (name, list, selected, empty) => h('select', { name, onchange: update },
    empty && h('option', { value: '' }, empty), list.map((value) => h('option', { value, selected: value === selected }, value)));
  const plugIn = checkbox(t('plugIn'), { name: 'plugIn', checked: car?.plugIn, onchange: update });
  const lpgSince = field(optional('lpgSince'), select('lpgSince', years(OLDEST_CAR), car?.lpgSince, '–'));
  const type = h('p', { class: 'car-type', role: 'status' });
  const plate = h('input', { name: 'plate', maxlength: 12, autocomplete: 'off', placeholder: 'AA-00-AA', value: car?.plate, onchange: update });

  function update() {
    const values = readCar(form);
    if (!values) return;
    plugIn.hidden = !(values.fuels.includes('electric') && values.fuels.length > 1);
    lpgSince.hidden = !values.fuels.includes('lpg');
    const kind = powertrain(values);
    const problem = values.fuels.length > 0 && carProblem(values, now.getFullYear());
    type.replaceChildren(
      ...(kind ? [h('span', { class: 'muted' }, `${t('carType')}: `), h('strong', {}, t(`powertrains.${kind}`))] : [h('span', { class: 'muted' }, t('carTypeHint'))]),
      ...(problem ? [h('span', { class: 'status bad' }, t(`errors.${problem}`))] : []));
  }
  queueMicrotask(update); // the fields are in the form only after this function returns
  return [
    field(t('owner'), h('select', { name: 'ownerId' }, members.map((member) => h('option', { value: member.id, selected: member.id === car?.ownerId }, member.name)))),
    field(t('carMake'), make), field(t('carModel'), model),
    field(optional('carVersion'), h('input', { name: 'version', maxlength: 40, autocomplete: 'off', value: car?.version, placeholder: '1.2 TSI' })),
    field(t('carYear'), select('year', years(OLDEST_CAR), car?.year ?? now.getFullYear())),
    field(optional('plate'), plate),
    h('fieldset', { class: 'checks' }, h('legend', {}, t('carFuels')),
      FUELS.map((fuel) => checkbox(t(`fuels.${fuel}`), { name: 'fuels', value: fuel, checked: car?.fuels.includes(fuel), onchange: update })), plugIn),
    lpgSince,
    field(optional('notes'), h('input', { name: 'notes', maxlength: 500, value: car?.notes })),
    type,
  ];
}

function readCar(form) {
  const { elements } = form;
  if (!elements.plugIn) return null;
  const fuels = checked(form, 'fuels');
  return {
    ownerId: elements.ownerId.value, make: elements.make.value, model: elements.model.value, version: elements.version.value,
    year: Number(elements.year.value), fuels, plugIn: elements.plugIn.checked && fuels.includes('electric') && fuels.length > 1,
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
  const [catalog, ...years] = await Promise.all([api.catalog(), ...context.state.years.map(api.year)]);
  return h('div', { class: 'narrow' },
    h('h1', {}, t('tabs.profile')),
    membersCard(context),
    housesCard(context, catalog),
    carsCard(context, catalog),
    designCard(context),
    years.length > 0 && context.state.config.members.length > 0 && ownersCard(context, years));
}
