// The prices in force of water, electricity and gas in each property. Those of before are in the history of each supply.
import { api } from '../api.js';
import { compareAmounts } from '../budget.js';
import { h } from '../dom.js';
import { chosenHouse, missingTariffs, supplierOf } from '../household.js';
import { formatPercent, formatRate, formatShortDate, t } from '../i18n.js';
import { PERCENT_FIELDS, SUPPLIES, priceChange, tariffOn, withPeriods } from '../tariffs.js';
import { actionIcon, billIcon } from '../icons.js';
import { dateInput } from '../popups.js';
import { dateText, periodSection, providerInput } from './charges.js';
import { button, field, heading, iconButton, itemForm, markSent, section, todo } from './forms.js';
import { related, removedMessage, savedMessage } from './messages.js';
import { openFrame } from './popup.js';

const value = (name, amount) => (PERCENT_FIELDS.includes(name) && amount !== null ? `${formatRate(amount)}%` : formatRate(amount));

/** How a price changed from the period before. A higher discount is good, a higher price is not. */
function changeBadge(name, now, before) {
  const change = priceChange(now, before);
  if (!change) return null;
  const good = name === 'discount' || name === 'reducedKwh' ? change > 0 : change < 0;
  const status = good ? 'good' : name === 'kwhPerM3' ? 'neutral' : compareAmounts(now, before).status;
  return h('span', { class: `status ${status}` }, formatPercent(change));
}

/** The tariffs of a supply in one house. Without a house, those that wait for the first one can only be read. */
function supplyCard(supply, all, houseId, isMissing, { change, state, now, catalog }) {
  const saved = all.filter((tariff) => (tariff.houseId ?? null) === houseId);
  const latest = withPeriods(saved.length ? saved : all).at(-1);
  const { fields, optional } = SUPPLIES[supply];
  const label = (name) => t(`tariffFields.${supply}.${name}`);

  const supplier = supplierOf(state.household.contracts, houseId, supply, dateText(now));
  const houseName = state.household.houses.find(({ id }) => id === houseId)?.name;
  const about = [t(`supplies.${supply}`), houseName].filter(Boolean).join(' · ');
  const { form, show, place } = itemForm({
    id: `tariff-${supply}`,
    addLabel: 'addTariff',
    icon: billIcon(supply, 22),
    about,
    // A new tariff starts with the latest prices, or those of another house, so only what changed has to be typed.
    build: (tariff) => [
      section(t('provider'), field(t('provider'), providerInput(catalog, () => supply, tariff ? tariff.provider ?? supplier : supplier ?? latest?.provider), 'wide'), { icon: billIcon(supply, 20) }),
      periodSection(field(t('validFrom'), dateInput({ type: 'date', name: 'from', required: true, value: tariff?.from }))),
      section(t('formSections.prices'), fields.map((name) => field(label(name), h('input', {
        type: 'number', name, min: 0, step: 'any', required: !optional.includes(name), value: (tariff ?? latest)?.values[name],
      }))), { icon: actionIcon('money', 20) }),
    ],
    save: (tariff, { elements }) => change(() => {
      const values = Object.fromEntries(fields.map((name) =>
        [name, elements[name].value === '' ? null : Number(elements[name].value)]));
      const input = { from: elements.from.value, provider: elements.provider.value, values };
      markSent(form);
      return tariff ? api.updateTariff(supply, tariff.id, input) : api.addTariff(supply, { ...input, houseId });
    }, savedMessage(tariff, 'tariff', t(`supplies.${supply}`), related('house', houseName))),
    remove: (tariff) => change(() => api.removeTariff(supply, tariff.id), removedMessage(t(`supplies.${supply}`))),
  });

  const name = t(`supplies.${supply}`);
  const sorted = withPeriods(saved);
  const current = tariffOn(sorted, dateText(now));
  const next = sorted[sorted.indexOf(current) + 1];
  const dates = ({ from, to }) => `${formatShortDate(from)} – ${to ? formatShortDate(to) : t('stillValid')}`;
  /** A column for each tariff, where a click in its dates edits it. The change is from the tariff before. */
  const table = (shown, { withChanges, onedit = show }) => h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': name },
    h('table', { class: 'tariffs' },
      h('thead', {}, h('tr', {},
        h('th', { scope: 'col' }, t('price')),
        shown.map((tariff) => h('th', { scope: 'col' },
          houseId ? h('button', { type: 'button', class: 'link', 'data-tip': t('edit'), onclick: () => onedit(tariff) }, dates(tariff)) : dates(tariff),
          shown.length > 1 && h('span', { class: 'of-company' }, tariff.provider ?? '–'))))),
      h('tbody', {}, fields.map((item) => h('tr', {},
        h('th', { scope: 'row' }, label(item)),
        shown.map((tariff) => h('td', {},
          withChanges && changeBadge(item, tariff.values[item], sorted[sorted.indexOf(tariff) - 1]?.values[item]), ' ', value(item, tariff.values[item]))))))));

  const openHistory = () => {
    const { body, close } = openFrame({ id: 'tariff-history', title: t('tariffHistory'), about, icon: actionIcon('history', 22), size: 'wide' });
    body.append(table(sorted.toReversed(), { withChanges: true, onedit: (tariff) => { close(); show(tariff); } }));
  };

  return h('section', { class: 'card', id: `tariffs-${supply}` },
    h('div', { class: 'page-head' }, h('h2', { class: 'grow' }, name, current?.provider && h('span', { class: 'of-company' }, current.provider)),
      sorted.length > 1 && iconButton('history', 'tariffHistory', openHistory)),
    isMissing && todo(saved.length ? t('tariffMissingOf', { name: supplier }) : t('tariffMissing')),
    houseId && current && !current.provider && todo(t('tariffCompanyMissing'), { action: button('complete', () => show(current), 'link') }),
    houseId && place,
    current
      ? [table([current], { withChanges: state.tariffChanges }),
        next && h('p', { class: 'muted' }, t('nextTariff', { date: formatShortDate(next.from) }))]
      : !isMissing && h('p', { class: 'muted' }, t('noTariffs')));
}

export async function tariffsView(context) {
  const { state, show } = context;
  const { houses } = state.household;
  const [tariffs, catalog] = await Promise.all([api.tariffs(), api.catalog()]);
  const house = chosenHouse(houses, state.tariffHouse ?? state.houseId);
  const missing = missingTariffs({ ...state.household, tariffs }, dateText(context.now)).filter(({ houseId }) => houseId === house?.id).map(({ supply }) => supply);
  const waiting = Object.values(tariffs).some((list) => list.length > 0);
  return h('div', {},
    h('div', { class: 'page-head' }, heading('h1', t('tabs.tariffs'), { info: house && t('tariffsHint') }),
      house && field(t('house'), h('select', { id: 'tariff-house', onchange: ({ target }) => show({ tariffHouse: target.value }) },
        houses.map((item) => h('option', { value: item.id, selected: item === house }, item.name))))),
    !house && h('section', { class: 'card', id: 'tariffs-need-house' }, h('h2', {}, t('firstHouse')),
        h('p', { class: 'muted' }, t(waiting ? 'tariffsWaiting' : 'tariffsNeedHouse'), ' ', h('a', { href: '#/profile' }, t('openProfile')))),
    (house || waiting) && h('label', { class: 'switch' },
      h('input', { type: 'checkbox', id: 'tariff-changes', role: 'switch', checked: state.tariffChanges, onchange: ({ target }) => show({ tariffChanges: target.checked }) }),
      t('tariffChanges')),
    (house || waiting) && h('div', { class: 'tariff-cards' }, Object.keys(SUPPLIES).map((supply) => supplyCard(supply, tariffs[supply], house?.id ?? null, missing.includes(supply), { ...context, catalog }))));
}
