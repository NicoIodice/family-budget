// The members of the family: the values each one can have. No DOM and no server code.

export const GENDERS = ['female', 'male', 'other'];
export const GENDER_SYMBOLS = { female: '♀', male: '♂', other: '⚧' };

/** The place of each member in the Portuguese income tax return (IRS). "none" is for who is not in it. */
export const TAX_ROLES = ['taxpayerA', 'taxpayerB', 'dependent', 'sharedDependent', 'civilGodchild', 'ascendant', 'none'];
/** Only one member can be each of these. */
export const UNIQUE_TAX_ROLES = ['taxpayerA', 'taxpayerB'];
/** Why someone is no longer in the family. They stay in the history, with what they had and paid. */
export const MEMBER_END_REASONS = ['movedOut', 'separated', 'deceased', 'other'];
export const CIVIL_STATUSES = ['single', 'married', 'civilUnion', 'divorced', 'widowed'];
/** What another member can be to someone, by group. */
export const RELATIONS = {
  couple: ['spouse', 'partner'],
  ascendants: ['parent', 'grandparent', 'greatGrandparent'],
  descendants: ['child', 'grandchild', 'greatGrandchild'],
  sameFamily: ['sibling', 'uncle', 'nephew', 'cousin'],
  byMarriage: ['stepparent', 'stepchild', 'parentInLaw', 'childInLaw', 'siblingInLaw'],
};
/** The same relation seen from the other side. */
export const INVERSE_RELATIONS = {
  spouse: 'spouse', partner: 'partner', parent: 'child', child: 'parent', grandparent: 'grandchild', grandchild: 'grandparent', greatGrandparent: 'greatGrandchild', greatGrandchild: 'greatGrandparent',
  sibling: 'sibling', uncle: 'nephew', nephew: 'uncle', cousin: 'cousin', stepparent: 'stepchild', stepchild: 'stepparent', parentInLaw: 'childInLaw', childInLaw: 'parentInLaw', siblingInLaw: 'siblingInLaw',
};
/** The civil status of who has one of these relations. */
export const COUPLE_STATUS = { spouse: 'married', partner: 'civilUnion' };
/** With whom a member is a couple now: { memberId, relation }. Who left the family no longer counts. */
export const coupleOf = ({ relatives, endedOn }, members) => (endedOn ? undefined
  : (relatives ?? []).find(({ memberId, relation }) => COUPLE_STATUS[relation] && members.some(({ id, endedOn: left }) => id === memberId && !left)));

/** The other members whose relation with this one changed, with their new values: [{ id, relatives, civilStatus }]. */
export function relativesToUpdate(member, others) {
  return others.flatMap((other) => {
    const before = (other.relatives ?? []).find(({ memberId }) => memberId === member.id)?.relation;
    const relation = INVERSE_RELATIONS[member.relatives.find(({ memberId }) => memberId === other.id)?.relation];
    if (before === relation) return [];
    const relatives = [...(other.relatives ?? []).filter(({ memberId }) => memberId !== member.id), ...(relation ? [{ memberId: member.id, relation }] : [])];
    let { civilStatus = null } = other;
    if (COUPLE_STATUS[relation] && !member.endedOn && !other.endedOn) civilStatus = COUPLE_STATUS[relation];
    else if (COUPLE_STATUS[before] && civilStatus === COUPLE_STATUS[before]) civilStatus = member.civilStatus === 'divorced' ? 'divorced' : null;
    return [{ id: other.id, relatives, civilStatus }];
  });
}

/** The first and the last name of who only had one text: the first word, and the others. */
export function splitName(name) {
  const [firstName = '', ...others] = (typeof name === 'string' ? name : '').trim().split(/\s+/);
  return { firstName, lastName: others.join(' ') };
}
/** What a member is called in the pages: the nickname or, without one, the first and the last name. */
export const shownName = ({ firstName, lastName, nickname }) => nickname || [firstName, lastName].filter(Boolean).join(' ');
/** Everything about the name, for a hint: "First Last (Nickname)". */
export function fullName({ name, firstName, lastName, nickname }) {
  const full = [firstName, lastName].filter(Boolean).join(' ') || name;
  return nickname && nickname !== full ? `${full} (${nickname})` : full;
}
/** Two letters: the first of the first name and of the last one, which counts by its last word. Without a last name, the first two of the first name. */
export function initialsOf({ firstName, lastName }) {
  const [first, last] = [[...(firstName ?? '')], [...(lastName?.split(/\s+/).at(-1) ?? '')]];
  return (last.length ? [first[0], last[0]] : first.slice(0, 2)).join('').toLocaleUpperCase();
}

/** Who can be chosen now, and those with these ids, who were chosen before. */
export const currentMembers = (members, ids = []) => members.filter(({ id, endedOn }) => !endedOn || ids.includes(id));
/** Whether someone was in the family in a year. */
export const isMemberIn = ({ endedOn }, year) => !endedOn || endedOn >= `${year}-01-01`;

/** Who paid a purchase, unless another member is chosen: taxpayer A or, without one, the first member still in the family. */
export function usualPayer(members) {
  const current = currentMembers(members);
  return (current.find(({ taxRole }) => taxRole === 'taxpayerA') ?? current[0])?.id ?? null;
}

/** The Portuguese tax number (NIF) as it is saved, only with digits. Null when it is empty. */
export const savedNif = (text) => (text ?? '').replace(/\s/g, '') || null;
/** The NIF of a person starts with 1, 2, 3 or 45, and its last digit is calculated from the others. */
export function isNif(nif) {
  if (!/^([123]\d|45)\d{7}$/.test(nif)) return false;
  const rest = [...nif].slice(0, 8).reduce((total, digit, index) => total + digit * (9 - index), 0) % 11;
  return Number(nif[8]) === (rest < 2 ? 0 : 11 - rest);
}
export const formatNif = (nif) => nif.replace(/\B(?=(\d{3})+$)/g, ' ');
