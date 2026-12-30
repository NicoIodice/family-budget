// The vacations of a member: a calendar of the year where the days are marked, and what they take from the meal allowance.
import { api } from '../api.js';
import { MONTHS } from '../budget.js';
import { h } from '../dom.js';
import { formatCount, formatShortDate, monthName, t, weekdayName } from '../i18n.js';
import { daysAway, holidaysOf, isWeekday, mealDays, periodsOf, salaryIn, salaryPeriods } from '../work.js';
import { iconButton, info, itemForm, markSent } from './forms.js';
import { related, savedMessage } from './messages.js';

const pad = (number) => String(number).padStart(2, '0');

/** The twelve months of a year, where the days of work can be marked with a click or, with a mouse, by dragging. Weekends and holidays are only shown. */
function yearCalendar(year, rules, marked) {
  const chosen = new Set(marked);
  const holidays = new Map(holidaysOf(year, rules).map(({ date, name }) => [date, t(`holidays.${name}`)]));
  const count = h('p', { class: 'full', role: 'status' });
  // It tells the form that something changed.
  const days = h('input', { type: 'hidden', name: 'days' });
  let first = null; // the day where the mouse was pressed, and what was marked then
  let before = null;
  let isDragged = false;
  const tell = () => {
    count.replaceChildren(h('strong', {}, t('vacationDays', { days: formatCount(chosen.size) })));
    days.value = [...chosen].join(' ');
  };
  const mark = (button, isOn) => {
    chosen[isOn ? 'add' : 'delete'](button.dataset.day);
    button.setAttribute('aria-pressed', String(isOn));
    tell();
    days.dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  const isOn = (button) => button.getAttribute('aria-pressed') === 'true';
  // Every day from the first one to the last gets what the first one gets, even those that a quick mouse jumps over.
  const dragTo = (last) => {
    const [from, to] = [first.dataset.day, last.dataset.day].sort();
    for (const button of calendar.querySelectorAll('[data-day]')) {
      const { day } = button.dataset;
      const should = day >= from && day <= to ? !before.has(first.dataset.day) : before.has(day);
      if (isOn(button) !== should) mark(button, should);
    }
  };
  const calendar = h('div', {
    class: 'year-calendar full',
    onclick: ({ target }) => {
      const button = target.closest('[data-day]');
      if (button && !isDragged) mark(button, !isOn(button));
      [first, isDragged] = [null, false];
    },
    onpointerdown: ({ target, pointerType, button }) => {
      [first, before, isDragged] = [pointerType === 'mouse' && button === 0 ? target.closest('[data-day]') : null, new Set(chosen), false];
    },
    onpointerover: ({ target, buttons }) => {
      if (buttons !== 1) first = null; // it was left outside
      const button = target.closest('[data-day]');
      if (!first || !button || (!isDragged && button === first)) return;
      isDragged = true;
      dragTo(button);
    },
  }, MONTHS.map((_, month) => {
    const start = `${year}-${pad(month + 1)}`;
    const dates = Array.from({ length: new Date(Date.UTC(year, month + 1, 0)).getUTCDate() }, (__, index) => `${start}-${pad(index + 1)}`);
    const blanks = (new Date(`${start}-01T00:00:00Z`).getUTCDay() + 6) % 7; // weeks start on Monday
    const ofMonth = dates.filter((date) => holidays.has(date));
    return h('div', { class: 'month', role: 'group', 'aria-label': monthName(month, 'long') },
      h('h6', {}, monthName(month, 'long')),
      h('div', { class: 'calendar-days' },
        Array.from({ length: 7 }, (__, index) => h('span', {}, weekdayName(index))),
        Array.from({ length: blanks }, () => h('i')),
        dates.map((date, index) => {
          if (holidays.has(date)) return h('b', { class: 'holiday', 'data-tip': holidays.get(date) }, String(index + 1));
          if (!isWeekday(date)) return h('b', { class: 'weekend' }, String(index + 1));
          return h('button', { type: 'button', 'data-day': date, 'aria-pressed': String(chosen.has(date)), 'aria-label': formatShortDate(date) }, String(index + 1));
        })),
      ofMonth.length > 0 && h('p', { class: 'muted' }, ofMonth.map((date) => `${Number(date.slice(8))} ${holidays.get(date)}`).join(' · ')));
  }));
  tell();
  const legend = h('p', { class: 'calendar-legend muted full' }, ['vacation', 'holiday', 'weekend'].map((kind) => h('span', {}, h('i', { class: kind }), t(`dayKinds.${kind}`))));
  return { fields: [h('p', { class: 'muted full' }, t('vacationHint'), info(t('vacationDetails'))), count, legend, calendar, days], read: () => periodsOf([...chosen], rules) };
}

/** The vacations of each year, with how many days of the meal allowance count in each month. */
export function vacationPart(member, context) {
  const { state, change, now } = context;
  const { salaries, absences } = state.household;
  const own = salaryPeriods(salaries, member.id);
  const rulesOf = (year) => salaryIn(own, `${year}-12`) ?? own.at(-1)?.item;
  const saved = absences.filter(({ memberId }) => memberId === member.id);
  const thisYear = now.getFullYear();
  // The end of last year comes out of the first payslip of this one.
  const hadSalary = own.some(({ from }) => from < `${thisYear}-01`);
  const years = [...new Set([...saved.map(({ year }) => year), ...(hadSalary ? [thisYear - 1] : []), thisYear, thisYear + 1])].sort().reverse();
  let calendar = null;
  const { form, show } = itemForm({
    id: `vacation-${member.id}`,
    nameOf: ({ year }) => t('vacationsOf', { year }),
    build: ({ year }) => {
      calendar = yearCalendar(year, rulesOf(year), daysAway(year, absences, member.id, rulesOf(year)));
      return calendar.fields;
    },
    save: ({ id, year }) => {
      const input = { memberId: member.id, year, periods: calendar.read() };
      return change(() => {
        markSent(form);
        return id ? api.updateInHousehold('absences', id, input) : api.addToHousehold('absences', input);
      }, savedMessage({ id }, 'vacation', t('vacationsOf', { year }), related('member', member.name)));
    },
  });
  const row = (year) => {
    const item = saved.find((entry) => entry.year === year) ?? { year, periods: [] };
    const days = mealDays(year, { salaries, absences }, member);
    return h('li', { 'data-year': year },
      h('span', { class: 'grow' }, h('strong', {}, String(year)), ` ${t('vacationDays', { days: formatCount(daysAway(year, absences, member.id, rulesOf(year)).length) })}`,
        item.periods.length > 0 && h('div', { class: 'muted' }, item.periods.map(({ from, to }) => (from === to ? formatShortDate(from) : t('fromTo', { from: formatShortDate(from), to: formatShortDate(to) }))).join(' · ')),
        h('div', { class: 'muted work-days' }, `${t('daysOfWork')}: ${days.map((count, month) => `${monthName(month)} ${count ?? '–'}`).join(' · ')}`)),
      iconButton('calendar', 'markVacations', ({ target }) => show(item, target.closest('li'))));
  };
  return h('div', { class: 'payers vacations' }, h('div', { class: 'payers-head' }, h('h5', {}, t('vacations'))), h('ul', { class: 'rows' }, years.map(row)));
}
