// What each member is in charge of, as small cards in their row, with a popup to add a charge and another for each phone.
import { api } from '../api.js';
import { parseAmount, sum } from '../budget.js';
import { CHARGE_KINDS, VEHICLE_COSTS, chargeOn, periodsOf } from '../charges.js';
import { h } from '../dom.js';
import { amountNow, phoneLines, placeOf, slotKey } from '../household.js';
import { formatMoney, formatShortDate, t } from '../i18n.js';
import { billIcon, phoneIcon } from '../icons.js';
import { dateInput } from '../popups.js';
import {
  amountField, contractName, contractsOf, costPayers, currentCharges, dateText, giveCharge, goTo, holderSelect, nameOf, namesOfShares, payerFields, percentText, providerInput, readShares, relatedField, sharesText, targetName,
} from './charges.js';
import { condominiumFields, openCondominium } from './condominium.js';
import { related, savedMessage } from './messages.js';
import { field, itemForm, markSent, openPopup, options } from './forms.js';

/** A small square card with a drawing. What it is appears as a hint, and is read aloud. */
export const tile = ({ className, about, icon, onclick }) =>
  h('button', { type: 'button', class: `mini ${className}`, 'aria-label': about, 'data-tip': about, onclick }, icon);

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
      field(t('phoneName'), h('input', { name: 'phone', maxlength: 40, autocomplete: 'off', placeholder: t('phoneExample') }), 'wide'),
      field(t('provider'), provider, 'wide'),
      amountField(null),
      field(t('contractDate'), dateInput({ type: 'date', name: 'from', required: true })),
      relatedField(context, null, (name) => { provider.querySelector('input').value = name; }),
      field(t('holder'), holderSelect(members, member.id), 'wide'),
      payerFields(context.state, [{ memberId: member.id, percent: 100 }]).fields,
      h('label', { class: 'full check' }, isInsured, t('hasInsurance')), insurance,
      h('p', { class: 'muted full' }, `${t('phoneHint')} ${t('amountHint')}`),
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
    before.textContent = `${shares.length ? t('paysNow', { names: sharesText(shares, members) }) : t('noPayer')} ${t('takeOverHint')}`;
  };
  update();
  return {
    fields: [
      choose && field(t('whatToPay'), select, 'wide'),
      payerFields(context.state, [{ memberId: member.id, percent: 100 }]).fields,
      field(t('startDate'), dateInput({ type: 'date', name: 'from', required: true, value: dateText(now) })), before,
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

/** The properties whose condominium a member can start to pay: those that have none yet, or that someone else pays too. */
function condominiumHouses(others, { state, now }) {
  const { houses, amounts } = state.household;
  const isOther = (house) => others.some(({ kind, placeId }) => kind === 'condominium' && placeId === house.id);
  return houses.filter((house) => (!house.to || house.to >= dateText(now)) && (isOther(house) || !house.paysCondominium || !amountNow(amounts, house.id, 'condominium', dateText(now))));
}

/** The condominium of a property: how much it is and since when, when that is not known yet, or only who pays it from a day on. */
function condominiumCharge(houses, others, member, context) {
  const { household } = context.state;
  let part = null;
  const fields = h('div', { class: 'fields full' });
  /** The property then pays the condominium too. */
  const define = (house) => {
    const condominium = condominiumFields(house, context, { shares: [{ memberId: member.id, percent: 100 }], required: true });
    return {
      fields: [condominium.fields],
      save: (form) => api.updateInHousehold('houses', house.id, { ...house, paysCondominium: true, condominium: condominium.read(form) }),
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
  const select = h('select', { name: 'houseId', onchange: update }, options(houses.map(({ id }) => id), null, (id) => houses.find((house) => house.id === id).name));
  update();
  return { fields: [field(t('house'), select, 'wide'), fields], save: (form) => part.save(form), message: (form) => part.message(form) };
}

const NEW_PHONE = 'new-phone';
/** Adds a charge to a member: a new phone, or anything of the family that they do not pay alone yet. */
export function openNewCharge(member, context, catalog) {
  const others = currentCharges(context).filter(({ shares }) => !(shares.length === 1 && shares[0].memberId === member.id));
  const houses = condominiumHouses(others, context);
  const kinds = CHARGE_KINDS.filter((kind) => (kind === 'condominium' ? houses.length > 0 : others.some((target) => target.kind === kind)));
  const partOf = (kind) => {
    if (kind === NEW_PHONE) return newPhone(member, context, catalog);
    if (kind === 'condominium') return condominiumCharge(houses, others, member, context);
    return takeOver(others.filter((target) => target.kind === kind), member, context);
  };
  openPopup(context, {
    title: t('newChargeOf', { name: member.name }),
    draw: ({ change }) => {
      let part = null;
      const { place } = itemForm({
        id: 'charge',
        addLabel: 'addCharge',
        alwaysOpen: true,
        build: () => {
          const fields = h('div', { class: 'fields full' });
          const show = (kind) => {
            part = partOf(kind);
            fields.replaceChildren(...part.fields.flat().filter(Boolean));
          };
          show(NEW_PHONE);
          return [
            field(t('chargeKind'), h('select', { name: 'kind', onchange: ({ target }) => show(target.value) },
              h('option', { value: NEW_PHONE }, t('newPhone')), options(kinds, null, (kind) => t(`billKinds.${kind}`))), 'wide'),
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
    about: member.name,
    draw: (inside) => parts.map(({ kind, id, phone }) => contractsOf({ memberId: member.id, kind, id, phone }, inside, catalog)),
  });
}

/** Opens where something is paid by someone: the popup of a phone, of a condominium or of a cost of a vehicle, or the part of a property. */
export function openTarget({ kind, placeId }, context, catalog) {
  if (VEHICLE_COSTS.includes(kind)) {
    openPopup(context, { title: targetName({ kind, placeId }, context), draw: (inside) => costPayers({ kind, placeId }, inside) });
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
    icon: line.kind === 'mobile' ? phoneIcon(isInsured, 24) : billIcon(line.kind, 24), onclick: () => openLine(member, line, context, catalog),
  });
}

/** What a member is in charge of now: their phones, and the bills and the costs of vehicles they pay. */
export function chargeTiles(member, context, catalog) {
  const { household } = context.state;
  const { phones, others } = phoneLines(household.contracts, member.id, dateText(context.now));
  const lines = [...phones, ...others].toSorted((a, b) => a.ended - b.ended);
  const shown = new Set(lines.flatMap((line) => [line, line.insurance]).filter(Boolean).map(({ kind, id }) => slotKey(kind, id)));
  const paid = currentCharges(context).flatMap((target) => target.shares.filter(({ memberId }) => memberId === member.id).map(({ percent }) => ({ ...target, percent })))
    .filter((target) => !shown.has(slotKey(target.kind, target.placeId)));
  return [
    ...lines.map((line) => lineTile(line, member, context, catalog)),
    ...paid.map((target) => {
      const about = [target.name, target.percent < 100 && t('paysPart', { percent: percentText(target.percent) })].filter(Boolean).join(' · ');
      return tile({ className: 'charge-tile', about, icon: billIcon(target.kind, 24), onclick: () => openTarget(target, context, catalog) });
    }),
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

/** Under the members: what nobody was chosen to pay, with what it cost this year. Each one opens where it is chosen. */
export function unassignedNote(context, catalog) {
  const { now, contributions, openExpenses } = context;
  const year = now.getFullYear();
  const { missing, unassigned } = contributions.find((item) => item.year === year) ?? { missing: {}, unassigned: 0 };
  const targets = new Map(currentCharges(context).filter(({ shares }) => !shares.length).map(({ kind, placeId }) => [slotKey(kind, placeId), { kind, placeId }]));
  for (const key of Object.keys(missing)) {
    const kind = CHARGE_KINDS.find((name) => key.startsWith(`${name}-`));
    targets.set(key, kind ? { kind, placeId: key.slice(kind.length + 1) } : null); // food has no place
  }
  if (!targets.size) return null;
  return h('div', { class: 'unassigned' },
    h('p', {}, unassigned ? t('unassignedAmount', { amount: formatMoney(unassigned), year }) : t('unassignedNow')),
    h('ul', {}, [...targets].map(([key, target]) => h('li', {},
      h('button', { type: 'button', class: 'link', onclick: () => { if (!target || !openTarget(target, context, catalog)) openExpenses(year, key); } },
        target ? targetName(target, context) : t('expenseTables.food')),
      missing[key] > 0 && ` ${formatMoney(missing[key])}`))));
}
