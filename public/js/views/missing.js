// What is missing in a part of a page goes up to every part around it: each title gets a mark that says what to complete.
import { t } from '../i18n.js';
import { alertMark } from './forms.js';

/** The parts with a title, that can be inside each other, up to the card or the popup. */
const LEVELS = '.card, .item, .member-part, .fold, .section, .service, .payers, .popup-frame';
/** What says that something is missing: a line of todo(), or an element with it in "data-missing" or, for a part that opens in a popup, its name in "data-missing-part". */
const SOURCES = '.todo, [data-missing], [data-missing-part]';

const headingOf = (level) => [...level.querySelectorAll('h2, h3, h4, h5')].find((heading) => heading.closest(LEVELS) === level);
const nameOf = (level) => { const heading = headingOf(level); return (heading?.querySelector('.member-name') ?? heading)?.textContent.trim(); };
const withoutStop = (text) => text.trim().replace(/[.:]$/, '');

/** Marks the titles of everything around what is missing, from the inside out. It can run again after something changes. */
export function markMissing(root) {
  for (const old of root.querySelectorAll('.mark.of-level')) old.remove();
  const found = new Map(); // level → what is missing in itself, and the names of the parts and the levels inside it
  const at = (level) => found.get(level) ?? found.set(level, { own: new Set(), parts: new Set(), levels: new Set() }).get(level);
  for (const source of root.querySelectorAll(SOURCES)) {
    let level = source.closest(LEVELS);
    if (!level || source.closest('.pending-bills')) continue; // those are steps of a form
    if (source.dataset.missingPart) at(level).parts.add(source.dataset.missingPart);
    else at(level).own.add(withoutStop(source.dataset.missing ?? source.querySelector('.mark + span').textContent));
    for (let outer = level.parentElement?.closest(LEVELS); outer; outer = level.parentElement?.closest(LEVELS)) {
      at(outer).levels.add(level);
      level = outer;
    }
  }
  const inside = ({ parts, levels }) => [...parts, ...[...levels].map(nameOf)].filter(Boolean);
  for (const [level, { own, parts, levels }] of found) {
    const heading = headingOf(level);
    if (!heading || heading.parentElement.querySelector(':scope > .mark.alert')) continue; // it has a mark that does something
    const names = [...parts, ...[...levels].map((inner) => [nameOf(inner), inside(found.get(inner))]).filter(([name]) => name)
      .map(([name, more]) => (more.length ? `${name} (${more.join(', ')})` : name))];
    const mark = alertMark([...own, names.length > 0 && t('toComplete', { parts: names.join(', ') })].filter(Boolean).join(' · '));
    mark.classList.add('of-level');
    heading.append(mark);
  }
}
