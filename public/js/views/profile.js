// Who the family is and what it has: members, properties with their contracts and amounts, and vehicles.
import { api } from '../api.js';
import { parseAmount } from '../budget.js';
import {
  CATEGORIES, CO2_METHODS, END_REASONS, FUELS, OLDEST_CAR, REGISTRATION_NUMBERS, VEHICLE_KINDS, burnsFuel, canHaveNoFuel, carProblem, electrificationsOf, fuelsOf, hasRegistration,
  parseRegistrationNumber, registrationProblem, savedChassis, savedPlate, vehicleYear,
} from '../car.js';
import { VEHICLE_COSTS, chargePeriods, chargesAfter, costsOf } from '../charges.js';
import { h } from '../dom.js';
import {
  ADDRESS_TEXTS, AMOUNT_KINDS, BUILDING_TYPES, OLDEST_MATRIX_YEAR, OWNERSHIPS, PROPERTY_TYPES, TAX_TEXTS, TAX_VALUES, amountKindsOf, amountPeriods, houseStatus, isHome, isInPortugal, loanOf, placeOptions, yearAfter,
} from '../household.js';
import { formatMoney, formatNumber, formatPlain, formatShortDate, t } from '../i18n.js';
import { GENDERS, GENDER_SYMBOLS, MEMBER_END_REASONS, TAX_ROLES, currentMembers, formatNif, savedNif } from '../members.js';
import { comboInput, dateInput } from '../popups.js';
import { actionIcon, billIcon, houseIcon, personIcon, vehicleIcon } from '../icons.js';
import { chosenShares, contractsOf, costPayers, dateText, goTo, namesOfShares, payerFields, payersFor, payersOf, peopleOf, period, targetName } from './charges.js';
import { endText, powertrainName, powertrainText } from './car.js';
import { chargeTiles, openNewCharge, openTarget, tile, unassignedNote, yearPart } from './member-charges.js';
import { related, removedMessage, savedMessage } from './messages.js';
import { pictureButton, pictureField } from './pictures.js';
import { field, fold, iconButton, itemForm, markSent, options, section, star } from './forms.js';

const checkbox = (label, attributes) => h('label', {}, h('input', { type: 'checkbox', ...attributes }), label);
const checked = (form, name) => [...form.querySelectorAll(`[name="${name}"]:checked`)].map((input) => input.value);

/** What must exist first is explained, instead of a form that would be refused. */
const needs = (key) => h('p', { class: 'needs' }, t(key));

/** The fields of a member. What is not known yet can be left for later. */
const memberFields = (member) => [
  field(t('name'), h('input', { name: 'name', value: member?.name, maxlength: 40, required: true, autocomplete: 'off' }), 'wide'),
  field(t('nif'), h('input', { name: 'nif', value: member?.nif && formatNif(member.nif), maxlength: 13, inputmode: 'numeric', autocomplete: 'off' })),
  ...[['gender', GENDERS, 'genders'], ['taxRole', TAX_ROLES, 'taxRoles']].map(([name, values, names]) => field(t(name), h('select', { name },
    h('option', { value: '' }, t('notDefined')), options(values, member?.[name], (value) => t(`${names}.${value}`))))),
  // Someone leaves with the button that removes them. Here that is corrected, or they come back.
  member?.endedOn && section(t('memberEnd'), [
    field(t('vehicleState'), h('select', { name: 'endReason' }, h('option', { value: '' }, t('inFamily')), options(MEMBER_END_REASONS, member.endReason, (value) => t(`memberEndReasons.${value}`)))),
    field(t('leftOn'), dateInput({ type: 'date', name: 'endedOn', value: member.endedOn })),
  ]),
];
const readMember = ({ elements }) => ({
  endReason: elements.endReason?.value || null, endedOn: elements.endReason?.value ? elements.endedOn.value || null : null,
  name: elements.name.value, nif: savedNif(elements.nif.value), gender: elements.gender.value || null, taxRole: elements.taxRole.value || null,
});

const genderSymbol = ({ gender }) => gender
  && h('span', { class: `gender ${gender}`, role: 'img', tabindex: '0', 'aria-label': t(`genders.${gender}`), 'data-tip': t(`genders.${gender}`) }, `${GENDER_SYMBOLS[gender]}\uFE0E`);

const vehicleTile = (car) => tile({
  className: 'vehicle-badge', about: car.name,
  icon: vehicleIcon(car.kind, 24), onclick: () => goTo(document.getElementById(`vehicle-${car.id}`)),
});

const isGone = (house, now) => Boolean(house.to) && house.to < `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
/** The colour and the drawing say what the property is for the family. One that was sold or left is grey. */
const houseClass = (house, now) => `house-${houseStatus(house)}${isGone(house, now) ? ' ended' : ''}`;

function houseTile(house, member, now) {
  const about = [house.name, t(`houseStatuses.${houseStatus(house)}`), house.owners.includes(member.id) && t('ownsIt'), house.residents.includes(member.id) && t(isHome(house) ? 'livesThere' : 'usesIt'),
    house.to && t(house.ownership === 'rented' ? 'until' : 'soldSince', { date: formatShortDate(house.to) })].filter(Boolean).join(' · ');
  return tile({ className: `house-badge ${houseClass(house, now)}`, about, icon: houseIcon(houseStatus(house), 24), onclick: () => goTo(document.getElementById(`house-${house.id}`)) });
}

/** A part of the row of a member, with small cards, or a text when there are none. */
const memberPart = (key, tiles, extra) => h('section', { class: `member-part ${key}` },
  h('h4', {}, t(key), extra), tiles.length ? h('div', { class: 'minis' }, tiles) : h('p', { class: 'muted' }, t(`nothingYet.${key}`)));

/** Who the member is, what they have and what they are in charge of, kept apart. */
function memberRow(member, { picture, edit, leave, addCharge, belongings, charges, part }) {
  const about = [member.taxRole && t(`taxRoles.${member.taxRole}`), member.nif && `${t('nif')}: ${formatNif(member.nif)}`].filter(Boolean).join(' · ');
  return h('li', { class: 'item member', 'data-member': member.id },
    h('div', { class: 'member-head' },
      picture,
      h('div', { class: 'grow' }, h('h3', {}, h('span', { class: 'member-name' }, member.name), genderSymbol(member)), about && h('p', { class: 'muted' }, about)),
      h('span', { class: 'actions' },
        iconButton('add', 'addCharge', addCharge), iconButton('edit', 'edit', () => edit(member)), iconButton('remove', 'removeMember', () => leave(member), 'danger'))),
    h('div', { class: 'member-parts' }, memberPart('belongings', belongings), memberPart('charges', charges, part)));
}

/** Who left the family: why, when, and how much they paid in each year. */
function formerMember(member, { picture, edit, contributions }) {
  const paid = contributions.filter(({ members }) => members[member.id] > 0).map(({ year, members }) => `${year}: ${formatMoney(members[member.id])}`);
  return h('li', { class: 'item member ended', 'data-member': member.id },
    h('div', { class: 'member-head' },
      picture,
      h('div', { class: 'grow' }, h('h3', {}, h('span', { class: 'member-name' }, member.name), genderSymbol(member)),
        h('p', { class: 'muted' }, t('leftSince', { reason: t(`memberEndReasons.${member.endReason}`), date: formatShortDate(member.endedOn) })),
        paid.length > 0 && h('p', {}, h('span', { class: 'muted' }, `${t('paidInYears')}: `), paid.join(' · '))),
      h('span', { class: 'actions' }, iconButton('edit', 'edit', () => edit(member)))));
}

/** The popup where someone leaves the family. What they still pay, or have in their name, has to be given to someone else first. */
function leaveForm(context, catalog) {
  const { state, change, now } = context;
  return itemForm({
    id: 'end-member',
    editTitle: 'removeMember',
    saveLabel: 'moveToHistory',
    removeLabel: 'deleteMistake',
    build: (member) => {
      const notes = h('div', { class: 'pending-bills full', 'aria-live': 'polite' });
      const date = dateInput({ type: 'date', name: 'date', required: true, onchange: () => update() });
      const update = () => {
        const left = chargesAfter(member.id, date.querySelector('input').value || dateText(now), state.household);
        notes.replaceChildren(...(left.length ? [h('div', { class: 'billsToPay' },
          h('p', {}, t('chargesToGive')),
          h('ul', {}, left.map((target) => h('li', {}, h('button', { type: 'button', class: 'link', onclick: ({ currentTarget }) => {
            currentTarget.closest('dialog').close();
            openTarget(target, context, catalog);
          } }, targetName(target, context))))))] : []));
      };
      update();
      return [
        field(t('memberEndReason'), h('select', { name: 'reason', required: true }, h('option', { value: '' }, t('choose')), options(MEMBER_END_REASONS, null, (value) => t(`memberEndReasons.${value}`)))),
        field(t('leftOn'), date), notes,
        h('p', { class: 'muted' }, t('memberEndHint')),
      ];
    },
    save: (member, { elements }) => change(() => {
      const [endReason, endedOn] = [elements.reason.value, elements.date.value];
      if (!endReason || !endedOn) throw new Error('memberEndIncomplete');
      return api.updateMember(member.id, { ...member, endReason, endedOn });
    }, [t('vehicleLeft', { name: member.name }), t('memberLeftHint')]),
    remove: (member) => change(() => api.removeMember(member.id), removedMessage(member.name)),
  });
}

function membersCard(context, catalog) {
  const { state, change, now, contributions } = context;
  const { members } = state.config;
  const { cars, houses } = state.household;
  const [current, former] = [currentMembers(members), members.filter(({ endedOn }) => endedOn)];
  const { show: leave } = leaveForm(context, catalog);
  const pictureFor = (member) => pictureButton('members', member, personIcon(28), context);
  const belongingsOf = (member) => [
    ...cars.filter(({ ownerId, endedOn }) => ownerId === member.id && !endedOn).map(vehicleTile), // the others are in the history
    ...houses.filter(({ owners, residents }) => owners.includes(member.id) || residents.includes(member.id))
      .toSorted((a, b) => isGone(a, now) - isGone(b, now)).map((house) => houseTile(house, member, now)),
  ];
  let picture = null;
  const { form, show, place } = itemForm({
    id: 'member',
    addLabel: 'addMember',
    build: (member) => {
      picture = pictureField('members', member, () => personIcon(28), context);
      return [picture.place, ...memberFields(member)];
    },
    save: (member) => change(() => {
      const input = readMember(form);
      markSent(form);
      return member ? api.updateMember(member.id, input) : api.addMember({ ...input, picture: picture.chosen() });
    }, savedMessage(member, 'member', form.elements.name.value.trim(), form.elements.taxRole.value && related('taxRole', t(`taxRoles.${form.elements.taxRole.value}`)))),
  });
  return h('section', { class: 'card', id: 'members' },
    h('h2', {}, t('members')),
    h('p', { class: 'muted' }, t('membersHint')),
    members.length > 0 && unassignedNote(context, catalog),
    current.length
      ? h('ul', { class: 'members' }, current.map((member) => memberRow(member, {
        edit: show, leave, picture: pictureFor(member), addCharge: () => openNewCharge(member, context, catalog),
        belongings: belongingsOf(member), charges: chargeTiles(member, context, catalog), part: yearPart(member, context),
      })))
      : h('p', {}, t('noMembers')),
    place,
    former.length > 0 && fold('member-history', { id: 'member-history', icon: actionIcon('history', 22), title: t('memberHistory', { count: former.length }), level: 'h3' },
      h('p', { class: 'muted' }, t('memberHistoryHint')),
      h('ul', { class: 'members' }, former.map((member) => formerMember(member, { edit: show, picture: pictureFor(member), contributions })))));
}

/** What was repaid of the home loan of a property, and what is still owed. With nothing owed, the property is paid. */
function loanParts(house, { state, change }) {
  const { entries, debt, paidOff, paidOn } = loanOf(state.household.loans, house.id);
  const { form, show, place } = itemForm({
    id: `loan-${house.id}`,
    addLabel: 'repayLoan',
    about: house.name,
    nameOf: () => t('amounts.mortgage'),
    build: (item) => {
      const before = item ? entries[entries.indexOf(item) - 1]?.debt ?? null : debt;
      const amount = (name, value) => h('input', { name, inputmode: 'decimal', autocomplete: 'off', value: value != null && formatNumber(value) });
      const all = h('input', { type: 'checkbox', name: 'allPaid', checked: item?.debt === 0, onchange: () => update() });
      const [repaid, left] = [amount('repaid', item?.repaid), amount('debt', item?.debt)];
      left.required = true;
      const date = dateInput({ type: 'date', name: 'date', required: true, value: item?.date });
      const [dateField, leftField] = [field(t('date'), date), field(t('debtAfter'), left)];
      const isFirst = !entries.length || (item && entries.length === 1); // when it was paid can be unknown
      repaid.oninput = () => {
        const value = parseAmount(repaid.value);
        if (before !== null && Number.isFinite(value) && value <= before) left.value = formatNumber(before - value);
      };
      function update() {
        const [input, mark] = [date.querySelector('input'), dateField.querySelector('.star')];
        leftField.hidden = all.checked;
        left.disabled = all.checked;
        input.required = !(all.checked && isFirst);
        mark.hidden = !input.required;
        if (all.checked && before !== null && !repaid.value) repaid.value = formatNumber(before);
      }
      update();
      return [
        before !== null && h('p', { class: 'full' }, t('owedNow', { amount: formatMoney(before) })),
        h('label', { class: 'full check' }, all, t('allRepaid')), dateField, field(t('repaid'), repaid), leftField,
        h('p', { class: 'muted form-hint' }, t(isFirst ? 'firstRepaymentHint' : 'repaymentHint')),
      ];
    },
    save: (item, { elements }) => change(() => {
      const input = { houseId: house.id, date: elements.date.value || null, repaid: parseAmount(elements.repaid.value), debt: elements.allPaid.checked ? 0 : parseAmount(elements.debt.value) };
      markSent(form);
      return item ? api.updateInHousehold('loans', item.id, input) : api.addToHousehold('loans', input);
    }, savedMessage(item, 'repayment', [t('amounts.mortgage'), house.name].join(' · '), related('repaid', elements.repaid.value), elements.allPaid.checked ? t(paidName(house)) : related('debtAfter', elements.debt.value))),
    remove: (item) => change(() => api.removeFromHousehold('loans', item.id), removedMessage([t('amounts.mortgage'), house.name].join(' · '))),
  });
  const list = entries.length > 0 && h('ul', { class: 'rows' }, entries.toReversed().map((item) => h('li', { 'data-loan': item.id },
    h('span', { class: 'grow' }, item.debt === 0 ? t('loanPaid') : t('stillOwed', { amount: formatMoney(item.debt) }),
      h('span', { class: 'muted' }, [item.date && ` ${formatShortDate(item.date)}`, item.repaid && t('repaidThen', { amount: formatMoney(item.repaid) })].filter(Boolean).join(' · '))),
    iconButton('edit', 'edit', ({ target }) => show(item, target.closest('li'))))));
  return { debt, paidOff, paidOn, list, place };
}
const paidName = ({ type }) => (['apartment', 'villa', 'house'].includes(type) ? 'housePaid' : 'propertyPaid');

/** One kind of amount of a property, in a section that closes: what it is now, every value it had and a form for the next one, with who pays. */
function amountsOf(house, kind, context) {
  const { state, change, now } = context;
  const { members } = state.config;
  const target = { kind, placeId: house.id };
  const today = dateText(now);
  const periods = amountPeriods(state.household.amounts, house.id, kind).reverse();
  const about = [t(`amounts.${kind}`), house.name].join(' · ');
  const { form, show, place } = itemForm({
    id: `${kind}-${house.id}`,
    addLabel: 'addAmount',
    about,
    build: (item) => [
      field(t('monthlyAmount'), h('input', { name: 'amount', required: true, autocomplete: 'off', inputmode: 'decimal', value: item ? formatNumber(item.amount) : null })),
      kind === 'condominium' && dueDayField((item ?? periods[0]?.item)?.dueDay),
      ...periodFields(['from', 'to'], item?.from, item?.to, kind === 'condominium' && !item),
      kind !== 'rentIncome' && payersFor(target, item, context, { required: false })?.fields,
      h('p', { class: 'muted form-hint' }, t(`amountHints.${kind}`)),
    ].flat(),
    save: (item, { elements }) => change(() => {
      const input = { houseId: house.id, kind, amount: parseAmount(elements.amount.value), ...(elements.dueDay && { dueDay: Number(elements.dueDay.value) }), from: elements.from.value || null, to: elements.to.value || null, shares: chosenShares(form, members) };
      markSent(form);
      return item ? api.updateInHousehold('amounts', item.id, input) : api.addToHousehold('amounts', input);
    }, savedMessage(item, 'amount', about, related('monthlyAmount', elements.amount.value), related('dueDay', elements.dueDay?.value), related('whoPays', namesOfShares(form, members)))),
    remove: (item) => change(() => api.removeFromHousehold('amounts', item.id), removedMessage(about)),
  });
  const isNow = ({ from, to }) => from <= today && (!to || to >= today);
  const current = periods.find(isNow);
  const payers = kind !== 'rentIncome' && chargePeriods(state.household.charges, target).find(isNow);
  const rows = periods.length > 0 && h('ul', { class: 'rows' }, periods.map((item) => h('li', { 'data-amount': item.item.id },
    h('span', { class: 'grow' }, t('perMonth', { amount: formatMoney(item.amount) }), item.item.dueDay && ` · ${t('dueUntil', { day: item.item.dueDay })}`, h('span', { class: 'muted' }, ` ${period({ from: item.from, to: [item.to, house.to].filter(Boolean).sort()[0] })}`)),
    iconButton('edit', 'edit', ({ target }) => show(item.item, target.closest('li'))))));
  const loan = kind === 'mortgage' && loanParts(house, context);
  if (loan?.paidOff) {
    return fold(`${kind}-of-${house.id}`, {
      class: 'paid-off', 'data-amounts': kind, icon: actionIcon('paid', 22), title: t(`amounts.${kind}`), end: h('span', { class: 'status good' }, t(paidName(house))),
    },
      h('p', {}, loan.paidOn ? t('loanPaidOn', { date: formatShortDate(loan.paidOn) }) : t('loanAllPaid'), house.purchasePrice !== null && ` ${t('boughtFor', { amount: formatMoney(house.purchasePrice) })}`),
      loan.list, rows, h('div', { hidden: true }, place, loan.place), periods.length > 0 && payersOf(target, context));
  }
  return fold(`${kind}-of-${house.id}`, {
    'data-amounts': kind, icon: billIcon(kind === 'rentIncome' ? 'rent' : kind, 22), title: t(`amounts.${kind}`),
    end: [payers && peopleOf(payers.shares, state), current ? h('strong', {}, formatMoney(current.amount)) : h('span', { class: 'muted' }, t('nobody'))],
  },
    rows || h('p', { class: 'muted' }, t('noAmounts')),
    place,
    loan && [h('div', { class: 'loan' }, h('h5', {}, t('debt')), loan.list || h('p', { class: 'muted' }, t('noDebtKnown')), loan.place)],
    kind !== 'rentIncome' && payersOf(target, context));
}

/** The amounts a property has now, and those it had before. */
const amountKindsShown = (house, { state }) => AMOUNT_KINDS.filter((kind) =>
  amountKindsOf(house).includes(kind) || state.household.amounts.some((item) => item.houseId === house.id && item.kind === kind));

const houseDetails = (house) => [
  house.type ? t(`propertyTypes.${house.type}`) : t('typeMissing'),
  t(`ownerships.${house.ownership}`), house.mainHome && house.ownership === 'rented' && t('houseStatuses.main').toLowerCase(), t(house.paysCondominium ? 'withCondominium' : 'withoutCondominium'),
  ...(house.ownership === 'rented' ? [period(house)] : [
    house.from && t('boughtSince', { date: formatShortDate(house.from) }), house.to && t('soldSince', { date: formatShortDate(house.to) }),
  ]),
].filter(Boolean).join(' · ');

/** Names and values, without those that are not known. */
const factList = (items) => h('dl', { class: 'facts' }, items.filter(([, value]) => value).map(([name, value]) => h('div', {}, h('dt', {}, name), h('dd', {}, value))));

/** What the tax office has about a property. Nothing when none of it is known. */
function taxFacts({ id, taxRecord: record }) {
  const facts = [
    ...TAX_VALUES.map((name) => [name, record?.[name] != null && formatNumber(record[name])]),
    ['buildingId', record?.buildingId], ['buildingType', record?.buildingType && t(`taxRecord.buildingTypes.${record.buildingType}`)],
    ['article', record?.article], ['fraction', record?.fraction], ['floor', record?.floor], ['matrixYear', record?.matrixYear],
  ].filter(([, value]) => value).map(([name, value]) => [t(`taxRecord.${name}`), value]);
  return facts.length > 0 && fold(`tax-of-${id}`, { icon: actionIcon('document', 22), title: t('taxRecord.title') }, factList(facts));
}

/** The address in one line. The country alone says nothing. */
function addressText(address) {
  const { street, postalCode, locality, parish, municipality, district, country } = address;
  const parts = [street, [postalCode, locality].filter(Boolean).join(' '), parish, municipality, district].filter(Boolean);
  return parts.length > 0 && [...new Set(parts), country].filter(Boolean).join(', ');
}

/** In Portugal the district, the municipality and the parish are chosen from lists, each one inside the one before. */
function addressFields(address, districts) {
  const input = (name, attributes) => h('input', { name, maxlength: ADDRESS_TEXTS[name], autocomplete: 'off', value: address?.[name], ...attributes });
  const country = input('country', { value: address?.country || (address && addressText(address) ? '' : 'Portugal') });
  const chosen = { district: address?.district ?? '', municipality: address?.municipality ?? '' };
  const list = (name, options, onchoose) => comboInput({ name, maxlength: ADDRESS_TEXTS[name], value: address?.[name], onchoose },
    () => (isInPortugal({ country: country.value }) ? placeOptions(districts, chosen)[options] : []));
  const set = (control, value) => { control.querySelector('input').value = value; };

  const parish = list('parish', 'parishes');
  const municipality = list('municipality', 'municipalities', (value) => {
    if (value === chosen.municipality) return;
    if (chosen.municipality) set(parish, ''); // it was in the other municipality
    chosen.municipality = value;
    const { districtOf } = placeOptions(districts, chosen);
    if (!districtOf) return;
    chosen.district = districtOf;
    set(district, districtOf);
  });
  const district = list('district', 'districts', (value) => {
    if (value === chosen.district) return;
    chosen.district = value;
    if (!Object.hasOwn(districts, value) || !chosen.municipality || Object.hasOwn(districts[value], chosen.municipality)) return;
    chosen.municipality = '';
    set(municipality, '');
    set(parish, '');
  });
  const text = (name, control = input(name), size = undefined) => field(t(`address.${name}`), control, size);
  return section(t('address.title'), [
    text('street', undefined, 'full'), text('postalCode', input('postalCode', { placeholder: '0000-000' })), text('locality'), text('country', country),
    text('district', district, 'wide'), text('municipality', municipality, 'wide'), text('parish', parish, 'full'),
  ]);
}

function taxFields(record, now) {
  const text = (name, size) => field(t(`taxRecord.${name}`), h('input', { name, maxlength: TAX_TEXTS[name], autocomplete: 'off', value: record?.[name] }), size);
  const choice = (name, values, label) => field(t(`taxRecord.${name}`), h('select', { name }, h('option', { value: '' }, '–'), options(values, record?.[name], label)));
  const years = Array.from({ length: now.getFullYear() - OLDEST_MATRIX_YEAR + 1 }, (_, index) => now.getFullYear() - index);
  return section(t('taxRecord.title'), [
    TAX_VALUES.map((name) => field(t(`taxRecord.${name}`), h('input', { name, inputmode: 'decimal', autocomplete: 'off', value: record?.[name] != null && formatNumber(record[name]) }))),
    text('buildingId', 'wide'), choice('buildingType', BUILDING_TYPES, (value) => t(`taxRecord.buildingTypes.${value}`)),
    text('article'), text('fraction'), text('floor'), choice('matrixYear', years, (value) => value),
  ], { closed: true });
}

const readTaxRecord = (elements) => ({
  ...Object.fromEntries(Object.keys(TAX_TEXTS).map((name) => [name, elements[name].value])),
  ...Object.fromEntries(TAX_VALUES.map((name) => [name, parseAmount(elements[name].value)])),
  buildingType: elements.buildingType.value || null, matrixYear: Number(elements.matrixYear.value) || null,
});

/** The last day of each month to pay the condominium. */
const dueDayField = (day) => field(t('dueDay'), h('input', { type: 'number', name: 'dueDay', required: true, min: 1, max: 31, step: 1, value: day }));
/** From when and until when. The condominium is defined for 12 months, until another end is chosen. */
function periodFields([fromName, toName], from, to, isYearly = true) {
  let chosen = !isYearly;
  const end = dateInput({ type: 'date', name: toName, value: to, onchange: () => { chosen = true; } });
  const start = dateInput({ type: 'date', name: fromName, required: true, value: from, onchange: ({ target }) => { if (!chosen && target.value) end.querySelector('input').value = yearAfter(target.value); } });
  return [field(t('startDate'), start), field(t('endDate'), end)];
}

/** The form of a property only asks for what makes sense for its type and situation. */
function houseFields(house, { state, now }, districts, hasCondominium) {
  const { members } = state.config;
  const select = (name, list, names) => h('select', { name, required: true, onchange: update },
    name === 'type' && house && !house.type && h('option', { value: '' }, t('notDefined')), options(list, house?.[name], (item) => t(`${names}.${item}`)));
  const type = select('type', PROPERTY_TYPES, 'propertyTypes');
  const ownership = select('ownership', OWNERSHIPS, 'ownerships');
  const pays = h('input', { type: 'checkbox', name: 'paysCondominium', checked: house?.paysCondominium, onchange: () => { chosen = true; update(); } });
  let chosen = Boolean(house); // until it is chosen, it follows from who owns the property
  const start = h('span', {});
  const end = h('span', {});
  const endInput = dateInput({ type: 'date', name: 'to', value: house?.to });
  let wasRented = house?.ownership === 'rented';
  const legend = h('legend', {});
  const residents = h('fieldset', { class: 'checks' }, legend, currentMembers(members, house?.residents).map((member) =>
    checkbox(member.name, { name: 'residents', value: member.id, checked: house?.residents.includes(member.id) })));

  const owners = h('fieldset', { class: 'checks' }, h('legend', {}, t('houseOwners')), currentMembers(members, house?.owners).map((member) =>
    checkbox(member.name, { name: 'owners', value: member.id, checked: house?.owners.includes(member.id) })));
  // A property that starts to pay the condominium says at once how much, and until which day of the month.
  const newYear = `${now.getFullYear()}-01-01`;
  const condominium = h('fieldset', { class: 'condominium' }, h('legend', {}, t('amounts.condominium')), h('div', { class: 'fields' },
    field(t('monthlyAmount'), h('input', { name: 'condominiumAmount', required: true, autocomplete: 'off', inputmode: 'decimal' })), dueDayField(null),
    ...periodFields(['condominiumFrom', 'condominiumTo'], newYear, yearAfter(newYear)), payerFields(state, null, { required: false }).fields));
  const price = field(t('purchasePrice'), h('input', { name: 'purchasePrice', inputmode: 'decimal', autocomplete: 'off', value: house?.purchasePrice != null && formatNumber(house.purchasePrice) }));
  const mainHome = checkbox(t('mainHome'), { name: 'mainHome', checked: house?.mainHome });

  function update() {
    const values = { type: type.value, ownership: ownership.value };
    owners.hidden = values.ownership === 'rented';
    price.hidden = owners.hidden;
    mainHome.hidden = !isHome(values);
    const rented = values.ownership === 'rented';
    if (!chosen) pays.checked = !rented;
    condominium.hidden = !pays.checked || hasCondominium;
    condominium.disabled = condominium.hidden;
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
    field(start, dateInput({ type: 'date', name: 'from', value: house?.from })), field(end, endInput), price,
    owners, residents,
    h('fieldset', { class: 'checks' }, mainHome, h('label', {}, pays, t('paysCondominium'))), condominium,
    addressFields(house?.address, districts),
    taxFields(house?.taxRecord, now),
  ];
}

function housesCard(context, catalog, districts) {
  const { state, change } = context;
  const { members } = state.config;
  const { houses } = state.household;
  const namesIn = (form, name) => members.filter(({ id }) => checked(form, name).includes(id)).map((member) => member.name).join(', ');
  let picture = null;
  const { form, show, place } = itemForm({
    id: 'house',
    addLabel: 'addHouse',
    wide: true,
    build: (house, target) => {
      let status = houseStatus(house ?? { ownership: 'owned' });
      picture = pictureField('houses', house, () => houseIcon(status, 30), context);
      target.onchange = ({ currentTarget: { elements } }) => { // the drawing follows what is chosen
        status = houseStatus({ ownership: elements.ownership.value, mainHome: elements.mainHome.checked });
        picture.refresh();
      };
      return [picture.place, ...houseFields(house, context, districts, Boolean(house?.paysCondominium) || state.household.amounts.some(({ houseId, kind }) => houseId === house?.id && kind === 'condominium'))];
    },
    save: (house, { elements }) => change(() => {
      const input = {
        name: elements.name.value, description: elements.description.value, type: elements.type.value, ownership: elements.ownership.value, paysCondominium: elements.paysCondominium.checked,
        mainHome: elements.mainHome.checked, owners: checked(form, 'owners'), residents: checked(form, 'residents'), from: elements.from.value || null, to: elements.to.value || null,
        ...(!elements.condominiumAmount.matches(':disabled') && { condominium: {
          amount: parseAmount(elements.condominiumAmount.value), dueDay: Number(elements.dueDay.value), from: elements.condominiumFrom.value || null, to: elements.condominiumTo.value || null, shares: chosenShares(form, members),
        } }),
        address: Object.fromEntries(Object.keys(ADDRESS_TEXTS).map((name) => [name, elements[name].value])), taxRecord: readTaxRecord(elements),
        purchasePrice: elements.ownership.value === 'rented' ? null : parseAmount(elements.purchasePrice.value),
      };
      markSent(form);
      return house ? api.updateInHousehold('houses', house.id, input) : api.addToHousehold('houses', { ...input, picture: picture.chosen() });
    }, savedMessage(house, 'house', elements.name.value.trim(), elements.ownership.value !== 'rented' && related('houseOwners', namesIn(form, 'owners')),
      elements.ownership.value !== 'letOut' && related(isHome({ type: elements.type.value, ownership: elements.ownership.value }) ? 'residents' : 'users', namesIn(form, 'residents')))),
  });
  return h('section', { class: 'card', id: 'houses' },
    h('h2', {}, t('houses')),
    h('p', { class: 'muted' }, t('housesHint')),
    houses.map((house) => h('article', { class: `item house ${houseClass(house, context.now)}`, id: `house-${house.id}`, 'data-house': house.id, tabindex: '-1' },
      h('div', { class: 'about' },
        h('div', { class: 'item-head' }, pictureButton('houses', house, houseIcon(houseStatus(house), 30), context), h('h3', { class: 'grow' }, house.name),
          h('span', { class: 'status house-status' }, t(`houseStatuses.${houseStatus(house)}`)),
          iconButton('edit', 'edit', ({ target }) => show(house, target.closest('.about')))),
        house.description && h('p', {}, house.description),
        h('p', { class: 'muted' }, houseDetails(house)),
        addressText(house.address) && h('p', {}, h('span', { class: 'muted' }, `${t('address.title')}: `), addressText(house.address)),
        house.purchasePrice !== null && h('p', {}, h('span', { class: 'muted' }, `${t('purchasePrice')}: `), formatMoney(house.purchasePrice)),
        house.owners.length > 0 && h('p', {}, h('span', { class: 'muted' }, `${t('houseOwners')}: `), members.filter(({ id }) => house.owners.includes(id)).map((member) => member.name).join(', ')),
        currentMembers(members).some(({ id }) => house.residents.includes(id)) && h('p', {}, h('span', { class: 'muted' }, `${t(isHome(house) ? 'residents' : 'users')}: `),
          currentMembers(members).filter(({ id }) => house.residents.includes(id)).map((member) => member.name).join(', ')),
        taxFacts(house)),
      amountKindsShown(house, context).map((kind) => amountsOf(house, kind, context)),
      h('h4', { class: 'contracts-title' }, t('contracts')),
      contractsOf({ houseId: house.id }, context, catalog))),
    members.length ? place : needs('errors.needMember'));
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
  const ending = section(t('vehicleEnd'), [field(t('vehicleState'), reason), endDate, h('p', { class: 'muted' }, t('vehicleEndHint'))], { hidden: !car?.endedOn });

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
      field(t('owner'), h('select', { name: 'ownerId', onchange: ({ target }) => { if (car) chargesFrom.hidden = target.value === car.ownerId; } }, currentMembers(members, [car?.ownerId]).map((member) => h('option', { value: member.id, selected: member.id === car?.ownerId }, member.name)))),
      chargesFrom,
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

function carsCard(context, catalog) {
  const { state, change } = context;
  const { members } = state.config;
  const { cars } = state.household;
  let picture = null;
  const { form, show, place } = itemForm({
    id: 'vehicle',
    addLabel: 'addCar',
    wide: true,
    build: (car, target) => {
      let kind = car?.kind ?? 'car';
      picture = pictureField('cars', car, () => vehicleIcon(kind, 30), context);
      target.onchange = ({ currentTarget: { elements } }) => { // the drawing follows what is chosen
        kind = elements.vehicleKind.value;
        picture.refresh();
      };
      return [picture.place, ...carFields(car, target, context, catalog)];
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
    inUse.length > 0 && list(inUse),
    members.length > 0 && !cars.length && h('label', { class: 'no-car' }, h('input', {
      type: 'checkbox', id: 'no-car', checked: state.config.preferences.noCar, onchange: ({ target }) => change(() => api.savePreferences({ noCar: target.checked })),
    }), t('noCarHint')),
    members.length ? place : needs('errors.needMember'),
    history.length > 0 && fold('vehicle-history', { id: 'vehicle-history', icon: actionIcon('history', 22), title: t('vehicleHistory', { count: history.length }), level: 'h3' },
      h('p', { class: 'muted' }, t('vehicleHistoryHint')), list(history)));
}

export async function profileView(shared) {
  const [catalog, districts, contributions] = await Promise.all([api.catalog(), api.places(), api.contributions()]);
  const context = { ...shared, contributions };
  return h('div', { class: 'narrow' },
    h('h1', {}, t('tabs.profile')),
    membersCard(context, catalog),
    carsCard(context, catalog),
    housesCard(context, catalog, districts));
}
