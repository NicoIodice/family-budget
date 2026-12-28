// The members of the family: the values each one can have. No DOM and no server code.

export const GENDERS = ['female', 'male', 'other'];
export const GENDER_SYMBOLS = { female: '♀', male: '♂', other: '⚧' };

/** The place of each member in the Portuguese income tax return (IRS). "none" is for who is not in it. */
export const TAX_ROLES = ['taxpayerA', 'taxpayerB', 'dependent', 'sharedDependent', 'civilGodchild', 'ascendant', 'none'];
/** Only one member can be each of these. */
export const UNIQUE_TAX_ROLES = ['taxpayerA', 'taxpayerB'];
