// The vehicles of the family in the profile: what they are, their registration certificate, and those that left.
import { api } from '../api.js';
import {
  CATEGORIES, CO2_METHODS, END_REASONS, FUELS, OLDEST_CAR, REGISTRATION_NUMBERS, VEHICLE_KINDS, burnsFuel, canHaveNoFuel, carProblem, electrificationsOf, fuelsOf, hasRegistration, parseRegistrationNumber, registrationProblem, savedChassis, savedPlate, vehicleYear,
} from '../car.js';
import { VEHICLE_COSTS, costsOf } from '../charges.js';
import { h } from '../dom.js';
import { formatPlain, formatShortDate, t } from '../i18n.js';
import { actionIcon, billIcon, vehicleIcon } from '../icons.js';
import { currentMembers } from '../members.js';
import { comboInput, dateInput } from '../popups.js';
import { endText, powertrainName, powertrainText } from './car.js';
import { costPayers, dateText } from './charges.js';
import { checkbox, checked, factList, field, fold, iconButton, itemForm, markSent, needs, options, section, star } from './forms.js';
import { related, removedMessage, savedMessage } from './messages.js';
import { pictureButton, pictureField } from './pictures.js';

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
function carFields(car, form, { state, now }, catalog, picture) {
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

  // A new owner pays what the last one paid, from a day on.
  const chargesFrom = h('div', { class: 'fields wide full', hidden: true },
    field(t('chargesFrom'), dateInput({ type: 'date', name: 'chargesFrom', value: dateText(now) })), h('p', { class: 'muted full' }, t('chargesFromHint')));
  const { engine, certificate } = registrationFields(car?.registration, update);
  const registration = section(t('registration.title'), certificate, { class: 'registration', closed: true });
  const registeredOn = field(t('registration.date'), dateInput({ type: 'date', name: 'registeredOn', value: car?.registration?.date, onchange: update }));
  const year = select('year', years(OLDEST_CAR), car?.year ?? now.getFullYear());
  let burned = null; // the fuels chosen before the vehicle became electric
  // A vehicle leaves the family with the button that removes it. Here that is corrected, or it comes back.
  const reason = h('select', { name: 'endReason', onchange: update },
    h('option', { value: '' }, t('stillUsed')), options(END_REASONS, car?.endReason, (value) => t(`endReasons.${value}`)));
  const endDate = field(t('endedOn'), dateInput({ type: 'date', name: 'endedOn', value: car?.endedOn, onchange: update }));
  const ending = section(t('vehicleEnd'), [field(t('vehicleState'), reason), endDate, h('p', { class: 'muted' }, t('vehicleEndHint'))], { hidden: !car?.endedOn, icon: actionIcon('history', 20) });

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
      picture,
      field(t('vehicleKind'), kind),
      field(t('owner'), h('select', { name: 'ownerId', onchange: ({ target }) => { if (car) chargesFrom.hidden = target.value === car.ownerId; } }, currentMembers(members, [car?.ownerId]).map((member) => h('option', { value: member.id, selected: member.id === car?.ownerId }, member.name)))),
      chargesFrom,
      field(t('carMake'), make, 'wide'), field(t('carModel'), model, 'wide'),
      field(t('carVersion'), h('input', { name: 'version', maxlength: 40, autocomplete: 'off', value: car?.version, placeholder: '1.2 TSI' }), 'wide'),
      field(t('plate'), plate), registeredOn, field(t('carYear'), year),
    ], { icon: vehicleIcon('car', 20) }),
    section(t('vehicleSections.engine'), [field(t('electrification'), electrification, 'wide'), fuels, lpgSince, engine], { icon: billIcon('refuels', 20) }),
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
    ownerId: elements.ownerId.value, chargesFrom: elements.chargesFrom.value || null, make: elements.make.value, model: elements.model.value, version: elements.version.value,
    year: vehicleYear(registration, Number(elements.year.value)),
    lpgSince: fuels.includes('lpg') && elements.lpgSince.value ? Number(elements.lpgSince.value) : null,
    plate: elements.plate.value.trim(), notes: elements.notes.value,
    endReason: elements.endReason.value || null, endedOn: elements.endReason.value ? elements.endedOn.value || null : null,
    registration,
  };
}

/** A vehicle: what it is, whether it is still used, and what is known about it. */
function vehicleCard(car, members, { edit, leave }, context) {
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
  return h('li', { class: car.endedOn ? 'item vehicle ended' : 'item vehicle', id: `vehicle-${car.id}`, 'data-car': car.id, tabindex: '-1' },
    h('div', { class: 'item-head' },
      pictureButton('cars', car, vehicleIcon(car.kind, 30), context),
      h('div', { class: 'grow' }, h('h3', {}, car.name), h('div', { class: 'muted' }, `${t(`vehicleKinds.${car.kind}`)} · ${car.year}`)),
      h('span', { class: car.endedOn ? 'status neutral' : 'status good' }, endText(car) ?? t('vehicleActive')),
      h('span', { class: 'actions' }, iconButton('edit', 'edit', ({ target }) => edit(car, target.closest('li'))),
        !car.endedOn && iconButton('remove', 'removeVehicle', () => leave(car), 'danger'))),
    factList(facts),
    others.length > 0 && fold(`data-of-${car.id}`, { icon: actionIcon('document', 22), title: t('seeAllData') }, factList(others)),
    // Who is in charge is with the members. Of a vehicle that left the family there is only the history.
    car.endedOn && VEHICLE_COSTS.filter((kind) => context.state.household.charges.some((charge) => charge.kind === kind && charge.placeId === car.id))
      .map((kind) => h('div', { class: 'service' }, h('h5', {}, t(`billKinds.${kind}`)), costPayers({ kind, placeId: car.id }, context))));
}

export function carsCard(context, catalog) {
  const { state, change } = context;
  const { members } = state.config;
  const { cars } = state.household;
  let picture = null;
  const { form, show, place } = itemForm({
    id: 'vehicle',
    icon: vehicleIcon('car', 22),
    addLabel: 'addCar',
    wide: true,
    build: (car, target) => {
      let kind = car?.kind ?? 'car';
      picture = pictureField('cars', car, () => vehicleIcon(kind, 30), context);
      target.onchange = ({ currentTarget: { elements } }) => { // the drawing follows what is chosen
        kind = elements.vehicleKind.value;
        picture.refresh();
      };
      return carFields(car, target, context, catalog, picture.place);
    },
    save: (car) => change(() => {
      const input = { ...readCar(form), limits: car?.limits ?? {} };
      // A number that cannot be read would be sent as empty.
      const problem = input.registration && registrationProblem(input.registration, context.now.getFullYear());
      if (problem) throw new Error(problem);
      markSent(form);
      return car ? api.updateInHousehold('cars', car.id, input) : api.addToHousehold('cars', { ...input, picture: picture.chosen() });
    }, savedMessage(car, 'vehicle', [form.elements.make.value, form.elements.model.value, form.elements.version.value].filter(Boolean).join(' '),
      related('owner', form.elements.ownerId.selectedOptions[0]?.textContent),
      (!car || car.ownerId !== form.elements.ownerId.value) && related('inCharge', [form.elements.ownerId.selectedOptions[0]?.textContent, `(${costsOf(readCar(form)).map((kind) => t(`billKinds.${kind}`)).join(', ')})`].join(' ')))),
  });
  // What was typed by mistake and has no costs can be deleted. Anything else goes to the history.
  const leaving = itemForm({
    id: 'end-vehicle',
    icon: actionIcon('history', 22),
    editTitle: 'removeVehicle',
    saveLabel: 'moveToHistory',
    removeLabel: 'deleteMistake',
    build: () => [
      field(t('endReason'), h('select', { name: 'reason', required: true }, h('option', { value: '' }, t('choose')), options(END_REASONS, null, (value) => t(`endReasons.${value}`)))),
      field(t('endedOn'), dateInput({ type: 'date', name: 'date', required: true })),
      h('p', { class: 'muted' }, t('vehicleEndHint')),
    ],
    save: (car, { elements }) => change(() => {
      const [endReason, endedOn] = [elements.reason.value, elements.date.value];
      if (!endReason || !endedOn) throw new Error('endIncomplete');
      return api.updateInHousehold('cars', car.id, { ...car, endReason, endedOn });
    },
      [t('vehicleLeft', { name: car.name }), t('vehicleLeftHint')]),
    remove: (car) => change(() => api.removeFromHousehold('cars', car.id), removedMessage(car.name)),
  });
  const [inUse, history] = [cars.filter((car) => !car.endedOn), cars.filter((car) => car.endedOn)];
  const list = (items) => h('ul', { class: 'vehicles' }, items.map((car) => vehicleCard(car, members, { edit: show, leave: leaving.show }, context)));
  return h('section', { class: 'card', id: 'cars' },
    h('h2', {}, t('cars')),
    h('p', { class: 'muted' }, t('carsHint')),
    members.length > 0 && !cars.length && !state.config.preferences.noCar && h('p', { class: 'needs pending' }, t('carMissing')),
    inUse.length > 0 && list(inUse),
    members.length > 0 && !cars.length && h('label', { class: 'no-car' }, h('input', {
      type: 'checkbox', id: 'no-car', checked: state.config.preferences.noCar, onchange: ({ target }) => change(() => api.savePreferences({ noCar: target.checked })),
    }), t('noCarHint')),
    members.length ? place : needs('errors.needMember'),
    history.length > 0 && fold('vehicle-history', { id: 'vehicle-history', icon: actionIcon('history', 22), title: t('vehicleHistory', { count: history.length }), level: 'h3' },
      h('p', { class: 'muted' }, t('vehicleHistoryHint')), list(history)));
}
