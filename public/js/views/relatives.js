// The civil status of a member and what the others are to them, in the form and in the profile.
import { h } from '../dom.js';
import { t } from '../i18n.js';
import { personIcon } from '../icons.js';
import { CIVIL_STATUSES, COUPLE_STATUS, INVERSE_RELATIONS, RELATIONS, coupleOf, currentMembers } from '../members.js';
import { field, options, section } from './forms.js';

const statusName = (status, gender) => t(`civilStatuses.${status}.${gender ?? 'other'}`);
const relationName = (relation, gender) => t(`relations.${relation}.${gender ?? 'other'}`);

/** "Married to Rui · Mother of Eva": who the member is to the others. */
export function relativesText(member, members) {
  const couple = coupleOf(member, members);
  const status = couple ? t('coupleWith', { status: statusName(COUPLE_STATUS[couple.relation], member.gender), name: members.find(({ id }) => id === couple.memberId).name })
    : member.civilStatus && statusName(member.civilStatus, member.gender);
  const others = Object.values(RELATIONS).flat().filter((relation) => !COUPLE_STATUS[relation]).map((relation) => {
    const names = members.filter(({ id }) => (member.relatives ?? []).some((item) => item.memberId === id && item.relation === relation)).map(({ name }) => name);
    return names.length > 0 && t('relationTo', { relation: relationName(INVERSE_RELATIONS[relation], member.gender), names: names.join(', ') });
  });
  return [status, ...others].filter(Boolean).join(' · ');
}

/** The fields, and what reads them. Who is married or lives together with another member has the civil status of that. */
export function relativeFields(member, members) {
  const known = member?.relatives ?? [];
  const others = currentMembers(members, known.map(({ memberId }) => memberId)).filter(({ id }) => id !== member?.id);
  const status = h('select', { name: 'civilStatus' }, h('option', { value: '' }, t('notDefined')), options(CIVIL_STATUSES, member?.civilStatus, (value) => statusName(value, member?.gender)));
  const choices = others.map((other) => ({
    other,
    select: h('select', { name: `relation-${other.id}`, onchange: () => update() }, h('option', { value: '' }, t('notDefined')),
      Object.entries(RELATIONS).map(([group, list]) => h('optgroup', { label: t(`relationGroups.${group}`) },
        options(list, known.find(({ memberId }) => memberId === other.id)?.relation, (value) => relationName(value, other.gender))))),
  }));
  const update = () => {
    const couple = choices.find(({ other, select }) => !other.endedOn && COUPLE_STATUS[select.value]);
    if (couple) status.value = COUPLE_STATUS[couple.select.value];
    status.disabled = Boolean(couple);
  };
  update();
  return {
    part: section(t('formSections.relatives'), [
      others.length > 0 && h('p', { class: 'muted full' }, t('relativesHint')),
      field(t('civilStatus'), status),
      choices.map(({ other, select }) => field(t('whoIs', { name: other.name }), select)),
    ], { icon: personIcon(20) }),
    read: () => ({
      civilStatus: status.value || null,
      relatives: choices.filter(({ select }) => select.value).map(({ other, select }) => ({ memberId: other.id, relation: select.value })),
    }),
  };
}
