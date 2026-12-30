// The properties of the family in the profile: what they are, where, what they cost and their contracts.
import { api } from '../api.js';
import { parseAmount } from '../budget.js';
import { h } from '../dom.js';
import { ADDRESS_TEXTS, BUILDING_TYPES, OLDEST_MATRIX_YEAR, OWNERSHIPS, PLACES, PROPERTY_TYPES, TAX_TEXTS, TAX_VALUES, homesWithoutContracts, houseStatus, isHome, isInPortugal, placeOptions } from '../household.js';
import { formatMoney, formatNumber, formatShortDate, t } from '../i18n.js';
import { actionIcon, billIcon, houseIcon } from '../icons.js';
import { currentMembers } from '../members.js';
import { comboInput, dateInput } from '../popups.js';
import { amountKindsShown, amountsOf } from './amounts.js';
import { contractsOf, dateText, period } from './charges.js';
import { condominiumFields, condominiumNotice, condominiumOf } from './condominium.js';
import { alertMark, checkbox, checked, factList, field, fold, heading, iconButton, itemForm, markSent, needs, options, section, star, todo } from './forms.js';
import { related, savedMessage } from './messages.js';
import { pictureButton, pictureField } from './pictures.js';
import { houseClass } from './tiles.js';

const houseDetails = (house) => [
  house.type ? t(`propertyTypes.${house.type}`) : t('typeMissing'),
  t(`ownerships.${house.ownership}`), house.mainHome && house.ownership === 'rented' && t('houseStatuses.main').toLowerCase(), t(house.paysCondominium ? 'withCondominium' : 'withoutCondominium'),
  ...(house.ownership === 'rented' ? [period(house)] : [
    house.from && t('boughtSince', { date: formatShortDate(house.from) }), house.to && t('soldSince', { date: formatShortDate(house.to) }),
  ]),
].filter(Boolean).join(' · ');

/** What the tax office has about a property, which starts with where it is. Nothing when none of it is known. */
function taxFacts({ id, address, taxRecord: record }) {
  const places = PLACES.map((name) => [t(`address.${name}`), address[name]]).filter(([, value]) => value);
  const facts = [
    ...TAX_VALUES.map((name) => [name, record?.[name] != null && formatNumber(record[name])]),
    ['buildingId', record?.buildingId], ['buildingType', record?.buildingType && t(`taxRecord.buildingTypes.${record.buildingType}`)],
    ['article', record?.article], ['fraction', record?.fraction], ['floor', record?.floor], ['matrixYear', record?.matrixYear],
  ].filter(([, value]) => value).map(([name, value]) => [t(`taxRecord.${name}`), value]);
  const all = [...places, ...facts];
  return all.length > 0 && fold(`tax-of-${id}`, { icon: actionIcon('document', 22), title: t('taxRecord.title') }, factList(all));
}

/** The address in one line. The country alone says nothing, and the district, the municipality and the parish are with the tax document. */
function addressText({ street, postalCode, locality, country }) {
  const parts = [street, [postalCode, locality].filter(Boolean).join(' ')].filter(Boolean);
  return parts.length > 0 && [...parts, country].filter(Boolean).join(', ');
}

/** The address and, apart, the places of the tax document. In Portugal the district, the municipality and the parish are chosen from lists, each one inside the one before. */
function addressFields(address, districts) {
  const input = (name, attributes) => h('input', { name, maxlength: ADDRESS_TEXTS[name], autocomplete: 'off', value: address?.[name], ...attributes });
  const country = input('country', { value: address?.country || (address && Object.values(address).some(Boolean) ? '' : 'Portugal') });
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
  return {
    address: section(t('address.title'), [
      text('street', undefined, 'full'), text('postalCode', input('postalCode', { placeholder: '0000-000' })), text('locality'), text('country', country),
    ], { icon: actionIcon('place', 20) }),
    places: [text('district', district, 'wide'), text('municipality', municipality, 'wide'), text('parish', parish, 'full')],
  };
}

function taxFields(record, places, now) {
  const text = (name, size) => field(t(`taxRecord.${name}`), h('input', { name, maxlength: TAX_TEXTS[name], autocomplete: 'off', value: record?.[name] }), size);
  const choice = (name, values, label) => field(t(`taxRecord.${name}`), h('select', { name }, h('option', { value: '' }, '–'), options(values, record?.[name], label)));
  const years = Array.from({ length: now.getFullYear() - OLDEST_MATRIX_YEAR + 1 }, (_, index) => now.getFullYear() - index);
  return section(t('taxRecord.title'), [
    places,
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

/** The form of a property only asks for what makes sense for its type and situation. */
function houseFields(house, context, districts, condominium, picture) {
  const { state, now } = context;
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
  const price = field(t('purchasePrice'), h('input', { name: 'purchasePrice', inputmode: 'decimal', autocomplete: 'off', value: house?.purchasePrice != null && formatNumber(house.purchasePrice) }));
  const mainHome = h('label', { class: 'full check' }, h('input', { type: 'checkbox', name: 'mainHome', checked: house?.mainHome }), t('mainHome'));
  const { address, places } = addressFields(house?.address, districts);

  function update() {
    const values = { type: type.value, ownership: ownership.value };
    owners.hidden = values.ownership === 'rented';
    price.hidden = owners.hidden;
    mainHome.hidden = !isHome(values);
    const rented = values.ownership === 'rented';
    if (!chosen) pays.checked = !rented;
    condominium.show(pays.checked);
    start.textContent = t(rented ? 'startDate' : 'boughtOn');
    end.textContent = t(rented ? 'endDate' : 'soldOn');
    if (rented !== wasRented) endInput.querySelector('input').value = ''; // the end of a rent is not a sale
    wasRented = rented;
    legend.replaceChildren(...(isHome(values) ? [t('residents'), star()] : [t('users')]));
    residents.hidden = values.ownership === 'letOut';
  }
  update();
  return [
    section(t('formSections.identity'), [
      picture,
      field(t('houseName'), h('input', { name: 'name', required: true, maxlength: 60, autocomplete: 'off', value: house?.name, placeholder: t('houseExample') }), 'wide'),
      field(t('propertyType'), type),
      field(t('description'), h('input', { name: 'description', maxlength: 200, autocomplete: 'off', value: house?.description }), 'wide'),
    ], { icon: houseIcon('owned', 20) }),
    section(t('formSections.ownership'), [
      field(t('ownership'), ownership), field(start, dateInput({ type: 'date', name: 'from', value: house?.from })), field(end, endInput), price,
    ], { icon: actionIcon('money', 20) }),
    section(t('formSections.people'), [owners, residents, mainHome], { icon: actionIcon('share', 20) }),
    section(t('amounts.condominium'), [h('label', { class: 'full check' }, pays, t('paysCondominium')), condominium.fields], { icon: billIcon('condominium', 20) }),
    address,
    taxFields(house?.taxRecord, places, now),
  ];
}

export function housesCard(context, catalog, districts) {
  const { state, change } = context;
  const { members } = state.config;
  const { houses } = state.household;
  const namesIn = (form, name) => members.filter(({ id }) => checked(form, name).includes(id)).map((member) => member.name).join(', ');
  let picture = null;
  let condominium = null;
  const { form, show, place } = itemForm({
    id: 'house',
    icon: houseIcon('owned', 22),
    addLabel: 'addHouse',
    wide: true,
    build: (house, target) => {
      let status = houseStatus(house ?? { ownership: 'owned' });
      picture = pictureField('houses', house, () => houseIcon(status, 30), context);
      target.onchange = ({ currentTarget: { elements } }) => { // the drawing follows what is chosen
        status = houseStatus({ ownership: elements.ownership.value, mainHome: elements.mainHome.checked });
        picture.refresh();
      };
      condominium = condominiumFields(house, context);
      return houseFields(house, context, districts, condominium, picture.place);
    },
    save: (house, { elements }) => change(() => {
      const input = {
        name: elements.name.value, description: elements.description.value, type: elements.type.value, ownership: elements.ownership.value, paysCondominium: elements.paysCondominium.checked,
        mainHome: elements.mainHome.checked, owners: checked(form, 'owners'), residents: checked(form, 'residents'), from: elements.from.value || null, to: elements.to.value || null,
        condominium: condominium.read(form),
        address: Object.fromEntries(Object.keys(ADDRESS_TEXTS).map((name) => [name, elements[name].value])), taxRecord: readTaxRecord(elements),
        purchasePrice: elements.ownership.value === 'rented' ? null : parseAmount(elements.purchasePrice.value),
      };
      markSent(form);
      return house ? api.updateInHousehold('houses', house.id, input) : api.addToHousehold('houses', { ...input, picture: picture.chosen() });
    }, savedMessage(house, 'house', elements.name.value.trim(), elements.ownership.value !== 'rented' && related('houseOwners', namesIn(form, 'owners')),
      elements.ownership.value !== 'letOut' && related(isHome({ type: elements.type.value, ownership: elements.ownership.value }) ? 'residents' : 'users', namesIn(form, 'residents')))),
  });
  const today = dateText(context.now);
  const withoutContracts = homesWithoutContracts(state.household, today);
  const contractsNow = ({ id }) => state.household.contracts.filter(({ houseId, to }) => houseId === id && (!to || to >= today));
  return h('section', { class: 'card', id: 'houses' },
    heading('h2', t('houses'), { info: t('housesHint') }),
    members.length > 0 && !houses.some(({ to }) => !to || to >= today) && todo(t('houseMissing')),
    houses.map((house) => h('article', { class: `item house ${houseClass(house, context.now)}`, id: `house-${house.id}`, 'data-house': house.id, tabindex: '-1' },
      h('div', { class: 'about' },
        h('div', { class: 'item-head' }, pictureButton('houses', house, houseIcon(houseStatus(house), 30), context), h('h3', { class: 'grow' }, house.name),
          h('span', { class: 'status house-status' }, t(`houseStatuses.${houseStatus(house)}`)),
          iconButton('edit', 'edit', ({ target }) => show(house, target.closest('.about')))),
        condominiumNotice(house, context),
        house.description && h('p', {}, house.description),
        h('p', { class: 'muted' }, houseDetails(house)),
        addressText(house.address) && h('p', {}, h('span', { class: 'muted' }, `${t('address.title')}: `), addressText(house.address)),
        house.purchasePrice !== null && h('p', {}, h('span', { class: 'muted' }, `${t('purchasePrice')}: `), formatMoney(house.purchasePrice)),
        house.owners.length > 0 && h('p', {}, h('span', { class: 'muted' }, `${t('houseOwners')}: `), members.filter(({ id }) => house.owners.includes(id)).map((member) => member.name).join(', ')),
        currentMembers(members).some(({ id }) => house.residents.includes(id)) && h('p', {}, h('span', { class: 'muted' }, `${t(isHome(house) ? 'residents' : 'users')}: `),
          currentMembers(members).filter(({ id }) => house.residents.includes(id)).map((member) => member.name).join(', ')),
        taxFacts(house)),
      amountKindsShown(house, context).map((kind) => (kind === 'condominium' ? condominiumOf(house, context) : amountsOf(house, kind, context))),
      fold(`contracts-of-${house.id}`, {
        class: 'contracts', icon: actionIcon('document', 22), title: t('contracts'),
        end: [withoutContracts.includes(house) && alertMark(t('contractsMissing')), h('strong', {}, String(contractsNow(house).length))],
      }, contractsOf({ houseId: house.id }, context, catalog)))),
    members.length ? place : needs('errors.needMember'));
}
