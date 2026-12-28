// The members of the family: the values each one can have. No DOM and no server code.

export const GENDERS = ['female', 'male', 'other'];
export const GENDER_SYMBOLS = { female: '♀', male: '♂', other: '⚧' };

/** The place of each member in the Portuguese income tax return (IRS). "none" is for who is not in it. */
export const TAX_ROLES = ['taxpayerA', 'taxpayerB', 'dependent', 'sharedDependent', 'civilGodchild', 'ascendant', 'none'];
/** Only one member can be each of these. */
export const UNIQUE_TAX_ROLES = ['taxpayerA', 'taxpayerB'];
/** Who paid a purchase, unless another member is chosen: taxpayer A or, without one, the first member. */
export const usualPayer = (members) => (members.find(({ taxRole }) => taxRole === 'taxpayerA') ?? members[0])?.id ?? null;

/** The Portuguese tax number (NIF) as it is saved, only with digits. Null when it is empty. */
export const savedNif = (text) => (text ?? '').replace(/\s/g, '') || null;
/** The NIF of a person starts with 1, 2, 3 or 45, and its last digit is calculated from the others. */
export function isNif(nif) {
  if (!/^([123]\d|45)\d{7}$/.test(nif)) return false;
  const rest = [...nif].slice(0, 8).reduce((total, digit, index) => total + digit * (9 - index), 0) % 11;
  return Number(nif[8]) === (rest < 2 ? 0 : 11 - rest);
}
export const formatNif = (nif) => nif.replace(/\B(?=(\d{3})+$)/g, ' ');
