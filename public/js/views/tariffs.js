import { api } from '../api.js';
import { compareAmounts } from '../budget.js';
import { h } from '../dom.js';
import { formatPercent, formatRate, formatShortDate, t } from '../i18n.js';
import { PERCENT_FIELDS, SUPPLIES, priceChange, withPeriods } from '../tariffs.js';
import { dateInput } from '../popups.js';
import { field, itemForm, markSent } from './forms.js';

const value = (name, amount) => (PERCENT_FIELDS.includes(name) && amount !== null ? `${formatRate(amount)}%` : formatRate(amount));

/** How a price changed from the period before. A higher discount is good, a higher price is not. */
function changeBadge(name, now, before) {
  const change = priceChange(now, before);
  if (!change) return null;
  const good = name === 'discount' || name === 'reducedKwh' ? change > 0 : change < 0;
  const status = good ? 'good' : name === 'kwhPerM3' ? 'neutral' : compareAmounts(now, before).status;
  return h('span', { class: `status ${status}` }, formatPercent(change));
}

/** The tariffs of a supply: those of one house, or those for every house. */
function supplyCard(supply, all, houseId, { change }) {
  const of = (house) => all.filter((tariff) => (tariff.houseId ?? null) === house);
  const saved = of(houseId);
  const latest = withPeriods(saved.length ? saved : of(null)).at(-1);
  const { fields, optional } = SUPPLIES[supply];
  const label = (name) => t(`tariffFields.${supply}.${name}`);
  const tariffs = withPeriods(saved).reverse();

  const { form, show } = itemForm({
    id: `tariff-${supply}`,
    addLabel: 'addTariff',
    collapsed: true,
    // A new tariff starts with the latest prices, so only what changed has to be typed.
    build: (tariff) => [
      field(t('validFrom'), dateInput({ type: 'date', name: 'from', required: true, value: tariff?.from })),
      ...fields.map((name) => field(label(name), h('input', {
        type: 'number', name, min: 0, step: 'any', required: !optional.includes(name), value: (tariff ?? latest)?.values[name],
      }))),
    ],
    save: (tariff, { elements }) => change(() => {
      const values = Object.fromEntries(fields.map((name) =>
        [name, elements[name].value === '' ? null : Number(elements[name].value)]));
      const input = { from: elements.from.value, values };
      markSent(form);
      return tariff ? api.updateTariff(supply, tariff.id, input) : api.addTariff(supply, { ...input, houseId });
    }),
    remove: (tariff) => change(() => api.removeTariff(supply, tariff.id)),
  });

  return h('section', { class: 'card', id: `tariffs-${supply}` },
    h('h2', {}, t(`supplies.${supply}`)),
    form,
    tariffs.length === 0
      ? h('p', { class: 'muted' }, t(houseId && latest ? 'usesGeneralTariffs' : 'noTariffs'))
      : h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': t(`supplies.${supply}`) },
        h('table', { class: 'tariffs' },
          h('thead', {}, h('tr', {},
            h('th', { scope: 'col' }, t('price')),
            tariffs.map((tariff) => h('th', { scope: 'col' },
              h('button', { type: 'button', class: 'link', 'data-tip': t('edit'), onclick: () => show(tariff) },
                `${formatShortDate(tariff.from)} – ${tariff.to ? formatShortDate(tariff.to) : t('stillValid')}`))))),
          h('tbody', {}, fields.map((name) => h('tr', {},
            h('th', { scope: 'row' }, label(name)),
            tariffs.map(({ values }, index) => h('td', {},
              changeBadge(name, values[name], tariffs[index + 1]?.values[name]), ' ', value(name, values[name])))))))));
}

export async function tariffsView(context) {
  const { state, showExpenses } = context;
  const { houses } = state.household;
  const tariffs = await api.tariffs();
  const house = houses.length > 1 ? houses.find((item) => item.id === state.tariffHouse)?.id ?? null : null;
  return h('div', {},
    h('div', { class: 'page-head' }, h('h1', {}, t('tabs.tariffs')),
      houses.length > 1 && field(t('house'), h('select', { id: 'tariff-house', onchange: ({ target }) => showExpenses({ tariffHouse: target.value || null }) },
        h('option', { value: '' }, t('everyHouse')), houses.map((item) => h('option', { value: item.id, selected: item.id === house }, item.name))))),
    h('p', { class: 'muted' }, t('tariffsHint')),
    Object.keys(SUPPLIES).map((supply) => supplyCard(supply, tariffs[supply], house, context)));
}
