// The members of the family in the profile: who they are, what they have, what they pay, and who left.
import { api } from '../api.js';
import { chargesAfter } from '../charges.js';
import { h } from '../dom.js';
import { formatMoney, formatShortDate, t } from '../i18n.js';
import { actionIcon, personIcon } from '../icons.js';
import { GENDERS, GENDER_SYMBOLS, MEMBER_END_REASONS, TAX_ROLES, currentMembers, formatNif, savedNif, shownName } from '../members.js';
import { dateInput } from '../popups.js';
import { dateText, targetName } from './charges.js';
import { field, fold, heading, iconButton, info, itemForm, markSent, options, section, todo } from './forms.js';
import { chargeTiles, openNewCharge, openTarget, unassignedMark, yearPart } from './member-charges.js';
import { related, removedMessage, savedMessage } from './messages.js';
import { initials } from './people.js';
import { pictureButton, pictureField } from './pictures.js';
import { relativeFields, relativesText } from './relatives.js';
import { houseTile, isGone, linkTiles, vehicleTile } from './tiles.js';
import { workButton, workFields } from './work.js';

const nameField = (name, member, attributes, label = t(name)) => field(label, h('input', { name, value: member?.[name], maxlength: 40, autocomplete: 'off', ...attributes }));
/** The fields of a member. What is not known yet can be left for later. */
const memberFields = (member, picture, relatives, work) => {
  const choice = (name, values, names) => field(t(name), h('select', { name }, h('option', { value: '' }, t('notDefined')), options(values, member?.[name], (value) => t(`${names}.${value}`))));
  return [
    section(t('formSections.identity'), [picture, nameField('firstName', member, { required: true }), nameField('lastName', member, { required: true }),
      nameField('nickname', member, { placeholder: t('optional') }, [t('nickname'), info(t('nicknameHint'))]), choice('gender', GENDERS, 'genders')], { icon: personIcon(20) }),
    section(t('formSections.tax'), [
      field(t('nif'), h('input', { name: 'nif', value: member?.nif && formatNif(member.nif), maxlength: 13, inputmode: 'numeric', autocomplete: 'off' })),
      choice('taxRole', TAX_ROLES, 'taxRoles'),
    ]),
    relatives,
    ...work,
    // Someone leaves with the button that removes them. Here that is corrected, or they come back.
    member?.endedOn && section(t('memberEnd'), [
      field(t('vehicleState'), h('select', { name: 'endReason' }, h('option', { value: '' }, t('inFamily')), options(MEMBER_END_REASONS, member.endReason, (value) => t(`memberEndReasons.${value}`)))),
      field(t('leftOn'), dateInput({ type: 'date', name: 'endedOn', value: member.endedOn })),
    ], { icon: actionIcon('history', 20) }),
  ];
};
const readMember = ({ elements }) => ({
  endReason: elements.endReason?.value || null, endedOn: elements.endReason?.value ? elements.endedOn.value || null : null,
  firstName: elements.firstName.value, lastName: elements.lastName.value, nickname: elements.nickname.value, nif: savedNif(elements.nif.value), gender: elements.gender.value || null, taxRole: elements.taxRole.value || null,
});

const genderSymbol = ({ gender }) => gender
  && h('span', { class: `gender ${gender}`, role: 'img', tabindex: '0', 'aria-label': t(`genders.${gender}`), 'data-tip': t(`genders.${gender}`) }, `${GENDER_SYMBOLS[gender]}\uFE0E`);

/** A part of the row of a member, with small cards, or a text when there are none. The card that adds another one is the last. */
const memberPart = (key, tiles, extra, add) => h('section', { class: `member-part ${key}` },
  h('div', { class: 'part-title' }, h('h4', {}, t(key)), extra),
  !tiles.length && h('p', { class: 'muted' }, t(`nothingYet.${key}`)), (tiles.length > 0 || add) && h('div', { class: 'minis' }, tiles, add));

/** Who the member is, what they have and what they are in charge of, kept apart. */
function memberRow(member, { picture, edit, leave, addCharge, relatives, belongings, charges, part, missing, work }) {
  const about = [member.taxRole && t(`taxRoles.${member.taxRole}`), member.nif && `${t('nif')}: ${formatNif(member.nif)}`].filter(Boolean).join(' · ');
  return h('li', { class: 'item member', 'data-member': member.id },
    h('div', { class: 'member-head' },
      picture,
      h('div', { class: 'grow' }, h('h3', {}, h('span', { class: 'member-name' }, member.name), genderSymbol(member)), about && h('p', { class: 'muted' }, about), relatives && h('p', { class: 'muted relatives' }, relatives)),
      h('span', { class: 'actions' },
        work, iconButton('edit', 'edit', () => edit(member)), iconButton('remove', 'removeMember', () => leave(member), 'danger'))),
    h('div', { class: 'member-parts' }, memberPart('belongings', belongings), memberPart('charges', charges, [missing, part], iconButton('add', 'addCharge', addCharge, 'add-charge'))));
}

/** Who left the family: why, when, and how much they paid in each year. */
function formerMember(member, { picture, edit, contributions }) {
  const paid = contributions.filter(({ members }) => members[member.id] > 0).map(({ year, members }) => `${year}: ${formatMoney(members[member.id])}`);
  return h('li', { class: 'item member ended', 'data-member': member.id },
    h('div', { class: 'member-head' },
      picture,
      h('div', { class: 'grow' }, h('h3', {}, h('span', { class: 'member-name' }, member.name), genderSymbol(member)),
        h('p', { class: 'muted' }, t('leftSince', { reason: t(`memberEndReasons.${member.endReason}`), date: formatShortDate(member.endedOn) })),
        paid.length > 0 && h('p', {}, h('span', { class: 'muted' }, `${t('paidInYears')}: `), paid.join(' · '))),
      h('span', { class: 'actions' }, iconButton('edit', 'edit', () => edit(member)))));
}

/** The popup where someone leaves the family. What they still pay, or have in their name, has to be given to someone else first. */
function leaveForm(context, catalog) {
  const { state, change, now } = context;
  return itemForm({
    id: 'end-member',
    icon: actionIcon('history', 22),
    editTitle: 'removeMember',
    saveLabel: 'moveToHistory',
    removeLabel: 'deleteMistake',
    build: (member) => {
      const notes = h('div', { class: 'pending-bills full', 'aria-live': 'polite' });
      const date = dateInput({ type: 'date', name: 'date', required: true, onchange: () => update() });
      const update = () => {
        const left = chargesAfter(member.id, date.querySelector('input').value || dateText(now), state.household);
        notes.replaceChildren(...(left.length ? [h('div', { class: 'billsToPay' },
          todo(t('chargesToGive')),
          h('ul', {}, left.map((target) => h('li', {}, h('button', { type: 'button', class: 'link', onclick: ({ currentTarget }) => {
            currentTarget.closest('dialog').close();
            openTarget(target, context, catalog);
          } }, targetName(target, context))))))] : []));
      };
      update();
      return [
        field(t('memberEndReason'), h('select', { name: 'reason', required: true }, h('option', { value: '' }, t('choose')), options(MEMBER_END_REASONS, null, (value) => t(`memberEndReasons.${value}`)))),
        field(t('leftOn'), date), notes,
        h('p', { class: 'muted' }, t('memberEndHint')),
      ];
    },
    save: (member, { elements }) => change(() => {
      const [endReason, endedOn] = [elements.reason.value, elements.date.value];
      if (!endReason || !endedOn) throw new Error('memberEndIncomplete');
      return api.updateMember(member.id, { ...member, endReason, endedOn });
    }, [t('vehicleLeft', { name: member.name }), t('memberLeftHint')]),
    remove: (member) => change(() => api.removeMember(member.id), removedMessage(member.name)),
  });
}

export function membersCard(context, catalog) {
  const { state, change, now, contributions } = context;
  const { members } = state.config;
  const { cars, houses } = state.household;
  const [current, former] = [currentMembers(members), members.filter(({ endedOn }) => endedOn)];
  const { show: leave } = leaveForm(context, catalog);
  const pictureFor = (member) => pictureButton('members', member, initials(member, 28), context);
  const belongingsOf = (member) => [
    ...houses.filter(({ owners, residents }) => owners.includes(member.id) || residents.includes(member.id))
      .toSorted((a, b) => isGone(a, now) - isGone(b, now)).map((house) => houseTile(house, member, now)),
    ...cars.filter(({ ownerId, endedOn }) => ownerId === member.id && !endedOn).map(vehicleTile), // the others are in the history
  ];
  let [picture, relatives, work] = [null, null, null];
  const { form, show, place } = itemForm({
    id: 'member',
    icon: personIcon(22),
    addLabel: 'addMember',
    build: (member) => {
      picture = pictureField('members', member, () => initials(form.elements.firstName ? readMember(form) : member ?? {}, 28), context);
      form.oninput = ({ target }) => { if (['firstName', 'lastName'].includes(target.name)) picture.refresh(); };
      relatives = relativeFields(member, members);
      work = workFields(member, context);
      return memberFields(member, picture.place, relatives.part, work.fields);
    },
    save: (member) => change(() => {
      const input = { ...readMember(form), ...relatives.read(), ...work.read(form) };
      markSent(form);
      return member ? api.updateMember(member.id, input) : api.addMember({ ...input, picture: picture.chosen() });
    }, savedMessage(member, 'member', shownName(Object.fromEntries(['firstName', 'lastName', 'nickname'].map((name) => [name, form.elements[name].value.trim()]))), form.elements.taxRole.value && related('taxRole', t(`taxRoles.${form.elements.taxRole.value}`)))),
  });
  return linkTiles(h('section', { class: 'card', id: 'members' },
    heading('h2', t('members'), { info: t('membersHint') }),
    current.length
      ? h('ul', { class: 'members' }, current.map((member) => memberRow(member, {
        edit: show, leave, picture: pictureFor(member), addCharge: () => openNewCharge(member, context, catalog),
        relatives: relativesText(member, members), belongings: belongingsOf(member), charges: chargeTiles(member, context, catalog), part: yearPart(member, context), missing: unassignedMark(member, context, catalog), work: workButton(member, context),
      })))
      : todo(t('noMembers')),
    place,
    former.length > 0 && fold('member-history', { id: 'member-history', icon: actionIcon('history', 22), title: t('memberHistory', { count: former.length }), level: 'h3' },
      h('p', { class: 'muted' }, t('memberHistoryHint')),
      h('ul', { class: 'members' }, former.map((member) => formerMember(member, { edit: show, picture: pictureFor(member), contributions }))))));
}
