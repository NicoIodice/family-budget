// The contracts of a property or of a member, who pays each bill, and how much each one has paid. Parts of the profile.
import { api } from '../api.js';
import { parseAmount, sum } from '../budget.js';
import { chargeOn, chargePeriods, vehiclePeriods } from '../charges.js';
import { h } from '../dom.js';
import { phoneIcon } from '../icons.js';
import { BILL_KINDS, CONTRACT_KINDS, HOUSE_CONTRACTS, MEMBER_CONTRACTS, phonesOf, placeOf, servicesWithout, slotKey } from '../household.js';
import { formatCount, formatMoney, formatMonth, formatPlain, formatShortDate, t } from '../i18n.js';
import { comboInput, dateInput } from '../popups.js';
import { field, itemForm, markSent, options } from './forms.js';

/** "since 01/01/2030", "until ...", or both. */
export const period = ({ from, to }) => [from && t('since', { date: formatShortDate(from) }), to && t('until', { date: formatShortDate(to) })].filter(Boolean).join(' ');

const dateText = (date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
const dayAfter = (date) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const nameOf = (members, id) => members.find((member) => member.id === id)?.name ?? '?';
const percentText = (percent) => `${formatCount(percent)}%`;
const sharesText = (shares, members) => shares.map(({ memberId, percent }) => (percent === 100 ? nameOf(members, memberId) : `${nameOf(members, memberId)} ${percentText(percent)}`)).join(' · ');

/** Shows a part of the page, opening what it is in, and marks it for a moment. */
export function goTo(element) {
  for (let parent = element.closest('details'); parent; parent = parent.parentElement.closest('details')) parent.open = true;
  if (!element.hasAttribute('tabindex')) element.tabIndex = -1;
  element.scrollIntoView?.({ block: 'center' });
  element.focus({ preventScroll: true });
  element.classList.remove('found-here');
  element.getBoundingClientRect(); // so that the mark starts again when the same one is chosen twice
  element.classList.add('found-here');
}

const SEVERAL = 'several';
/** One member who pays everything, or several with a percentage each. */
function payerFields(members, shares) {
  const percents = h('fieldset', { class: 'shares' }, h('legend', {}, t('percentOfEach')), h('div', { class: 'fields' },
    members.map((member) => field(member.name, h('input', {
      name: `share-${member.id}`, inputmode: 'decimal', autocomplete: 'off', placeholder: '0', value: formatPlain(shares?.find(({ memberId }) => memberId === member.id)?.percent ?? null),
    })))));
  const payer = h('select', { name: 'payer', required: true, onchange: () => update() },
    h('option', { value: '' }, t('choose')), options(members.map(({ id }) => id), shares?.length === 1 ? shares[0].memberId : null, (id) => nameOf(members, id)),
    members.length > 1 && h('option', { value: SEVERAL, selected: shares?.length > 1 }, t('severalPay')));
  const update = () => { percents.hidden = payer.value !== SEVERAL; };
  update();
  return {
    fields: [field(t('whoPays'), payer, 'wide'), percents],
    /** Shows other shares, such as those of another service. */
    set(next) {
      payer.value = next?.length > 1 ? SEVERAL : next?.[0].memberId ?? '';
      for (const input of percents.querySelectorAll('input')) input.value = formatPlain(next?.find(({ memberId }) => input.name === `share-${memberId}`)?.percent ?? null);
      update();
    },
    isEmpty: () => payer.value === '',
  };
}

function readShares({ elements }, members) {
  if (elements.payer.value !== SEVERAL) return [{ memberId: elements.payer.value, percent: 100 }];
  return members.map(({ id }) => ({ memberId: id, percent: parseAmount(elements[`share-${id}`].value) })).filter(({ percent }) => percent);
}

const holderSelect = (members, holderId, onchange) => h('select', { name: 'holderId', required: true, onchange },
  !holderId && h('option', { value: '' }, t('choose')), options(members.map(({ id }) => id), holderId, (id) => nameOf(members, id)));

const providerInput = (catalog, kindOf, value) => comboInput({ name: 'provider', required: true, maxlength: 100, value, placeholder: t('typeToSearch') },
  () => catalog.providers.filter((item) => item.kinds.includes(kindOf())).map(({ name, place }) => ({ value: name, detail: place })));

/** What each member paid in one charge, in every year. */
function paidIn(charge, years) {
  const totals = {};
  for (const { charges } of years) {
    for (const [id, amount] of Object.entries(charges[charge.id] ?? {})) totals[id] = sum([totals[id] ?? 0, amount]);
  }
  return totals;
}

/** Who pays something now and who paid it before, with how much, and a form for the next change. */
export function payersOf(target, { state, change, contributions }, periods = chargePeriods(state.household.charges, target)) {
  const { members } = state.config;
  const { form, show } = itemForm({
    id: `payers-${target.kind}-${target.placeId}`,
    addLabel: periods.length ? 'changePayer' : 'setPayer',
    collapsed: true,
    build: (charge) => [
      ...payerFields(members, (charge ?? periods.at(-1))?.shares).fields,
      field(t('startDate'), dateInput({ type: 'date', name: 'from', required: true, value: charge?.from })),
      h('p', { class: 'muted form-hint' }, t('payerHint')),
    ],
    save: (charge, { elements }) => change(() => {
      const input = { ...target, from: elements.from.value || null, shares: readShares(form, members) };
      markSent(form);
      return charge ? api.updateInHousehold('charges', charge.id, input) : api.addToHousehold('charges', input);
    }),
    remove: (charge) => change(() => api.removeFromHousehold('charges', charge.id)),
  });
  const row = (charge) => {
    const paid = Object.entries(paidIn(charge, contributions));
    const amounts = paid.map(([id, amount]) => (paid.length > 1 ? `${nameOf(members, id)} ${formatMoney(amount)}` : formatMoney(amount))).join(' · ');
    return h('li', { 'data-charge': charge.id ?? 'owner' },
      h('span', { class: 'grow' }, sharesText(charge.shares, members), h('span', { class: 'muted' }, ` ${charge.id ? period(charge) : `(${t('ownsIt')}) ${period(charge)}`}`),
        amounts && h('div', { class: 'muted' }, t('paidSoFar', { amounts }))),
      charge.id && h('button', { type: 'button', onclick: ({ target: clicked }) => show(charge, clicked.closest('li')) }, t('edit')));
  };
  return h('div', { class: 'payers', 'data-payers': slotKey(target.kind, target.placeId) },
    h('h5', {}, t('whoPays')),
    periods.length > 0 ? h('ul', { class: 'rows' }, periods.toReversed().map(row)) : h('p', { class: 'muted' }, t('noPayer')),
    form);
}

export const vehiclePayers = (car, context) =>
  payersOf({ kind: 'vehicle', placeId: car.id }, context, vehiclePeriods(context.state.household.charges, car));

/** The form that ends a contract. It lists the bills to pay first, and can start another contract at once. */
function endForm(place, context, catalog) {
  const { state, change, now, openExpenses } = context;
  const { members } = state.config;
  let form = null;

  const build = (contract) => {
    const target = { kind: contract.kind, placeId: placeOf(contract) };
    let bills = { unpaid: [], empty: [] };
    const notes = h('div', { class: 'pending-bills full', 'aria-live': 'polite' });
    const to = dateInput({ type: 'date', name: 'to', required: true, value: contract.to, onchange: () => update() });
    const nextFrom = dateInput({ type: 'date', name: 'nextFrom', required: true });
    const payers = payerFields(members, chargeOn(state.household.charges, target, dateText(now))?.shares);
    const next = h('fieldset', { class: 'next-contract' }, h('div', { class: 'fields' },
      field(t('newProvider'), providerInput(catalog, () => contract.kind), 'wide'),
      field(t('holder'), holderSelect(members, contract.holderId), 'wide'),
      field(t('startDate'), nextFrom), payers.fields));
    const startsNext = h('input', { type: 'checkbox', name: 'startsNext', onchange: () => update() });
    const monthsOf = (list) => list.map(({ year, month }) => ({ year, text: `${year}-${String(month + 1).padStart(2, '0')}` }))
      .filter(({ text }) => text <= (to.querySelector('input').value || dateText(now)).slice(0, 7) && text <= dateText(now).slice(0, 7));
    const listOf = (key, rows) => rows.length > 0 && h('div', { class: key },
      h('p', {}, t(key)),
      h('ul', {}, rows.map(({ year, text }) => h('li', {}, h('button', { type: 'button', class: 'link', onclick: () => openExpenses(year, slotKey(target.kind, target.placeId)) }, formatMonth(text))))));
    const update = () => {
      const end = to.querySelector('input').value;
      const start = nextFrom.querySelector('input');
      if (end) start.value = dayAfter(end);
      next.hidden = !startsNext.checked;
      next.disabled = next.hidden;
      notes.replaceChildren(...[listOf('billsToPay', monthsOf(bills.unpaid)), listOf('billsWithoutAmount', monthsOf(bills.empty))].filter(Boolean));
    };
    update();
    // Without the list, the server still refuses to end a contract with bills to pay.
    api.pendingBills(contract.id).then((found) => { bills = found; update(); }).catch(() => {});
    return [
      h('p', { class: 'full' }, h('strong', {}, t('endContractOf', { name: contract.provider }))),
      field(t('endDate'), to), notes, h('label', { class: 'full check' }, startsNext, t('startAnother')), next,
    ];
  };

  const made = itemForm({
    id: `end-contract-${place}`,
    build,
    saveLabel: 'endContract',
    collapsed: true,
    save: (contract, { elements }) => change(() => {
      const next = elements.startsNext.checked
        ? { provider: elements.provider.value, holderId: elements.holderId.value, from: elements.nextFrom.value || null, to: null, shares: readShares(form, members) } : null;
      const input = { to: elements.to.value || null, next };
      markSent(form);
      return api.endContract(contract.id, input);
    }),
  });
  form = made.form;
  return made;
}

/** The contracts of a property ({ houseId }) or of a member ({ memberId }), by service, with who pays each one. */
export function contractsOf(place, context, catalog) {
  const { state, change, now } = context;
  const { members } = state.config;
  const { contracts, charges, houses } = state.household;
  const placeId = placeOf(place);
  const kinds = place.houseId ? HOUSE_CONTRACTS : MEMBER_CONTRACTS;
  const own = contracts.filter((contract) => (place.houseId ? contract.houseId === place.houseId : contract.memberId === place.memberId));
  const lines = contracts.filter(({ kind, to }) => kind === 'telecom' && (!to || to >= dateText(now)));
  const lineName = (contract) => `${contract.provider} · ${houses.find(({ id }) => id === contract.houseId)?.name ?? ''}`;

  const { form, show } = itemForm({
    id: `contract-${placeId}`,
    addLabel: place.houseId ? 'addContract' : 'addMemberContract',
    collapsed: true,
    build: (contract) => {
      const payers = contract ? null : payerFields(members, null);
      const sharesNow = () => chargeOn(charges, { kind: kind.value, placeId }, dateText(now))?.shares;
      const kind = h('select', { name: 'kind', onchange: () => {
        provider.querySelector('input').value = '';
        payers?.set(sharesNow());
      } }, options([...new Set([...kinds, contract?.kind].filter(Boolean))], contract?.kind, (item) => t(`billKinds.${item}`)));
      payers?.set(sharesNow());
      const provider = providerInput(catalog, () => kind.value, contract?.provider);
      const holder = holderSelect(members, contract?.holderId, ({ target }) => {
        if (payers?.isEmpty()) payers.set([{ memberId: target.value, percent: 100 }]);
      });
      // A related contract is always of the same company.
      const related = place.memberId && lines.length > 0 && h('select', { name: 'linkedTo', onchange: ({ target }) => {
        const line = lines.find(({ id }) => id === target.value);
        if (line) provider.querySelector('input').value = line.provider;
      } }, h('option', { value: '' }, t('notRelated')), options(lines.map(({ id }) => id), contract?.linkedTo, (id) => lineName(lines.find((line) => line.id === id))));
      return [
        field(t('service'), kind, 'wide'),
        place.memberId && field(t('phoneName'), h('input', { name: 'phone', maxlength: 40, autocomplete: 'off', value: contract?.phone, placeholder: t('phoneExample') }), 'wide'),
        field(t('provider'), provider, 'wide'),
        related && field(t('relatedTo'), related, 'wide'),
        field(t('holder'), holder, 'wide'), payers?.fields,
        field(t('startDate'), dateInput({ type: 'date', name: 'from', required: true, value: contract?.from })),
        (!contract || contract.to) && field(t('endDate'), dateInput({ type: 'date', name: 'to', value: contract?.to })),
        h('p', { class: 'muted form-hint' }, place.memberId ? `${t('phoneHint')} ${t('contractHint')}` : t('contractHint')),
      ].flat();
    },
    save: (contract, { elements }) => change(() => {
      const input = {
        ...place, kind: elements.kind.value, provider: elements.provider.value, holderId: elements.holderId.value, phone: elements.phone?.value,
        // A related contract that has ended is not in the list, and stays.
        linkedTo: elements.linkedTo ? elements.linkedTo.value || null : contract?.linkedTo ?? null,
        from: elements.from.value || null, to: elements.to?.value || null, ...(!contract && { shares: readShares(form, members) }),
      };
      markSent(form);
      return contract ? api.updateInHousehold('contracts', contract.id, input) : api.addToHousehold('contracts', input);
    }),
    remove: (contract) => change(() => api.removeFromHousehold('contracts', contract.id)),
  });
  const end = endForm(placeId, context, catalog);

  const row = (contract) => {
    const line = contracts.find(({ id }) => id === contract.linkedTo);
    return h('li', { 'data-contract': contract.id },
      h('span', { class: 'grow' }, contract.provider, h('span', { class: 'muted' }, ` ${period(contract)}`),
        h('div', { class: contract.holderId ? 'muted' : 'holder-missing' }, contract.holderId ? t('inNameOf', { name: nameOf(members, contract.holderId) }) : t('noHolder')),
        line && h('div', { class: 'muted' }, t('relatedWith', { name: lineName(line) }))),
      h('span', { class: 'actions' },
        h('button', { type: 'button', onclick: ({ target }) => show(contract, target.closest('li')) }, t('edit')),
        (!contract.to || contract.to >= dateText(now)) && h('button', { type: 'button', onclick: ({ target }) => end.show(contract, target.closest('li')) }, t('endContract'))));
  };
  // A member can have several phones, each with its own bills.
  const services = CONTRACT_KINDS.flatMap((kind) => Object.entries(Object.groupBy(own.filter((contract) => contract.kind === kind), placeOf)).map(([id, list]) => ({ kind, id, list })));
  const without = place.houseId ? servicesWithout(now.getFullYear(), { houses: houses.filter(({ id }) => id === placeId), contracts }).filter(({ months }) => months.includes(now.getMonth())) : [];
  return [
    services.length > 0
      ? services.map(({ kind, id, list }) => h('div', { class: 'service', 'data-service': kind },
        h('h5', {}, [t(`billKinds.${kind}`), list[0].phone].filter(Boolean).join(' · ')),
        h('ul', { class: 'rows' }, list.toSorted((a, b) => b.from.localeCompare(a.from)).map(row)),
        payersOf({ kind, placeId: id }, context)))
      : place.houseId && h('p', { class: 'muted' }, t('noContracts')),
    without.length > 0 && h('p', { class: 'muted without-contract' }, t('withoutContract', { services: without.map(({ service }) => t(`billKinds.${service}`)).join(', ') })),
    form, end.form,
  ];
}

/** The name of what is paid: "Water · House". */
function targetName({ kind, placeId }, { state }) {
  const { contracts, houses, cars } = state.household;
  if (kind === 'vehicle') return cars.find(({ id }) => id === placeId)?.name ?? '?';
  const contract = contracts.findLast((item) => item.kind === kind && item.memberId && placeOf(item) === placeId);
  const place = contract ? [contract.phone, nameOf(state.config.members, contract.memberId)].filter(Boolean).join(' · ') : houses.find(({ id }) => id === placeId)?.name;
  return `${t(`billKinds.${kind}`)} · ${place ?? '?'}`;
}

/** What has to be paid today, and by whom: [{ kind, placeId, name, shares }]. */
function currentCharges(context) {
  const { state, now } = context;
  const { contracts, charges, houses, cars } = state.household;
  const today = dateText(now);
  const isCurrent = ({ from, to }) => (!from || from <= today) && (!to || to >= today);
  const targets = [
    ...contracts.filter(isCurrent).map((contract) => ({ kind: contract.kind, placeId: placeOf(contract) })),
    ...houses.filter(isCurrent).flatMap((house) => [house.ownership === 'rented' && 'rent', house.paysCondominium && 'condominium'].filter(Boolean).map((kind) => ({ kind, placeId: house.id }))),
  ];
  return [
    ...targets.map((target) => ({ ...target, name: targetName(target, context), shares: chargeOn(charges, target, today)?.shares ?? [] })),
    ...cars.filter(({ endedOn }) => !endedOn || endedOn >= today).map((car) => ({ kind: 'vehicle', placeId: car.id, name: car.name, shares: vehiclePeriods(charges, car).findLast(({ from }) => !from || from <= today)?.shares ?? [] })),
  ];
}

/** Under the members: what nobody was chosen to pay, with what it cost this year. Each one opens where it is chosen. */
export function unassignedNote(context) {
  const { now, contributions, openExpenses } = context;
  const year = now.getFullYear();
  const { missing, unassigned } = contributions.find((item) => item.year === year) ?? { missing: {}, unassigned: 0 };
  const targets = new Map(currentCharges(context).filter(({ shares }) => !shares.length).map(({ kind, placeId }) => [slotKey(kind, placeId), { kind, placeId }]));
  for (const key of Object.keys(missing)) {
    const kind = [...BILL_KINDS, 'vehicle'].find((name) => key.startsWith(`${name}-`));
    targets.set(key, kind ? { kind, placeId: key.slice(kind.length + 1) } : null); // food has no place
  }
  if (!targets.size) return null;
  const show = (key) => {
    const payers = [...document.querySelectorAll('[data-payers]')].find((element) => element.dataset.payers === key);
    if (payers) goTo(payers);
    else openExpenses(year, key);
  };
  return h('div', { class: 'unassigned' },
    h('p', {}, unassigned ? t('unassignedAmount', { amount: formatMoney(unassigned), year }) : t('unassignedNow')),
    h('ul', {}, [...targets].map(([key, target]) => h('li', {},
      h('button', { type: 'button', class: 'link', onclick: () => show(key) }, target ? targetName(target, context) : t('expenseTables.food')),
      missing[key] > 0 && ` ${formatMoney(missing[key])}`))));
}

/** The phones of a member, as badges. The drawing of one that is insured has a plus. */
export function phoneBadges(member, { state, now }) {
  const { contracts, charges } = state.household;
  const today = dateText(now);
  return phonesOf(contracts, member.id, today).map(({ contract, insurance }) => {
    const shares = chargeOn(charges, { kind: 'mobile', placeId: placeOf(contract) }, today)?.shares;
    const name = contract.phone || t('billKinds.mobile');
    const about = [contract.provider, shares && t('paidByNames', { names: sharesText(shares, state.config.members) }), insurance && t('insuredBy', { name: insurance.provider })].filter(Boolean).join(' · ');
    return h('button', {
      type: 'button', class: 'badge link-badge phone-badge', 'aria-label': `${t('seePhone', { name })}: ${about}`, 'data-tip': about,
      onclick: () => goTo(document.querySelector(`[data-contract="${contract.id}"]`).closest('.service')),
    }, phoneIcon(Boolean(insurance), 18), name);
  });
}

const opened = new Set(); // the members whose contracts are open, so that they stay open after a change

/** In the row of a member: what they are in charge of now, their part of this year, and their own contracts, such as phones. */
export function memberCharges(member, context, catalog) {
  const { state, now, contributions } = context;
  const year = now.getFullYear();
  const names = currentCharges(context).flatMap(({ name, shares }) => shares.filter(({ memberId }) => memberId === member.id)
    .map(({ percent }) => (percent === 100 ? name : `${name} (${percentText(percent)})`)));
  const { members, unassigned, total } = contributions.find((item) => item.year === year) ?? { members: {}, unassigned: 0, total: 0 };
  const [amount, assigned] = [members[member.id] ?? 0, sum([total, -unassigned])];
  const contracts = state.household.contracts.filter(({ memberId }) => memberId === member.id);
  return h('details', {
    class: 'member-charges', open: opened.has(member.id), 'data-contracts-of': member.id,
    ontoggle: ({ target }) => { if (target.matches('.member-charges')) opened[target.open ? 'add' : 'delete'](member.id); },
  },
  h('summary', {}, t('charges'), amount > 0 && h('span', { class: 'muted' }, ` · ${t('partOfYear', { amount: formatMoney(amount), year, part: percentText(Math.round((amount / assigned) * 1000) / 10) })}`)),
  names.length > 0 && h('ul', { class: 'charge-names' }, names.map((name) => h('li', {}, name))),
  contracts.length > 0 && h('h4', {}, t('contracts')),
  contractsOf({ memberId: member.id }, context, catalog));
}
