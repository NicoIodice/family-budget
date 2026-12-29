// The members of the family: the values each one can have. No DOM and no server code.

export const GENDERS = ['female', 'male', 'other'];
export const GENDER_SYMBOLS = { female: '♀', male: '♂', other: '⚧' };

/** The place of each member in the Portuguese income tax return (IRS). "none" is for who is not in it. */
export const TAX_ROLES = ['taxpayerA', 'taxpayerB', 'dependent', 'sharedDependent', 'civilGodchild', 'ascendant', 'none'];
/** Only one member can be each of these. */
export const UNIQUE_TAX_ROLES = ['taxpayerA', 'taxpayerB'];
/** Why someone is no longer in the family. They stay in the history, with what they had and paid. */
export const MEMBER_END_REASONS = ['movedOut', 'separated', 'deceased', 'other'];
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
