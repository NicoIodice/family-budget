// What each member is in charge of, as small cards in their row, with a popup to add a charge and another for each phone.
import { api } from '../api.js';
import { parseAmount, sum } from '../budget.js';
import { CHARGE_KINDS, FOOD, VEHICLE_COSTS, chargeOn, foodPeriods, inOrder, periodsOf } from '../charges.js';
import { h } from '../dom.js';
import { MEMBER_CONTRACTS, amountNow, phoneLines, placeOf, slotKey } from '../household.js';
import { formatMoney, formatShortDate, t } from '../i18n.js';
import { actionIcon, billIcon, phoneIcon } from '../icons.js';
import { dateInput } from '../popups.js';
import {
  amountField, contractName, contractsOf, costPayers, currentCharges, dateText, giveCharge, goTo, holderSelect, nameOf, namesOfShares, payerSection, payersOf, percentText, periodSection, providerInput, readShares, relatedField, sharesText, targetName,
} from './charges.js';
import { currentMembers } from '../members.js';
import { condominiumFields, openCondominium } from './condominium.js';
import { related, savedMessage } from './messages.js';
import { field, info, itemForm, markSent, options, section } from './forms.js';
import { payerFields } from './people.js';
import { openPopup } from './popup.js';
import { houseClass, isGone, tile } from './tiles.js';

/** A new phone, that can come with its insurance. */
function newPhone(member, context, catalog) {
  const { members } = context.state.config;
  const provider = providerInput(catalog, () => 'mobile');
  const insurer = providerInput(catalog, () => 'phoneinsurance', undefined, 'insurer');
  const insurance = h('fieldset', { class: 'insurance', hidden: true, disabled: true }, h('div', { class: 'fields' },
    field(t('insurer'), insurer, 'wide'), amountField(null, 'insuranceAmount')));
  const isInsured = h('input', { type: 'checkbox', name: 'isInsured', onchange: () => {
    insurance.hidden = !isInsured.checked;
    insurance.disabled = insurance.hidden;
  } });
  return {
    fields: [
      section(t('billKinds.mobile'), [
        field([t('phoneName'), info(t('phoneHint'))], h('input', { name: 'phone', maxlength: 40, autocomplete: 'off', placeholder: t('phoneExample') }), 'wide'),
        field(t('provider'), provider, 'wide'),
        amountField(null),
        field(t('contractDate'), dateInput({ type: 'date', name: 'from', required: true })),
        relatedField(context, null, (name) => { provider.querySelector('input').value = name; }),
        field(t('holder'), holderSelect(members, member.id), 'wide'),
        h('label', { class: 'full check' }, isInsured, t('hasInsurance')), insurance,
      ], { icon: phoneIcon(false, 20) }),
      payerSection(payerFields(context.state, [{ memberId: member.id, percent: 100 }])),
    ],
    save: (form) => {
      const { elements } = form;
      return api.addToHousehold('contracts', {
        memberId: member.id, kind: 'mobile', phone: elements.phone.value, provider: elements.provider.value, amount: parseAmount(elements.amount.value),
        holderId: elements.holderId.value, linkedTo: elements.linkedTo?.value || null, from: elements.from.value || null, to: null, shares: readShares(form, members),
        ...(elements.isInsured.checked && { insurance: { provider: elements.insurer.value, amount: parseAmount(elements.insuranceAmount.value) } }),
      });
    },
    message: (form) => {
      const { elements } = form;
      return savedMessage(null, 'contract', contractName('mobile', elements.provider.value), related('member', member.name), related('holder', nameOf(members, elements.holderId.value)),
        related('whoPays', namesOfShares(form, members)), elements.linkedTo?.value && related('relatedTo', elements.linkedTo.selectedOptions[0].textContent),
        elements.isInsured.checked && related('insurer', elements.insurer.value));
    },
  };
}

/** Something that already exists, such as the water of a property or the refuels of a vehicle, which the member pays from a day on. */
function takeOver(targets, member, context, { choose = true } = {}) {
  const { state, now } = context;
  const { members } = state.config;
  const keyOf = ({ kind, placeId }) => slotKey(kind, placeId);
  const chosen = () => targets.find((target) => keyOf(target) === select.value);
  const before = h('p', { class: 'muted full', role: 'status' });
  const select = h('select', { name: 'target', onchange: () => update() }, options(targets.map(keyOf), null, (key) => targets.find((target) => keyOf(target) === key).name));
  const update = () => {
    const { shares } = chosen();
    before.textContent = shares.length ? t('paysNow', { names: sharesText(shares, members) }) : t('noPayer');
  };
  update();
  return {
    fields: [
      choose && section(null, field(t('whatToPay'), select, 'wide')),
      payerSection(payerFields(context.state, [{ memberId: member.id, percent: 100 }])),
      periodSection(field(t('startDate'), dateInput({ type: 'date', name: 'from', required: true, value: dateText(now) })), t('takeOverHint')), before,
    ],
    save: (form) => {
      const { kind, placeId } = chosen();
      return giveCharge({ kind, placeId }, periodsOf(state.household, { kind, placeId }), { from: form.elements.from.value, shares: readShares(form, members) });
    },
    message: (form) => {
      const { name, shares } = chosen();
      const { value } = form.elements.from;
      return savedMessage(null, 'payer', name, related('whoPays', namesOfShares(form, members)), value && related('startDate', formatShortDate(value)),
        shares.length > 0 && related('beforeInCharge', sharesText(shares, members)));
    },
  };
}

/** The properties that pay a condominium which a member can start to pay: those without an amount yet, or that someone else pays too. */
function condominiumHouses(others, { state, now }) {
  const { houses, amounts } = state.household;
  const isOther = (house) => others.some(({ kind, placeId }) => kind === 'condominium' && placeId === house.id);
  return houses.filter((house) => house.paysCondominium && !isGone(house, now) && (isOther(house) || !amountNow(amounts, house.id, 'condominium', dateText(now))));
}

/** Without a property there is nothing to pay, so it is said what to do first. */
const noCondominium = () => ({
  fields: [h('p', { class: 'needs' }, t('errors.noCondominiumHouse'))],
  save: () => { throw new Error('noCondominiumHouse'); },
  message: () => null,
});

/** The condominium of a property: how much it is and since when, when that is not known yet, or only who pays it from a day on. */
function condominiumCharge(houses, others, member, context) {
  const { household } = context.state;
  let part = null;
  const fields = h('div', { class: 'cards' });
  const define = (house) => {
    const condominium = condominiumFields(house, context, { shares: [{ memberId: member.id, percent: 100 }], required: true });
    return {
      fields: [section(t('amounts.condominium'), condominium.fields, { icon: billIcon('condominium', 20) })],
      save: (form) => api.updateInHousehold('houses', house.id, { ...house, condominium: condominium.read(form) }),
      message: (form) => savedMessage(null, 'amount', [t('amounts.condominium'), house.name].join(' · '), related('monthlyAmount', form.elements.condominiumAmount.value),
        related('dueDay', form.elements.dueDay.value), related('whoPays', namesOfShares(form, context.state.config.members))),
    };
  };
  const update = () => {
    const house = houses.find(({ id }) => id === select.value);
    const amount = amountNow(household.amounts, house.id, 'condominium', dateText(context.now));
    const target = amount && others.find(({ kind, placeId }) => kind === 'condominium' && placeId === house.id);
    part = target ? takeOver([target], member, context, { choose: false }) : define(house);
    fields.replaceChildren(...[
      target && h('p', { class: 'full' }, [t('perMonth', { amount: formatMoney(amount.amount) }), amount.item.dueDay && t('dueUntil', { day: amount.item.dueDay })].filter(Boolean).join(' · ')),
      ...part.fields,
    ].flat().filter(Boolean));
  };
  const select = h('select', { name: 'houseId', 'data-browse': true, onchange: update }, options(houses.map(({ id }) => id), null, (id) => houses.find((house) => house.id === id).name));
  update();
  return { fields: [section(null, field(t('house'), select, 'wide')), fields], save: (form) => part.save(form), message: (form) => part.message(form) };
}

const NEW_PHONE = 'new-phone';
/** Adds a charge to a member: a new phone, or anything of the family that they do not pay alone yet. */
export function openNewCharge(member, context, catalog) {
  const others = currentCharges(context).filter(({ shares }) => !(shares.length === 1 && shares[0].memberId === member.id));
  const houses = condominiumHouses(others, context);
  const kinds = CHARGE_KINDS.filter((kind) => (kind === 'condominium' || others.some((target) => target.kind === kind)));
  const partOf = (kind) => {
    if (kind === NEW_PHONE) return newPhone(member, context, catalog);
    if (kind === 'condominium') return houses.length ? condominiumCharge(houses, others, member, context) : noCondominium();
    return takeOver(others.filter((target) => target.kind === kind), member, context);
  };
  openPopup(context, {
    title: t('newChargeOf', { name: member.name }),
    icon: actionIcon('add', 22),
    draw: ({ change, leave }) => {
      let part = null;
      const { place } = itemForm({
        id: 'charge',
        addLabel: 'addCharge',
        alwaysOpen: true,
        leave,
        build: () => {
          const fields = h('div', { class: 'cards' });
          const show = (kind) => {
            part = partOf(kind);
            fields.replaceChildren(...part.fields.flat().filter(Boolean));
          };
          show(NEW_PHONE);
          return [
            section(null, field(t('chargeKind'), h('select', { name: 'kind', 'data-browse': true, onchange: ({ target }) => show(target.value) },
              options(kinds.toSpliced(kinds.findLastIndex((kind) => !MEMBER_CONTRACTS.includes(kind)) + 1, 0, NEW_PHONE), NEW_PHONE, (kind) => t(kind === NEW_PHONE ? 'newPhone' : `billKinds.${kind}`))), 'wide')),
            fields,
          ];
        },
        save: (_item, form) => change(() => {
          const saved = part.save(form);
          markSent(form);
          return saved;
        }, part.message(form)),
      });
      return place;
    },
  });
}

const lineTitle = ({ kind, phone }) => [t(`billKinds.${kind}`), phone].filter(Boolean).join(' · ');

/** The contracts of a phone and of its insurance, where they are changed and ended, or an insurance that is of no phone. */
function openLine(member, line, context, catalog) {
  const parts = line.kind === 'mobile' ? [line, line.insurance ?? { kind: 'phoneinsurance', id: null, phone: line.phone }] : [line];
  openPopup(context, {
    title: lineTitle(line),
    icon: line.kind === 'mobile' ? phoneIcon(false, 22) : billIcon(line.kind, 22),
    about: member.name,
    draw: (inside) => parts.map(({ kind, id, phone }) => contractsOf({ memberId: member.id, kind, id, phone }, inside, catalog)),
  });
}

/** Opens where something is paid by someone: the popup of the food, of a phone, of a condominium or of a cost of a vehicle, or the part of a property. */
export function openTarget({ kind, placeId }, context, catalog) {
  if (kind === FOOD.kind) {
    openPopup(context, { title: targetName(FOOD, context), icon: billIcon(kind, 22), draw: (inside) => payersOf(FOOD, inside, foodPeriods(inside.state.household.charges, inside.state.config.members)) });
    return true;
  }
  if (VEHICLE_COSTS.includes(kind)) {
    openPopup(context, { title: targetName({ kind, placeId }, context), icon: billIcon(kind, 22), draw: (inside) => costPayers({ kind, placeId }, inside) });
    return true;
  }
  const { contracts, houses } = context.state.household;
  if (kind === 'condominium') {
    openCondominium(houses.find(({ id }) => id === placeId), context);
    return true;
  }
  const contract = contracts.find((item) => item.kind === kind && item.memberId && placeOf(item) === placeId);
  if (contract) {
    const { phones, others } = phoneLines(contracts, contract.memberId, dateText(context.now));
    const member = context.state.config.members.find(({ id }) => id === contract.memberId);
    openLine(member, [...phones, ...others].find((line) => [line, line.insurance].some((item) => item?.kind === kind && item.id === placeId)), context, catalog);
    return true;
  }
  const payers = [...document.querySelectorAll('[data-payers]')].find((element) => element.dataset.payers === slotKey(kind, placeId));
  if (payers) goTo(payers);
  return Boolean(payers);
}

/** What a member pays of something that is divided. */
const partText = (percent) => percent < 100 && percentText(percent);

/** The card of a phone or of an insurance. The drawing of an insured phone has a plus, and one that ended is grey. */
function lineTile(line, member, context, catalog) {
  const { state, now } = context;
  const { contract, insurance } = line;
  const isInsured = Boolean(insurance?.active) && !line.ended;
  const shares = chargeOn(state.household.charges, { kind: line.kind, placeId: line.id }, dateText(now))?.shares;
  const about = [
    lineTitle(line), contract.provider, contract.amount && t('amountEachMonth', { amount: formatMoney(contract.amount) }), shares && t('paidByNames', { names: sharesText(shares, state.config.members) }),
    isInsured && t('insuredBy', { name: insurance.contract.provider }), line.ended && t('contractEnded'),
  ].filter(Boolean).join(' · ');
  return tile({
    className: `charge-tile phone-badge${line.ended ? ' ended' : ''}`, about,
    part: partText(shares?.find(({ memberId }) => memberId === member.id)?.percent),
    icon: line.kind === 'mobile' ? phoneIcon(isInsured, 24) : billIcon(line.kind, 24), onclick: () => openLine(member, line, context, catalog),
  });
}

/** What a member is in charge of now: the bills of properties and the costs of vehicles they pay, and their phones. */
export function chargeTiles(member, context, catalog) {
  const { household } = context.state;
  const { phones, others } = phoneLines(household.contracts, member.id, dateText(context.now));
  const lines = [...phones, ...others].toSorted((a, b) => a.ended - b.ended);
  const shown = new Set(lines.flatMap((line) => [line, line.insurance]).filter(Boolean).map(({ kind, id }) => slotKey(kind, id)));
  const paid = currentCharges(context).flatMap((target) => target.shares.filter(({ memberId }) => memberId === member.id).map(({ percent }) => ({ ...target, percent })))
    .filter((target) => !shown.has(slotKey(target.kind, target.placeId)));
  return [
    ...paid.map((target) => {
      const about = [target.name, target.percent < 100 && t('paysPart', { percent: percentText(target.percent) })].filter(Boolean).join(' · ');
      const house = household.houses.find(({ id }) => id === target.placeId);
      const className = VEHICLE_COSTS.includes(target.kind) ? 'of-vehicle' : house && houseClass(house, context.now); // the colour of what it is about
      return tile({ className: `charge-tile ${className ?? ''}`.trim(), about, placeId: target.kind === FOOD.kind ? null : target.placeId, part: partText(target.percent), icon: billIcon(target.kind, 24), onclick: () => openTarget(target, context, catalog) });
    }),
    ...lines.map((line) => lineTile(line, member, context, catalog)),
  ];
}

/** How much a member paid this year, and which part of what everyone paid. It includes the food and the vehicles. */
export function yearPart(member, { now, contributions }) {
  const year = now.getFullYear();
  const { members, unassigned, total } = contributions.find((item) => item.year === year) ?? { members: {}, unassigned: 0, total: 0 };
  const amount = members[member.id] ?? 0;
  if (amount <= 0) return null;
  const part = percentText(Math.round((amount / sum([total, -unassigned])) * 1000) / 10);
  return h('span', { class: 'muted year-part', tabindex: '0', 'data-tip': t('partOfYearHint') }, t('partOfYear', { amount: formatMoney(amount), year, part }));
}

/** What nobody was chosen to pay, with what it cost this year: [{ key, name, amount, memberIds, kind, placeId }]. */
function unassignedCharges(context) {
  const { now, contributions, state } = context;
  const { houses, cars, contracts } = state.household;
  const { missing } = contributions.find(({ year }) => year === now.getFullYear()) ?? { missing: {} };
  const targets = new Map(currentCharges(context).filter(({ shares }) => !shares.length).map(({ kind, placeId }) => [slotKey(kind, placeId), { kind, placeId }]));
  for (const key of Object.keys(missing)) {
    const kind = CHARGE_KINDS.find((name) => key.startsWith(`${name}-`));
    targets.set(key, { kind, placeId: key.slice(kind.length + 1) });
  }
  /** Who it is about: the owners of the property, or who uses it, the owner of the vehicle, or who has the phone. */
  const about = ({ kind, placeId }) => {
    if (kind === FOOD.kind) return [];
    if (VEHICLE_COSTS.includes(kind)) return [cars.find(({ id }) => id === placeId)?.ownerId];
    const house = houses.find(({ id }) => id === placeId);
    if (house) return house.owners.length ? house.owners : house.residents;
    return [contracts.find((contract) => contract.kind === kind && contract.memberId && placeOf(contract) === placeId)?.memberId];
  };
  return inOrder([...targets].map(([key, target]) => ({ key, ...target })))
    .map((target) => ({ ...target, name: targetName(target, context), amount: missing[target.key], memberIds: about(target) }));
}

/**
 * The mark in the charges of a member of what nobody was chosen to pay. It is with those it is about, or with everyone when it
 * is about nobody in the family. It opens where who pays is chosen, after a list when there are several.
 */
export function unassignedMark(member, context, catalog) {
  const present = currentMembers(context.state.config.members).map(({ id }) => id);
  const own = unassignedCharges(context).filter(({ memberIds }) => (memberIds.some((id) => present.includes(id)) ? memberIds.includes(member.id) : true));
  if (!own.length) return null;
  const open = ({ key, kind, placeId }) => { if (!kind || !openTarget({ kind, placeId }, context, catalog)) context.openExpenses(context.now.getFullYear(), key); };
  const text = t('unassignedCharges', { names: own.map(({ name }) => name).join(', ') });
  return h('button', {
    type: 'button', class: 'mark alert unassigned', 'data-missing': text, 'aria-label': text, 'data-tip': text,
    onclick: () => (own.length === 1 ? open(own[0]) : openPopup(context, {
      title: t('unassignedTitle'), icon: actionIcon('alert', 22),
      draw: ({ leave }) => h('ul', { class: 'unassigned-list' }, own.map((charge) => h('li', {},
        h('button', { type: 'button', class: 'link', onclick: () => { leave(); open(charge); } }, charge.name), charge.amount > 0 && h('span', {}, formatMoney(charge.amount))))),
    })),
  }, actionIcon('alert', 14));
}
