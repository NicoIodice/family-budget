import { api } from '../api.js';
import { MONTHS, budgetMonth, monthsSoFar, parseAmount, shownMonth, sum, yearsToChoose } from '../budget.js';
import {
  COST_TYPES, FUELS, FUEL_UNITS, costTotals, currentKm, entriesByMonth, fuelSummary, fuelsInYear, inYear, isUsedIn, monthsInUse, partAlerts, partsOf, parsePrice, powertrain, searchMaintenance, totalsByMonth, withDistances,
} from '../car.js';
import { chargeOfCost, periodsOf } from '../charges.js';
import { h } from '../dom.js';
import { formatCount, formatMoney, formatMonth, formatNumber, formatPrice, formatShortDate, monthName, t } from '../i18n.js';
import { billIcon, vehicleIcon } from '../icons.js';
import { currentMembers } from '../members.js';
import { dateInput } from '../popups.js';
import { dateText, sharesText } from './charges.js';
import { archiveBox, asList, button, field, heading, itemForm, markSent, options, searchArchive, section } from './forms.js';
import { vehiclePicker } from './vehicle-picker.js';
import { distanceText } from './notifications.js';
import { related, removedMessage, savedMessage } from './messages.js';

const fuelName = (fuel) => t(`fuels.${fuel}`);
const typeName = (type) => t(`costTypes.${type}`);
const km = (value) => (value === null ? '–' : `${formatCount(value)} km`);
const table = (title, ...content) => h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': title }, h('table', {}, content));
const head = (...keys) => h('thead', {}, h('tr', {}, keys.map((key) => h('th', { scope: 'col', class: key === 'title' && 'text' }, t(key)))));

/** What the hint of a month says: each entry on its own line. */
export const entryLines = (entries) => entries.map((entry) => [
  formatShortDate(entry.date), entry.fuel ? fuelName(entry.fuel) : typeName(entry.type), entry.title, formatMoney(entry.amount),
].filter(Boolean).join(' · ')).join('\n') || null;

/** An amount that shows its entries on hover and focus. */
export const amountCell = (value, entries) => (entries.length
  ? h('span', { class: 'has-tip', tabindex: '0', 'data-tip': entryLines(entries) }, formatNumber(value))
  : formatNumber(value));

/** What moves a vehicle: "Bi-fuel", "Plug-in hybrid (PHEV)" or its only fuel. */
export function powertrainName(car) {
  const type = powertrain(car);
  if (!type) return t('withoutMotor');
  if (type === 'bifuel') return t('bifuel');
  return car.electrification === 'none' ? fuelName(type) : t(`electrifications.${type}`);
}

/** When and why a vehicle left the family, such as "scrapped on 01/02/30". Null while it is used. */
export const endText = ({ endedOn, endReason }) => (endedOn ? t(`endedSince.${endReason}`, { date: formatShortDate(endedOn) }) : null);

/** What moves a vehicle, with its fuels: Bi-fuel: LPG + Petrol */
export function powertrainText(car) {
  const type = powertrainName(car);
  const fuels = FUELS.filter((fuel) => car.fuels.includes(fuel)).map(fuelName).join(' + ');
  const known = !fuels || fuels === type || car.electrification === 'bev'; // the type already says the fuel
  return known ? type : `${type}: ${fuels}`;
}

const firstCarCard = () => h('section', { class: 'card', id: 'car' }, h('h2', {}, t('firstCar')),
  h('p', { class: 'muted' }, t('firstCarHint'), ' ', h('a', { href: '#/profile' }, t('openProfile'))));

/** Every vehicle left the family before the year. */
const noneInUse = (year) => h('section', { class: 'card', id: 'car' }, h('h2', {}, t('noneInUse', { year })),
  h('p', { class: 'muted' }, t('noneInUseHint'), ' ', h('a', { href: '#/profile' }, t('openProfile'))));

/** What a car can take in a year, and what was put in it anyway. */
const fuelsShown = (car, data, year) => FUELS.filter((fuel) =>
  fuelsInYear(car, year).includes(fuel) || inYear(data.refuels, year).some((entry) => entry.fuel === fuel));

/** What was spent each month: the charges and maintenance, the fuels of the car, and everything together. */
function monthlyCard(car, data, { year, config }, now) {
  const current = shownMonth(year, now, config);
  const row = (name, entries, values, className) => {
    const months = entriesByMonth(entries, year);
    return h('tr', { class: className }, h('th', { scope: 'row' }, name),
      values.map((value, month) => h('td', { class: month === current && 'now' }, amountCell(value, months[month]))),
      h('td', { class: 'total' }, values.some((value) => value !== null) ? formatNumber(sum(values)) : '–'));
  };
  const total = (name, entries, className) => row(name, entries, totalsByMonth(entries, year), className);
  const group = (name, ...rows) => h('tbody', {}, name && h('tr', { class: 'group' }, h('th', { scope: 'rowgroup', colspan: MONTHS.length + 2 }, h('span', {}, name))), rows);
  const fuels = fuelsShown(car, data, year);
  return h('section', { class: 'card', id: 'car-costs' },
    heading('h2', t('costsByMonth'), { info: t('costsHint') }),
    table(t('costsByMonth'),
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, t('costType')),
        MONTHS.map((_, month) => h('th', { scope: 'col', class: month === current && 'now' }, monthName(month))),
        h('th', { scope: 'col', class: 'total' }, t('total')))),
      group(t('maintenance'),
        Object.keys(COST_TYPES).map((type) => total(typeName(type), data.maintenance.filter((entry) => entry.type === type))),
        row(t('maintenanceTotal'), data.maintenance, costTotals(data.maintenance, year, monthsInUse([car], year, monthsSoFar(year, now))), 'result')),
      fuels.length > 0 && group(t('fuel'),
        fuels.map((fuel) => total(fuelName(fuel), data.refuels.filter((entry) => entry.fuel === fuel))),
        fuels.length > 1 && total(t('fuelTotal'), data.refuels, 'result')),
      h('tbody', { class: 'grand' }, total(t('allCarCosts'), [...data.refuels, ...data.maintenance], 'result'))));
}

/** The vehicle of an entry and who pays, at the top of the form. The vehicle is the one of the page, so it is not chosen again. */
const carSection = (car, payer) => section(t('car'), [h('p', { class: 'chosen-vehicle' }, h('strong', {}, car.name)), payer], { icon: vehicleIcon(car.kind, 20) });

const dateField = (entry) => field(t('date'), dateInput({ type: 'date', name: 'date', required: true, value: entry?.date }));
/** The month an entry counts for: from day 25 it is the next one. One that is edited keeps its month while its date is the same. */
const monthOf = (entry, date) => (entry?.date === date ? entry.month : date && budgetMonth(date));
/** For the message, when it is not the month of the date. */
const otherMonth = (entry, date) => date && monthOf(entry, date) !== date.slice(0, 7) && related('countsFor', formatMonth(monthOf(entry, date)));

/** Who paid a cost: who is in charge of the vehicle on its day, unless another member is chosen. It follows the date. */
function payerField(kind, entry, car, form, { state, now }) {
  const { members } = state.config;
  let chosen = entry?.payerId ?? '';
  const select = h('select', { name: 'payerId', onchange: () => { chosen = select.value; } });
  const update = () => {
    const date = form.elements.date?.value || entry?.date || dateText(now);
    const shares = chargeOfCost({ date, month: date.slice(0, 7) }, periodsOf({ charges: state.household.charges, cars: [car] }, { kind, placeId: car.id }))?.shares ?? [];
    const others = currentMembers(members, [entry?.payerId]).filter(({ id }) => !(shares.length === 1 && shares[0].memberId === id));
    select.replaceChildren(h('option', { value: '' }, shares.length ? t('whoIsInCharge', { names: sharesText(shares, members) }) : t('nobody')),
      ...others.map(({ id, name }) => h('option', { value: id }, name)));
    select.value = others.some(({ id }) => id === chosen) ? chosen : '';
  };
  form.replaceChildren(); // what it had before does not count
  update();
  form.onchange = ({ target }) => { if (target.name === 'date') update(); };
  return members.length > 1 && field(t('paidBy'), select, 'wide');
}
/** Who paid a cost, in the list. A closed year has the family of then. */
function payerText(kind, entry, car, { state, closing }) {
  const { charges, members } = closing ?? { ...state.household, members: state.config.members };
  const shares = chargeOfCost(entry, periodsOf({ charges, cars: [car] }, { kind, placeId: car.id }))?.shares;
  return shares ? sharesText(shares, members) : '–';
}

/** Entries of this year that already count for the next one, which would otherwise seem lost. */
function laterNote(entries, year, { state, now, selectYear }) {
  const later = entries.filter((entry) => entry.date.startsWith(`${year}-`) && Number(entry.month.slice(0, 4)) > year);
  return later.length > 0 && h('ul', { class: 'upcoming muted' }, later.map((entry) => h('li', {},
    t('entryNextYear', { date: formatShortDate(entry.date), amount: formatMoney(entry.amount), month: formatMonth(entry.month) }), ' ',
    // Until the plan of that year is started there is nothing to open.
    yearsToChoose(state, now).some((item) => item.exists && item.year === Number(entry.month.slice(0, 4))) && h('button', { type: 'button', class: 'link', onclick: () => selectYear(Number(entry.month.slice(0, 4))) }, entry.month.slice(0, 4)))));
}

/** The date of an entry, which opens it in the form. In a closed year it is only text. */
const entryDate = (entry, show, closed) => h('th', { scope: 'row' }, closed ? formatShortDate(entry.date)
  : h('button', { type: 'button', class: 'link', 'data-tip': t('edit'), onclick: ({ target }) => show(entry, target.closest('tr')) }, formatShortDate(entry.date)));

function refuelsCard(car, data, year, context) {
  const { change, closing } = context;
  const refuels = closing ? closing.refuels.filter((entry) => entry.carId === car.id) : withDistances(data.refuels);
  const shown = inYear(refuels, year).reverse();
  const fuels = fuelsShown(car, data, year);
  const units = [...new Set(fuels.map((fuel) => FUEL_UNITS[fuel]))];
  const perUnit = t('pricePer', { unit: units.join(' / ') });
  const quantity = (entry) => (entry.litres !== null && units.length > 1 ? `${formatCount(entry.litres)} ${FUEL_UNITS[entry.fuel]}` : formatCount(entry.litres));
  const { form, show, place } = itemForm({
    id: 'refuel',
    icon: billIcon('refuels', 22),
    about: car.name,
    addLabel: 'addRefuel',
    nameOf: (entry) => [fuelName(entry.fuel), formatShortDate(entry.date)].join(' · '),
    build: (entry, target) => [
      carSection(car, payerField('refuels', entry, car, target, context)),
      section(t('formSections.refuel'), [dateField(entry),
      field(t('fuel'), h('select', { name: 'fuel' }, options(fuels, entry?.fuel ?? refuels.at(-1)?.fuel, fuelName))),
      field('KM', h('input', { type: 'number', name: 'km', required: true, min: 0, step: 1, value: entry?.km })),
      field(perUnit, h('input', { name: 'price', autocomplete: 'off', value: entry?.price ? formatPrice(entry.price) : null })),
      field(t('cost'), h('input', { name: 'amount', required: true, autocomplete: 'off', value: entry ? formatNumber(entry.amount) : null }))], { icon: billIcon('refuels', 20) }),
    ],
    save: (entry, { elements }) => change(() => {
      const input = {
        carId: car.id, fuel: elements.fuel.value, date: elements.date.value, month: monthOf(entry, elements.date.value),
        payerId: elements.payerId?.value || null, km: Number(elements.km.value), price: parsePrice(elements.price.value), amount: parseAmount(elements.amount.value),
      };
      markSent(form);
      return entry ? api.updateCar('refuels', entry.id, input) : api.addCar('refuels', input);
    }, savedMessage(entry, 'refuel', [elements.fuel.selectedOptions[0]?.textContent, elements.amount.value].join(' · '), related('car', car.name), otherMonth(entry, elements.date.value), related('paidBy', elements.payerId?.selectedOptions[0]?.textContent))),
    remove: (entry) => change(() => api.removeCar('refuels', entry.id), removedMessage([fuelName(entry.fuel), formatMoney(entry.amount)].join(' · '))),
  });
  return h('section', { class: 'card', id: 'refuels' },
    heading('h2', t('refuels'), { info: t('refuelsHint') }),
    !closing && (shown.length > 0 || isUsedIn(car, year)) && place,
    shown.length > 0 && asList(table(t('refuels'),
      h('thead', {}, h('tr', {}, [t('date'), t('month'), t('fuel'), t('odometer'), t('distance'), units.length > 1 ? t('quantity') : t(`fuelUnits.${units[0]}`), perUnit, t('cost'), t('car'), t('paidBy')]
        .map((text) => h('th', { scope: 'col' }, text)))),
      h('tbody', {}, shown.map((entry) => h('tr', {},
        entryDate(entry, show, closing),
        h('td', {}, monthName(Number(entry.month.slice(5)) - 1)), h('td', {}, fuelName(entry.fuel)), h('td', {}, formatCount(entry.km)),
        h('td', { class: entry.distance < 0 && 'negative' }, formatCount(entry.distance)),
        h('td', {}, quantity(entry)), h('td', {}, formatPrice(entry.price)), h('td', {}, formatNumber(entry.amount)), h('td', {}, car.name), h('td', {}, payerText('refuels', entry, car, context))))))),
    shown.length > 0
      ? h('ul', { class: 'upcoming' }, fuelSummary(shown).map(({ fuel, count, litres, amount, price }) => h('li', {}, h('strong', {}, `${fuelName(fuel)}: `),
        t('fuelSummary', { count, unit: FUEL_UNITS[fuel], litres: formatCount(litres), price: formatPrice(price), amount: formatMoney(amount) }))))
      : h('p', { class: 'muted found' }, t('noRefuels', { year })),
    laterNote(refuels, year, context));
}

const partNames = (entry) => entry.parts.map((part) => t(`parts.${part}`)).join(', ');
const whatWasDone = (entry) => h('td', { class: 'text' }, entry.title || '–',
  entry.notes && h('div', { class: 'muted entry-notes' }, entry.notes),
  entry.parts.length > 0 && h('div', { class: 'muted' }, `${t('partsChanged')}: ${partNames(entry)}`));

let search = { text: '', carId: '', archive: false }; // the last search, so that it is still there after a change

/** Finds words in the maintenance of every year, such as when the tyres were changed. */
function maintenanceSearchCard({ cars, maintenance }, { state: { config } }) {
  const results = h('div', { id: 'maintenance-found', 'aria-live': 'polite' });
  const carName = (id) => cars.find((car) => car.id === id)?.name ?? '–';
  const text = h('input', { id: 'maintenance-text', name: 'text', type: 'search', autocomplete: 'off', placeholder: t('maintenanceExample'), value: search.text, oninput: run });
  const choice = h('select', { id: 'maintenance-car', name: 'carId', onchange: run }, h('option', { value: '' }, t('allVehicles')),
    cars.map((car) => h('option', { value: car.id, selected: car.id === search.carId }, car.name)));

  const archive = archiveBox('maintenance-archive', () => run(), search.archive);
  const isIn = ({ carId, month }) => (!search.carId || carId === search.carId) && (search.archive || !config.archivedYears.includes(Number(month.slice(0, 4))));

  function run() {
    search = { text: text.value, carId: choice.value, archive: archive.checked };
    const found = searchMaintenance(maintenance.filter(isIn), search.text,
      (entry) => [entry.title, entry.notes, typeName(entry.type), partNames(entry)].join(' '));
    if (!search.text.trim()) results.replaceChildren();
    else if (found.length === 0) results.replaceChildren(h('p', { class: 'muted found' }, t('noMaintenanceFound'), searchArchive(archive, config)));
    else {
      const [last] = found;
      results.replaceChildren(
        h('p', { class: 'found' }, h('strong', {}, t('lastTime', { date: formatShortDate(last.date) })),
          ` · ${[carName(last.carId), last.km !== null && km(last.km), t('entriesFound', { count: formatCount(found.length) })].filter(Boolean).join(' · ')}`),
        asList(table(t('searchMaintenance'), head('date', 'car', 'costType', 'title', 'odometer', 'cost'),
          h('tbody', {}, found.map((entry) => h('tr', {},
            h('td', {}, formatShortDate(entry.date)), h('td', {}, carName(entry.carId)), h('td', {}, typeName(entry.type)), whatWasDone(entry),
            h('td', {}, formatCount(entry.km)), h('td', {}, formatNumber(entry.amount))))))));
    }
  }
  run();
  return h('section', { class: 'card', id: 'maintenance-search' },
    heading('h2', t('searchMaintenance'), { info: t('searchMaintenanceHint') }),
    h('form', { class: 'entry-form', id: 'maintenance-search-form', onsubmit: (event) => event.preventDefault() },
      field(t('words'), text, 'wide'), cars.length > 1 && field(t('car'), choice),
      config.archivedYears.length > 0 && h('label', { class: 'check full' }, archive, t('withArchive')),
      h('div', { class: 'actions' }, button('clear', () => { text.value = ''; choice.value = ''; run(); text.focus(); }))),
    results);
}

function maintenanceCard(car, data, year, context) {
  const { change, closing } = context;
  const shown = inYear(data.maintenance, year).toSorted((a, b) => b.date.localeCompare(a.date));
  const { form, show, place } = itemForm({
    id: 'maintenance',
    icon: billIcon('maintenance', 22),
    about: car.name,
    addLabel: 'addMaintenance',
    nameOf: (entry) => [typeName(entry.type), formatShortDate(entry.date)].join(' · '),
    build: (entry, target) => [
      carSection(car, payerField('maintenance', entry, car, target, context)),
      section(t('formSections.cost'), [field(t('costType'), h('select', { name: 'type' }, ['yearly', 'upkeep'].map((group) => h('optgroup', { label: t(`costGroups.${group}`) },
        options(Object.keys(COST_TYPES).filter((type) => COST_TYPES[type] === group), entry?.type, typeName))))),
      dateField(entry),
      field(t('odometer'), h('input', { type: 'number', name: 'km', min: 0, step: 1, value: entry?.km })),
      field(t('cost'), h('input', { name: 'amount', required: true, autocomplete: 'off', value: entry ? formatNumber(entry.amount) : null }))], { icon: billIcon('maintenance', 20) }),
      section(t('formSections.details'), [field(t('title'), h('input', { name: 'title', maxlength: 120, value: entry?.title }), 'wide'),
      field(t('notes'), h('textarea', { name: 'notes', maxlength: 1000, rows: 5 }, entry?.notes), 'full'),
      partsOf(car).length > 0 && h('fieldset', { class: 'checks' }, h('legend', {}, t('partsChanged')), partsOf(car).map((part) => h('label', {},
        h('input', { type: 'checkbox', name: 'parts', value: part, checked: entry?.parts.includes(part) }), t(`parts.${part}`))))]),
    ],
    save: (entry, { elements }) => change(() => {
      const input = {
        carId: car.id, type: elements.type.value, date: elements.date.value, month: monthOf(entry, elements.date.value),
        km: elements.km.value === '' ? null : Number(elements.km.value), amount: parseAmount(elements.amount.value),
        title: elements.title.value, notes: elements.notes.value, payerId: elements.payerId?.value || null,
        parts: [...form.querySelectorAll('[name="parts"]:checked')].map((part) => part.value),
      };
      markSent(form);
      return entry ? api.updateCar('maintenance', entry.id, input) : api.addCar('maintenance', input);
    }, savedMessage(entry, 'maintenance', [typeName(elements.type.value), elements.title.value].filter(Boolean).join(' · '), related('car', car.name), otherMonth(entry, elements.date.value), related('paidBy', elements.payerId?.selectedOptions[0]?.textContent))),
    remove: (entry) => change(() => api.removeCar('maintenance', entry.id), removedMessage([typeName(entry.type), entry.title].filter(Boolean).join(' · '))),
  });
  return h('section', { class: 'card', id: 'maintenance' },
    heading('h2', t('maintenance'), { info: t('maintenanceHint') }),
    !closing && (shown.length > 0 || isUsedIn(car, year)) && place,
    shown.length === 0 ? h('p', { class: 'muted found' }, t('noMaintenance', { year })) : asList(table(t('maintenance'),
      head('date', 'month', 'costType', 'title', 'odometer', 'cost', 'car', 'paidBy'),
      h('tbody', {}, shown.map((entry) => h('tr', {},
        entryDate(entry, show, closing),
        h('td', {}, monthName(Number(entry.month.slice(5)) - 1)), h('td', {}, typeName(entry.type)),
        whatWasDone(entry),
        h('td', {}, formatCount(entry.km)), h('td', {}, formatNumber(entry.amount)), h('td', {}, car.name), h('td', {}, payerText('maintenance', entry, car, context))))))),
    laterNote(data.maintenance, year, context));
}

const URGENCY = ['bad', 'warning', 'good', null];

/** How much of the life of each part is gone, as a bar, with what is closest to its limit first. */
function alertsCard(car, data, { change }) {
  const limitInput = ({ part, limit }) => h('input', {
    id: `limit-${part}`, class: 'cell', inputmode: 'numeric', autocomplete: 'off', value: limit, 'aria-label': `${t('changeAfter')}: ${t(`parts.${part}`)}`,
    onchange: ({ target }) => change(() => {
      const limits = { ...car.limits, [part]: Number(target.value.replace(/\s/g, '')) };
      target.defaultValue = target.value;
      return api.updateInHousehold('cars', car.id, { ...car, limits });
    }),
  });
  const bar = ({ part, used, limit, status }) => {
    const fill = h('span', { class: status });
    fill.style.width = `${Math.max(0, Math.min(100, (used / limit) * 100))}%`;
    return h('div', {
      class: 'part-bar', role: 'meter', 'aria-label': t(`parts.${part}`), 'aria-valuemin': 0, 'aria-valuemax': limit, 'aria-valuenow': Math.min(used, limit), 'aria-valuetext': status ? distanceText(used, limit) : t('partStates.none'),
    }, status && fill);
  };
  const alerts = partAlerts(car, data).toSorted((a, b) => URGENCY.indexOf(a.status) - URGENCY.indexOf(b.status) || b.used / b.limit - a.used / a.limit);
  return h('section', { class: 'card', id: 'alerts' },
    heading('h2', t('alerts'), { info: t('alertsHint') }),
    h('ul', { class: 'part-alerts' }, alerts.map((alert) => h('li', { 'data-part': alert.part, id: `alert-${alert.part}` },
      h('div', { class: 'part-head' }, h('strong', {}, t(`parts.${alert.part}`)),
        alert.status ? h('span', { class: `status ${alert.status}` }, t(`partStates.${alert.status}`)) : h('span', { class: 'muted' }, t('partStates.none'))),
      bar(alert),
      h('div', { class: 'part-numbers' },
        h('span', {}, alert.status && [h('strong', {}, distanceText(alert.used, alert.limit)), h('span', { class: 'muted' }, ` · ${t('kmDone', { km: formatCount(alert.used) })}`)]),
        h('label', {}, h('span', { class: 'muted' }, t('changeAfter')), limitInput(alert), 'km')),
      alert.last && h('p', { class: 'muted' }, t('lastChangeAt', { date: formatShortDate(alert.last.date), km: formatCount(alert.last.km) }))))));
}

export async function carView(context) {
  const { state, now, show, closing } = context;
  const all = await api.car();
  const { cars } = closing ?? all;
  const { year } = state;
  // One that left the family is only in the years when it was used, or that have costs of it.
  const listed = cars.filter((item) => isUsedIn(item, year) || [...all.refuels, ...all.maintenance].some((entry) => entry.carId === item.id && entry.month.startsWith(`${year}-`)));
  // The newest car in use is shown unless another one is chosen.
  const car = listed.find((item) => item.id === state.carId) ?? listed.findLast((item) => !item.endedOn) ?? listed.findLast((item) => isUsedIn(item, year)) ?? listed.at(-1);
  const own = (entries) => entries.filter((entry) => entry.carId === car?.id);
  const data = { refuels: own(all.refuels), maintenance: own(all.maintenance) };
  return h('div', {},
    h('div', { class: 'page-head' }, h('h1', {}, t('tabs.car'))),
    car && vehiclePicker(listed, car, { km: currentKm(car.id, data), members: (closing ?? state.config).members, state, choose: (carId) => show({ carId }) }),
    !car && (cars.length > 0 ? noneInUse(year) : firstCarCard()),
    !car && all.maintenance.length > 0 && maintenanceSearchCard(all, context),
    car && [
      monthlyCard(car, data, state, now),
      fuelsShown(car, data, year).length > 0 && refuelsCard(car, data, year, context),
      maintenanceCard(car, data, year, context),
      all.maintenance.length > 0 && maintenanceSearchCard(all, context), // of every vehicle and every year
      !closing && !car.endedOn && partsOf(car).length > 0 && alertsCard(car, data, context), // the alerts are about today
    ]);
}
