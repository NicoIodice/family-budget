// The contracts of a property or of a member, who pays each bill, and how much each one has paid. Parts of the profile.
import { api } from '../api.js';
import { parseAmount, sum } from '../budget.js';
import { VEHICLE_COSTS, chargeOn, chargePeriods, chargeTargets, periodsOf, sameShares } from '../charges.js';
import { h } from '../dom.js';
import { CONTRACT_KINDS, FIXED_CONTRACTS, HOUSE_CONTRACTS, covers, energyPartner, placeOf, servicesWithout, slotKey } from '../household.js';
import { formatCount, formatMoney, formatMonth, formatNumber, formatPlain, formatShortDate, t } from '../i18n.js';
import { actionIcon, billIcon, personIcon } from '../icons.js';
import { currentMembers } from '../members.js';
import { comboInput, dateInput } from '../popups.js';
import { button, field, fold, iconButton, info, itemForm, markSent, options, section, star, todo } from './forms.js';
import { related, removedMessage, savedMessage } from './messages.js';
import { pictureOf } from './pictures.js';

/** "since 01/01/2030", "until ...", or both. */
export const period = ({ from, to }) => [from && t('since', { date: formatShortDate(from) }), to && t('until', { date: formatShortDate(to) })].filter(Boolean).join(' ');

export const dateText = (date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
const dayAfter = (date) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
export const nameOf = (members, id) => members.find((member) => member.id === id)?.name ?? '?';
export const percentText = (percent) => `${formatCount(percent)}%`;
export const sharesText = (shares, members) => shares.map(({ memberId, percent }) => (percent === 100 ? nameOf(members, memberId) : `${nameOf(members, memberId)} ${percentText(percent)}`)).join(' · ');

/** Shows a part of the page and marks it for a moment. */
export function goTo(element) {
  for (let part = element.closest('details'); part; part = part.parentElement.closest('details')) part.open = true;
  if (!element.hasAttribute('tabindex')) element.tabIndex = -1;
  // What is taller than the window starts at its title.
  element.scrollIntoView?.({ block: element.getBoundingClientRect().height > window.innerHeight * 0.7 ? 'start' : 'center' });
  element.focus({ preventScroll: true });
  element.classList.remove('found-here');
  element.getBoundingClientRect(); // so that the mark starts again when the same one is chosen twice
  element.classList.add('found-here');
}

/** The picture of a member or, without one, a drawing. */
function personPicture(id, state) {
  const address = pictureOf('members', id, state);
  return h('span', { class: 'person-picture' }, address ? h('img', { src: address, alt: '' }) : personIcon(20));
}
/** Who pays something, only to be seen: the picture and the name of each one. */
export const peopleOf = (shares, state) => h('span', { class: 'people-shown' }, shares.map(({ memberId, percent }) => h('span', { class: 'person-shown' },
  personPicture(memberId, state), h('span', {}, nameOf(state.config.members, memberId), percent < 100 && ` ${percentText(percent)}`))));

const SEVERAL = 'several';
/** One member who pays everything, or several with a percentage each. They are chosen by picture. */
export function payerFields(state, shares, { label = 'whoPays', several = shares?.length > 1, required = true } = {}) {
  const members = currentMembers(state.config.members, shares?.map(({ memberId }) => memberId));
  const percents = h('fieldset', { class: 'shares' }, h('legend', {}, t('percentOfEach')), h('div', { class: 'fields' },
    members.map((member) => field(member.name, h('input', {
      name: `share-${member.id}`, inputmode: 'decimal', autocomplete: 'off', placeholder: '0', value: formatPlain(shares?.find(({ memberId }) => memberId === member.id)?.percent ?? null),
    })))));
  // The list keeps what is chosen, and is not seen: the pictures change it.
  const payer = h('select', { name: 'payer', class: 'behind', required, tabindex: '-1', 'aria-hidden': 'true', onchange: () => update(), onfocus: () => people[0]?.focus() },
    h('option', { value: '' }, t('choose')), options(members.map(({ id }) => id), shares?.length === 1 && !several ? shares[0].memberId : null, (id) => nameOf(members, id)),
    members.length > 1 && h('option', { value: SEVERAL, selected: several }, t('severalPay')));
  const choose = (value) => {
    payer.value = !required && payer.value === value ? '' : value;
    payer.dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  const person = (value, ...content) => h('button', { type: 'button', class: 'person', 'data-person': value, onclick: () => choose(value) }, content);
  const people = members.map(({ id, name }) => person(id, personPicture(id, state), h('span', {}, name)));
  if (members.length > 1) people.push(person(SEVERAL, h('span', { class: 'person-picture' }, actionIcon('share', 20)), h('span', {}, t('several'))));
  const update = () => {
    percents.hidden = payer.value !== SEVERAL;
    for (const item of people) item.setAttribute('aria-pressed', String(item.dataset.person === payer.value));
  };
  update();
  return {
    fields: [h('div', { class: 'field full payer-choice', role: 'group', 'aria-label': t(label) }, h('span', {}, t(label), required && star()), h('div', { class: 'in-charge' }, people), payer), percents],
    /** Shows other shares, such as those of another service. */
    set(next) {
      payer.value = next?.length > 1 ? SEVERAL : next?.[0].memberId ?? '';
      for (const input of percents.querySelectorAll('input')) input.value = formatPlain(next?.find(({ memberId }) => input.name === `share-${memberId}`)?.percent ?? null);
      update();
    },
    isEmpty: () => payer.value === '',
    required,
  };
}

/** Who pays, as a part of a form. The title says what it is, so the fields do not repeat it. */
export const payerSection = (payers, label = 'whoPays') => payers && section(t(label), payers.fields, { icon: actionIcon('share', 20), class: 'who-pays', required: payers.required });
/** The dates of something, as a part of a form, with what explains them. */
export const periodSection = (fields, explanation) => section(t('formSections.period'), fields, { info: explanation, icon: actionIcon('calendar', 20) });

export function readShares({ elements }, members) {
  if (elements.payer.value !== SEVERAL) return [{ memberId: elements.payer.value, percent: 100 }];
  return members.filter(({ id }) => elements[`share-${id}`]).map(({ id }) => ({ memberId: id, percent: parseAmount(elements[`share-${id}`].value) })).filter(({ percent }) => percent);
}
/** The same, when nobody has to be chosen. */
export const chosenShares = (form, members) => (form.elements.payer?.value ? readShares(form, members) : undefined);

/**
 * Who pays an amount or a contract, in its form: chosen at once in a new one, and corrected in one that exists, unless
 * who pays changed after it started. Then each change has its own form.
 */
export function payersFor(target, item, { state, now }, choices) {
  const periods = chargePeriods(state.household.charges, target);
  if (item && periods.some(({ from }) => from > item.from)) return null;
  return payerFields(state, (item ? periods.findLast(({ from }) => from <= item.from) : periods.findLast(({ from }) => from <= dateText(now)) ?? periods.at(-1))?.shares, choices);
}

export const holderSelect = (members, holderId, onchange) => h('select', { name: 'holderId', required: true, onchange },
  !holderId && h('option', { value: '' }, t('choose')), options(currentMembers(members, [holderId]).map(({ id }) => id), holderId, (id) => nameOf(members, id)));

export const providerInput = (catalog, kindOf, value, name = 'provider') => comboInput({ name, required: true, maxlength: 100, value, placeholder: t('typeToSearch') },
  () => catalog.providers.filter((item) => item.kinds.includes(kindOf())).map(({ name, place }) => ({ value: name, detail: place })));

export const contractName = (kind, provider) => `${t(`billKinds.${kind}`)} · ${provider}`;
/** Who was chosen to pay in a form, for the message. Percentages that are still wrong are refused when saving. */
export function namesOfShares(form, members) {
  if (!form.elements.payer?.value) return null;
  try {
    return sharesText(readShares(form, members), members);
  } catch {
    return null;
  }
}

/** What is paid every month, when it is always the same. */
export const amountField = (amount, name = 'amount') =>
  field([t('monthlyAmount'), info(t('amountHint'))], h('input', { name, autocomplete: 'off', inputmode: 'decimal', placeholder: t('optional'), value: amount ? formatNumber(amount) : null }));

/** The contracts of a house that the contract of a member can be related to: one of the same company, or none. */
export function relatedField({ state, now }, linkedTo, onchoose) {
  const { contracts, houses } = state.household;
  const lines = contracts.filter(({ kind, to }) => kind === 'telecom' && (!to || to >= dateText(now)));
  return lines.length > 0 && field(t('relatedTo'), h('select', { name: 'linkedTo', onchange: ({ target }) => {
    const line = lines.find(({ id }) => id === target.value);
    if (line) onchoose(line.provider);
  } }, h('option', { value: '' }, t('notRelated')), options(lines.map(({ id }) => id), linkedTo, (id) => lineName(lines.find((line) => line.id === id), houses))), 'wide');
}
const lineName = (contract, houses) => `${contract.provider} · ${houses.find(({ id }) => id === contract.houseId)?.name ?? ''}`;

/** What each member paid in one charge, in every year. */
function paidIn(charge, years) {
  const totals = {};
  for (const { charges } of years) {
    for (const [id, amount] of Object.entries(charges[charge.id] ?? {})) totals[id] = sum([totals[id] ?? 0, amount]);
  }
  return totals;
}

/**
 * Who pays something now and who paid it before, with how much, and a form for the next change. A vehicle has its own words,
 * and a "chooser" of who is in charge, that comes before the list.
 */
export function payersOf(target, context, periods = chargePeriods(context.state.household.charges, target), {
  label = 'whoPays', created = 'payer', hint = 'payerHint', addLabel = periods.length ? 'changePayer' : 'setPayer', addIcon = 'share', several, chooser, shown = periods,
} = {}) {
  const { state, change, contributions } = context;
  const { members } = state.config;
  const about = targetName(target, context);
  const isMissing = currentCharges(context).some(({ kind, placeId, shares }) => kind === target.kind && placeId === target.placeId && !shares.length);
  const { form, show, place } = itemForm({
    id: `payers-${target.kind}-${target.placeId}`,
    icon: actionIcon('share', 22),
    addLabel, addIcon,
    nameOf: () => t(label),
    about,
    build: (charge) => [
      payerSection(payerFields(state, (charge ?? periods.at(-1))?.shares, { label, ...(!charge && several && { several }) }), label),
      periodSection(field(t('startDate'), dateInput({ type: 'date', name: 'from', required: true, value: charge?.from })), t(hint)),
    ],
    save: (charge, { elements }) => change(() => {
      const input = { ...target, from: elements.from.value || null, shares: readShares(form, members) };
      markSent(form);
      return charge ? api.updateInHousehold('charges', charge.id, input) : api.addToHousehold('charges', input);
    }, savedMessage(charge, created, about, related(label, namesOfShares(form, members)))),
    remove: (charge) => change(() => api.removeFromHousehold('charges', charge.id), removedMessage(`${t(label)} · ${about}`)),
  });
  const isOwner = ({ shares }) => state.household.cars.some(({ id, ownerId }) => id === target.placeId && ownerId === shares[0].memberId);
  const row = (charge) => {
    const paid = Object.entries(paidIn(charge, contributions));
    const amounts = paid.map(([id, amount]) => (paid.length > 1 ? `${nameOf(members, id)} ${formatMoney(amount)}` : formatMoney(amount))).join(' · ');
    return h('li', { 'data-charge': charge.id ?? 'owner' },
      h('span', { class: 'grow' }, peopleOf(charge.shares, state), h('span', { class: 'muted' }, ` ${[!charge.id && isOwner(charge) && `(${t('ownsIt')})`, period(charge)].filter(Boolean).join(' ')}`),
        amounts && h('div', { class: 'muted' }, t('paidSoFar', { amounts }))),
      charge.id && iconButton('edit', 'edit', ({ target: clicked }) => show(charge, clicked.closest('li'))));
  };
  return h('div', { class: 'payers', 'data-payers': slotKey(target.kind, target.placeId) },
    chooser ? [h('h5', {}, t(label)), chooser, place] : h('div', { class: 'payers-head' }, h('h5', {}, t(label)), place),
    isMissing && todo(t('payerMissing')),
    chooser && shown.length > 0 && h('p', { class: 'muted' }, t('inChargeHistory')),
    shown.length > 0 ? h('ul', { class: 'rows' }, shown.toReversed().map(row)) : !chooser && !isMissing && h('p', { class: 'muted' }, t('noPayer')));
}

/** Gives something to pay to other members from a day on. What was before is kept, with its days. */
export function giveCharge(target, periods, { from, shares }) {
  const [last, before] = [periods.at(-1), periods.at(-2)];
  if (!from) throw new Error('invalidDate');
  if (last?.id && from < last.from) throw new Error('chargeBeforeLast');
  if (!last?.id || from > last.from) return api.addToHousehold('charges', { ...target, from, shares });
  // On the same day it is a correction. When it goes back to who was before, nothing changed.
  return before && sameShares(before.shares, shares) ? api.removeFromHousehold('charges', last.id) : api.updateInHousehold('charges', last.id, { ...target, from, shares });
}

/** Who is in charge of the refuels or of the maintenance of a vehicle: every member, with the one of today marked. Another one is chosen with a click. */
export function costPayers(target, context) {
  const { state, change, now } = context;
  const { members } = state.config;
  const car = state.household.cars.find(({ id }) => id === target.placeId);
  const name = targetName(target, context);
  const periods = periodsOf(state.household, target);
  const words = { label: 'inCharge', created: 'inCharge', hint: 'inChargeHint' };
  if (car.endedOn) return payersOf(target, context, periods, { ...words, addLabel: null }); // it is only history

  const today = dateText(now);
  const current = periods.findLast(({ from }) => !from || from <= today);
  /** Asks to confirm, with the day it starts. */
  const { show, place } = itemForm({
    id: `in-charge-${target.kind}-${car.id}`,
    editTitle: 'changeInCharge',
    saveLabel: 'confirmChange',
    nameOf: () => name,
    build: (member) => [
      h('p', { class: 'full' }, h('strong', {}, t('inChargeNow', { member: member.name, name }))),
      field(t('startDate'), dateInput({ type: 'date', name: 'from', required: true, value: today })),
      h('p', { class: 'muted form-hint' }, current && t('inChargeBefore', { names: sharesText(current.shares, members) }), info(t('inChargeHint'))),
    ],
    save: (member, { elements }) => change(() => giveCharge(target, periods, { from: elements.from.value, shares: [{ memberId: member.id, percent: 100 }] }),
      savedMessage(null, 'inCharge', name, related('inCharge', member.name), elements.from.value && related('startDate', formatShortDate(elements.from.value)),
        current && related('beforeInCharge', sharesText(current.shares, members)))),
  });
  const choices = currentMembers(members, current?.shares.map(({ memberId }) => memberId));
  const person = (member) => {
    const percent = current?.shares.find(({ memberId }) => memberId === member.id)?.percent ?? 0;
    return h('button', { type: 'button', class: 'person', 'aria-pressed': String(percent > 0), onclick: () => { if (percent < 100) show(member); } },
      personPicture(member.id, state),
      h('span', {}, member.name, percent > 0 && percent < 100 && ` ${percentText(percent)}`));
  };
  return payersOf(target, context, periods, {
    ...words, addLabel: choices.length > 1 && 'shareCharge', several: true, shown: periods.some(({ id }) => id) ? periods : [],
    chooser: [h('div', { class: 'in-charge', role: 'group', 'aria-label': t('inCharge') }, choices.map(person)), place],
  });
}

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
    const payers = payerFields(state, chargeOn(state.household.charges, target, dateText(now))?.shares);
    const next = h('fieldset', { class: 'next-contract' }, h('div', { class: 'fields' },
      field(t('newProvider'), providerInput(catalog, () => contract.kind), 'wide'),
      FIXED_CONTRACTS.includes(contract.kind) && amountField(null),
      field(t('holder'), holderSelect(members, contract.holderId), 'wide'),
      field(t('startDate'), nextFrom), payers.fields));
    const startsNext = h('input', { type: 'checkbox', name: 'startsNext', checked: Boolean(contract.memberId), onchange: () => update() });
    const monthsOf = (list) => list.map(({ year, month }) => ({ year, text: `${year}-${String(month + 1).padStart(2, '0')}` }))
      .filter(({ text }) => text <= (to.querySelector('input').value || dateText(now)).slice(0, 7) && text <= dateText(now).slice(0, 7));
    const listOf = (key, rows) => rows.length > 0 && h('div', { class: key },
      key === 'billsToPay' ? todo(t(key)) : h('p', {}, t(key)),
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
    icon: actionIcon('calendar', 22),
    build,
    saveLabel: 'endContract',
    editTitle: 'endContract',
    nameOf: (contract) => t(`billKinds.${contract.kind}`),
    about: state.household.houses.find(({ id }) => id === place)?.name,
    save: (contract, { elements }) => change(() => {
      const next = elements.startsNext.checked
        ? { provider: elements.provider.value, amount: parseAmount(elements.amount?.value ?? ''), holderId: elements.holderId.value, from: elements.nextFrom.value || null, to: null, shares: readShares(form, members) } : null;
      const input = { to: elements.to.value || null, next };
      markSent(form);
      return api.endContract(contract.id, input);
    }, [t('contractEndedMessage', { name: contractName(contract.kind, contract.provider) }), ...(elements.startsNext.checked
      ? [t('created.contract', { name: contractName(contract.kind, elements.provider.value) }), related('holder', nameOf(members, elements.holderId.value)), related('whoPays', namesOfShares(form, members))].filter(Boolean) : [])]),
  });
  form = made.form;
  return made;
}

/** The services of a property, each with its drawing. "energy" is two of them in one contract. */
const SERVICES = ['water', 'electricity', 'gas', 'telecom'];

/** A drawing for each service: grey until it has a contract, which a click adds, and then with its colour, which leads to the contract. */
function serviceTiles(houseId, own, add, today) {
  return h('div', { class: 'services', role: 'group', 'aria-label': t('contracts') }, SERVICES.map((service) => {
    const contract = own.find(({ kind, to }) => covers(kind).includes(service) && (!to || to >= today));
    const name = t(`billKinds.${service}`);
    const about = contract ? contractName(contract.kind, contract.provider) : t('defineService', { name });
    return h('button', {
      type: 'button', class: `service-tile service-${service}${contract ? '' : ' missing'}`, 'data-tile': service, 'aria-label': about, 'data-tip': about,
      onclick: () => (contract ? goTo(document.querySelector(`[data-house="${houseId}"] [data-service="${contract.kind}"]`)) : add(service)),
    }, h('span', { class: 'service-icon' }, billIcon(service, 26)), h('span', {}, name));
  }));
}

/**
 * The contracts of a property ({ houseId }), by service, or one line of a member, such as a phone or its insurance:
 * { memberId, kind, id, phone }, without an id when it has no contract yet. Each one says who pays it.
 */
export function contractsOf(place, context, catalog) {
  const { state, change, now } = context;
  const { members } = state.config;
  const { contracts, charges, houses } = state.household;
  const placeId = place.houseId ?? place.id;
  const formId = place.houseId ?? `${place.kind}-${place.id ?? place.memberId}`;
  const own = contracts.filter((contract) => (place.houseId ? contract.houseId === place.houseId : contract.kind === place.kind && contract.memberId && placeOf(contract) === place.id));

  const houseName = houses.find(({ id }) => id === place.houseId)?.name;
  let service = null; // the one of the drawing that was chosen
  /** Electricity and gas can be in one contract, so that is offered too. */
  const kindsToAdd = () => HOUSE_CONTRACTS.filter((item) => covers(item).some((part) => covers(service).includes(part)));
  /** Whether what is in the form joins the electricity or the gas of the same company. */
  const partnerOf = ({ elements }, contract) => (place.houseId ? energyPartner({
    houseId: place.houseId, kind: elements.kind.value, provider: elements.provider.value, to: elements.to?.value || null,
  }, own.filter((other) => other !== contract)) : null);
  const { form, show, place: formPlace } = itemForm({
    id: `contract-${formId}`,
    icon: actionIcon('document', 22),
    nameOf: (contract) => contractName(contract.kind, contract.provider),
    about: houseName,
    addLabel: place.houseId ? 'addContract' : !place.id && 'addInsurance',
    build: (contract) => {
      const payers = contract ? payersFor({ kind: contract.kind, placeId: placeOf(contract) }, contract, context) : payerFields(state, null);
      const sharesNow = () => chargeOn(charges, { kind: kind.value, placeId }, dateText(now))?.shares;
      const kind = place.memberId ? { value: place.kind } : h('select', { name: 'kind', onchange: () => {
        provider.querySelector('input').value = '';
        if (!contract) payers.set(sharesNow());
        showAmount();
      } }, options(contract ? [...new Set([...HOUSE_CONTRACTS, contract.kind])] : kindsToAdd(), contract?.kind ?? service, (item) => t(`billKinds.${item}`)));
      if (!contract) payers.set(sharesNow());
      const provider = providerInput(catalog, () => kind.value, contract?.provider);
      const amount = amountField(contract?.amount);
      const showAmount = () => { amount.hidden = !FIXED_CONTRACTS.includes(kind.value); };
      showAmount();
      const joint = h('p', { class: 'joint full', role: 'status', hidden: true });
      form.oninput = form.onchange = () => {
        const partner = partnerOf(form, contract);
        joint.hidden = !partner;
        joint.textContent = partner ? t('jointEnergy', { name: contractName(partner.kind, partner.provider) }) : '';
      };
      const holder = holderSelect(members, contract?.holderId, ({ target }) => {
        if (payers?.isEmpty()) payers.set([{ memberId: target.value, percent: 100 }]);
      });
      return [
        joint, section(t('formSections.contract'), [place.houseId && field(t('service'), kind, 'wide'),
        place.kind === 'mobile' && field([t('phoneName'), info(t('phoneHint'))], h('input', { name: 'phone', maxlength: 40, autocomplete: 'off', value: contract?.phone, placeholder: t('phoneExample') }), 'wide'),
        field(t('provider'), provider, 'wide'),
        amount,
        place.memberId && relatedField(context, contract?.linkedTo, (name) => { provider.querySelector('input').value = name; }),
        field(t('holder'), holder, 'wide')]),
        payerSection(payers),
        periodSection([field(t('startDate'), dateInput({ type: 'date', name: 'from', required: true, value: contract?.from })),
          (!contract || contract.to) && field(t('endDate'), dateInput({ type: 'date', name: 'to', value: contract?.to }))], t('contractHint')),
      ].flat();
    },
    save: (contract, { elements }) => change(() => {
      const input = {
        houseId: place.houseId, memberId: place.memberId, kind: elements.kind?.value ?? place.kind, provider: elements.provider.value, holderId: elements.holderId.value,
        phone: elements.phone?.value ?? place.phone, amount: FIXED_CONTRACTS.includes(elements.kind?.value ?? place.kind) ? parseAmount(elements.amount.value) : null,
        // A related contract that has ended is not in the list, and stays.
        linkedTo: elements.linkedTo ? elements.linkedTo.value || null : contract?.linkedTo ?? null,
        from: elements.from.value || null, to: elements.to?.value || null, shares: chosenShares(form, members),
      };
      markSent(form);
      return contract ? api.updateInHousehold('contracts', contract.id, input) : api.addToHousehold('contracts', input);
    }, savedMessage(contract, 'contract', contractName(partnerOf(form, contract) ? 'energy' : elements.kind?.value ?? place.kind, elements.provider.value),
      related('house', houseName), related('member', place.memberId && nameOf(members, place.memberId)), related('holder', nameOf(members, elements.holderId.value)),
      related('whoPays', namesOfShares(form, members)), elements.linkedTo?.value && related('relatedTo', elements.linkedTo.selectedOptions[0].textContent))),
    remove: (contract) => change(() => api.removeFromHousehold('contracts', contract.id), removedMessage(contractName(contract.kind, contract.provider))),
  });
  const end = endForm(formId, context, catalog);
  const add = (chosen) => {
    service = chosen;
    show();
  };

  const row = (contract) => {
    const line = contracts.find(({ id }) => id === contract.linkedTo);
    return h('li', { 'data-contract': contract.id },
      h('span', { class: 'grow' }, contract.provider, h('span', { class: 'muted' }, ` ${period(contract)}`),
        contract.amount && h('div', {}, t('amountEachMonth', { amount: formatMoney(contract.amount) })),
        contract.holderId ? h('div', { class: 'muted' }, t('inNameOf', { name: nameOf(members, contract.holderId) })) : (!contract.to || contract.to >= dateText(now)) && todo(t('noHolder')),
        line && h('div', { class: 'muted' }, t('relatedWith', { name: lineName(line, houses) }))),
      h('span', { class: 'actions' },
        iconButton('edit', 'edit', ({ target }) => show(contract, target.closest('li'))),
        (!contract.to || contract.to >= dateText(now)) && h('button', { type: 'button', onclick: ({ target }) => end.show(contract, target.closest('li')) }, t('endContract'))));
  };
  const services = CONTRACT_KINDS.flatMap((kind) => Object.entries(Object.groupBy(own.filter((contract) => contract.kind === kind), placeOf)).map(([id, list]) => ({ kind, id, list })));
  const without = place.houseId ? servicesWithout(now.getFullYear(), { houses: houses.filter(({ id }) => id === placeId), contracts }).filter(({ months }) => months.includes(now.getMonth())) : [];
  return [
    place.houseId && !services.length && h('p', { class: 'muted' }, t('noContracts')),
    without.length > 0 && h('p', { class: 'muted without-contract' }, t('withoutContract', { services: without.map(({ service }) => t(`billKinds.${service}`)).join(', ') })),
    place.houseId && serviceTiles(place.houseId, own, add, dateText(now)),
    services.length > 0
      ? services.map(({ kind, id, list }) => {
        const title = [t(`billKinds.${kind}`), list[0].phone].filter(Boolean).join(' · ');
        const content = [h('ul', { class: 'rows' }, list.toSorted((a, b) => b.from.localeCompare(a.from)).map(row)), payersOf({ kind, placeId: id }, context)];
        if (!place.houseId) return h('div', { class: 'service', 'data-service': kind }, h('h5', {}, title), content);
        const today = dateText(now);
        const isNow = ({ from, to }) => (!from || from <= today) && (!to || to >= today);
        const shares = chargePeriods(state.household.charges, { kind, placeId: id }).find(isNow)?.shares;
        const unpriced = list.some(isNow) && context.withoutTariffs?.find(({ houseId, supply }) => houseId === id && covers(kind).includes(supply));
        return fold(`${kind}-of-${id}`, {
          class: `service-${covers(kind)[0]}`, 'data-service': kind, icon: billIcon(kind, 22), title,
          end: [shares && peopleOf(shares, state), h('span', { class: 'muted' }, list.find(isNow)?.provider ?? t('nobody'))],
        }, unpriced && todo(t('tariffMissing'), { action: button('complete', () => openTariffs(unpriced, context), 'link') }), content, h('button', { type: 'button', onclick: () => add(kind) }, t('anotherContract')));
      })
      : null,
    !place.houseId && formPlace, end.place, // for a property, the drawings open the form
  ];
}

/** Opens the tariffs of a supply of a property. */
export async function openTariffs({ houseId, supply }, { show, openCard }) {
  await show({ tariffHouse: houseId });
  openCard('tariffs', `tariffs-${supply}`);
}

/** The name of what is paid: "Water · House". */
export function targetName({ kind, placeId }, { state }) {
  const { contracts, houses, cars } = state.household;
  if (VEHICLE_COSTS.includes(kind)) return `${t(`billKinds.${kind}`)} · ${cars.find(({ id }) => id === placeId)?.name ?? '?'}`;
  const contract = contracts.findLast((item) => item.kind === kind && item.memberId && placeOf(item) === placeId);
  const place = contract ? [contract.phone, nameOf(state.config.members, contract.memberId)].filter(Boolean).join(' · ') : houses.find(({ id }) => id === placeId)?.name;
  return `${t(`billKinds.${kind}`)} · ${place ?? '?'}`;
}

/** What has to be paid today, and by whom: [{ kind, placeId, name, shares }]. */
export function currentCharges(context) {
  const { state, now } = context;
  const today = dateText(now);
  const isCurrent = ({ from, to }) => (!from || from <= today) && (!to || to >= today);
  return chargeTargets(state.household, isCurrent).map((target) => ({
    ...target, name: targetName(target, context), shares: periodsOf(state.household, target).findLast(({ from }) => !from || from <= today)?.shares ?? [],
  }));
}
