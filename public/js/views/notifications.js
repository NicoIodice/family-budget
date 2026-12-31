// The bell of the header: what the application warns about, the newest first, and what was already read.
import { api } from '../api.js';
import { isRead, maintenanceNotifications } from '../car.js';
import { h } from '../dom.js';
import { formatCount, formatShortDate, t } from '../i18n.js';
import { actionIcon, billIcon } from '../icons.js';
import { openPanel } from '../popups.js';

const PAGE = 10; // how many are shown at a time
let saving = Promise.resolve(); // the marks are saved one after the other, so that the last one stays

/** How far a part is from its limit: "600 km left" or "1,200 km over". */
export const distanceText = (used, limit) => t(used < limit ? 'kmLeft' : 'kmOver', { km: formatCount(Math.abs(limit - used)) });

/** The button of the bell. "data" is what api.car() gives, and open(notification) shows what one is about. */
export function notificationBell(data, { state, open, onerror }) {
  const list = maintenanceNotifications(data);
  const answers = state.config.notifications;
  const badge = h('span', { class: 'bell-count', 'aria-hidden': 'true' });
  const bell = h('button', { type: 'button', class: 'icon-button bell', id: 'notifications', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: () => openPanel(bell, panel(), 'notifications', t('notifications.title')) }, actionIcon('bell', 21), badge);
  const count = () => {
    const unread = list.filter((item) => !isRead(item, answers));
    const text = unread.length ? t('notifications.unread', { count: unread.length }) : t('notifications.title');
    badge.hidden = !unread.length;
    badge.textContent = unread.length > 99 ? '99+' : unread.length || '';
    badge.className = `bell-count ${unread.some(({ level }) => level === 'bad') ? 'bad' : 'warning'}`;
    bell.setAttribute('aria-label', text);
    bell.dataset.tip = text;
    return unread;
  };
  /** Shown at once. When it cannot be saved it goes back. */
  const mark = async (items, read) => {
    const before = items.map(({ id }) => [id, answers[id]]);
    for (const { id } of items) answers[id] = read;
    count();
    try {
      const notifications = Object.fromEntries(items.map(({ id }) => [id, read]));
      const saved = saving.then(() => api.savePreferences({ notifications }));
      saving = saved.catch(() => {});
      await saved;
    } catch (error) {
      for (const [id, value] of before) if (value === undefined) delete answers[id]; else answers[id] = value;
      count();
      onerror(error);
    }
  };

  function panel() {
    const rows = [];
    const row = (item) => {
      const part = t(`parts.${item.part}`);
      const dot = h('span', { class: `unread-dot ${item.level}` });
      const toggle = h('button', { type: 'button', class: 'link', onclick: () => { mark([item], !isRead(item, answers)).then(updateAll); updateAll(); } });
      const element = h('li', { class: 'notification', 'data-notification': item.id },
        h('span', { class: `notification-icon ${item.level}` }, billIcon('maintenance', 20), dot),
        h('div', { class: 'grow' },
          h('button', { type: 'button', class: 'notification-open', onclick: () => { if (!isRead(item, answers)) mark([item], true); open(item); } },
            h('strong', {}, `${part} · ${item.car.name}`),
            h('span', {}, t(item.used >= item.limit ? 'notifications.over' : item.isOver ? 'notifications.wasNear' : 'notifications.near', { km: formatCount(Math.abs(item.limit - item.used)), limit: formatCount(item.limit) })),
            item.changedOn && h('span', { class: 'muted' }, t('notifications.changed', { date: formatShortDate(item.changedOn) }))),
          h('div', { class: 'notification-foot' }, h('span', { class: 'muted' }, formatShortDate(item.date)), toggle)));
      const update = () => {
        const read = isRead(item, answers);
        element.classList.toggle('unread', !read);
        dot.hidden = read;
        toggle.textContent = t(read ? 'notifications.markUnread' : 'notifications.markRead');
        toggle.setAttribute('aria-label', `${toggle.textContent}: ${part} · ${item.car.name}`);
      };
      update();
      return { element, update };
    };
    const all = h('button', { type: 'button', class: 'link', onclick: () => { mark(count(), true).then(updateAll); updateAll(); } }, t('notifications.markAll'));
    const updateAll = () => {
      for (const { update } of rows) update();
      all.hidden = !count().length;
    };
    const items = h('ul', {});
    const more = h('button', { type: 'button', class: 'notification-more', onclick: () => add() }, t('notifications.more'));
    const add = () => {
      const next = list.slice(rows.length, rows.length + PAGE).map(row);
      rows.push(...next);
      items.append(...next.map(({ element }) => element));
      more.hidden = rows.length === list.length;
    };
    add();
    updateAll();
    return h('div', { class: 'notification-list', onscroll: ({ currentTarget: box }) => { if (!more.hidden && box.scrollTop + box.clientHeight > box.scrollHeight - 60) add(); } },
      h('div', { class: 'notification-head' }, h('strong', {}, t('notifications.title')), all),
      list.length ? items : h('p', { class: 'muted' }, t('notifications.none')), more);
  }

  count();
  return bell;
}
