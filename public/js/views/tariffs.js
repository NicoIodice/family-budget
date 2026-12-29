import { api } from '../api.js';
import { compareAmounts } from '../budget.js';
import { h } from '../dom.js';
import { chosenHouse } from '../household.js';
import { formatPercent, formatRate, formatShortDate, t } from '../i18n.js';
import { PERCENT_FIELDS, SUPPLIES, priceChange, withPeriods } from '../tariffs.js';
import { actionIcon, billIcon } from '../icons.js';
import { dateInput } from '../popups.js';
import { periodSection } from './charges.js';
import { field, itemForm, markSent, section } from './forms.js';
import { related, removedMessage, savedMessage } from './messages.js';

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
function supplyCard(supply, all, houseId, { change, state }) {
  const saved = all.filter((tariff) => (tariff.houseId ?? null) === houseId);
  const latest = withPeriods(saved.length ? saved : all).at(-1);
  const { fields, optional } = SUPPLIES[supply];
  const label = (name) => t(`tariffFields.${supply}.${name}`);
  const tariffs = withPeriods(saved).reverse();

  const houseName = state.household.houses.find(({ id }) => id === houseId)?.name;
  const { form, show, place } = itemForm({
    id: `tariff-${supply}`,
    addLabel: 'addTariff',
    icon: billIcon(supply, 22),
    about: [t(`supplies.${supply}`), houseName].filter(Boolean).join(' · '),
    // A new tariff starts with the latest prices, or those of another house, so only what changed has to be typed.
    build: (tariff) => [
      periodSection(field(t('validFrom'), dateInput({ type: 'date', name: 'from', required: true, value: tariff?.from }))),
      section(t('formSections.prices'), fields.map((name) => field(label(name), h('input', {
        type: 'number', name, min: 0, step: 'any', required: !optional.includes(name), value: (tariff ?? latest)?.values[name],
      }))), { icon: actionIcon('money', 20) }),
    ],
    save: (tariff, { elements }) => change(() => {
      const values = Object.fromEntries(fields.map((name) =>
        [name, elements[name].value === '' ? null : Number(elements[name].value)]));
      const input = { from: elements.from.value, values };
      markSent(form);
      return tariff ? api.updateTariff(supply, tariff.id, input) : api.addTariff(supply, { ...input, houseId });
    }, savedMessage(tariff, 'tariff', t(`supplies.${supply}`), related('house', houseName))),
    remove: (tariff) => change(() => api.removeTariff(supply, tariff.id), removedMessage(t(`supplies.${supply}`))),
  });

  return h('section', { class: 'card', id: `tariffs-${supply}` },
    h('h2', {}, t(`supplies.${supply}`)),
    houseId && place,
    tariffs.length === 0
      ? h('p', { class: 'muted' }, t('noTariffs'))
      : h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': t(`supplies.${supply}`) },
        h('table', { class: 'tariffs' },
          h('thead', {}, h('tr', {},
            h('th', { scope: 'col' }, t('price')),
            tariffs.map((tariff) => {
              const dates = `${formatShortDate(tariff.from)} – ${tariff.to ? formatShortDate(tariff.to) : t('stillValid')}`;
              return h('th', { scope: 'col' }, houseId ? h('button', { type: 'button', class: 'link', 'data-tip': t('edit'), onclick: () => show(tariff) }, dates) : dates);
            }))),
          h('tbody', {}, fields.map((name) => h('tr', {},
            h('th', { scope: 'row' }, label(name)),
            tariffs.map(({ values }, index) => h('td', {},
              changeBadge(name, values[name], tariffs[index + 1]?.values[name]), ' ', value(name, values[name])))))))));
}

export async function tariffsView(context) {
  const { state, show } = context;
  const { houses } = state.household;
  const tariffs = await api.tariffs();
  const house = chosenHouse(houses, state.tariffHouse ?? state.houseId);
  const waiting = Object.values(tariffs).some((list) => list.length > 0);
  return h('div', {},
    h('div', { class: 'page-head' }, h('h1', {}, t('tabs.tariffs')),
      house && field(t('house'), h('select', { id: 'tariff-house', onchange: ({ target }) => show({ tariffHouse: target.value }) },
        houses.map((item) => h('option', { value: item.id, selected: item === house }, item.name))))),
    house ? h('p', { class: 'muted' }, t('tariffsHint'))
      : h('section', { class: 'card', id: 'tariffs-need-house' }, h('h2', {}, t('firstHouse')),
        h('p', { class: 'muted' }, t(waiting ? 'tariffsWaiting' : 'tariffsNeedHouse'), ' ', h('a', { href: '#/profile' }, t('openProfile')))),
    (house || waiting) && Object.keys(SUPPLIES).map((supply) => supplyCard(supply, tariffs[supply], house?.id ?? null, context)));
}
