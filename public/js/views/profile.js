// Who the family is and what it has: members, properties and vehicles, each in a card of its own.
import { api } from '../api.js';
import { h } from '../dom.js';
import { missingTariffs } from '../household.js';
import { t } from '../i18n.js';
import { dateText } from './charges.js';
import { housesCard } from './houses.js';
import { membersCard } from './members.js';
import { carsCard } from './vehicles.js';

export async function profileView(shared) {
  const [catalog, districts, contributions, tariffs] = await Promise.all([api.catalog(), api.places(), api.contributions(), api.tariffs()]);
  const withoutTariffs = missingTariffs({ ...shared.state.household, tariffs }, dateText(shared.now));
  const context = { ...shared, contributions, withoutTariffs };
  return h('div', { class: 'narrow' },
    h('h1', {}, t('tabs.profile')),
    membersCard(context, catalog),
    housesCard(context, catalog, districts),
    carsCard(context, catalog));
}
