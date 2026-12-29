// What is withheld from a salary for IRS, with the official tables of mainland Portugal. No DOM and no server code.

export const TAX_SITUATIONS = ['single', 'twoEarners', 'oneEarner'];

/**
 * The tables of each year for who works for a company, without a disability: up to a monthly amount, the rate, what is taken
 * away from the result and what each dependant takes away. In the first ones it is a formula: [factor, limit] means
 * rate x factor x (limit - amount). The tables are those of Despacho n.º 233-A/2026, of the 6th of January.
 */
const COMMON = [
  [1042, 0.125, [2.6, 1273.85]], [1108, 0.157, [1.35, 1554.83]], [1154, 0.157, 94.71], [1212, 0.212, 158.18], [1819, 0.241, 193.33], [2119, 0.311, 320.66],
  [2499, 0.349, 401.19], [3305, 0.3836, 487.66], [5547, 0.3969, 531.62], [20221, 0.4495, 823.4], [Infinity, 0.4717, 1272.31],
];
const TABLES = {
  2026: {
    single: { free: 920, dependant: 21.43, rows: COMMON }, // also for two earners
    withDependants: { free: 920, dependant: 34.29, rows: COMMON },
    oneEarner: {
      free: 991, dependant: 42.86, rows: [
        [1042, 0.125, [2.6, 1372.15]], [1108, 0.125, [1.35, 1677.85]], [1119, 0.125, 96.17], [1432, 0.1272, 98.64], [1962, 0.157, 141.32], [2240, 0.1938, 213.53],
        [2773, 0.2277, 289.47], [3389, 0.257, 370.72], [5965, 0.2881, 476.12], [20265, 0.3843, 1049.96], [Infinity, 0.4717, 2821.13],
      ],
    },
  },
};
const YEARS = Object.keys(TABLES).map(Number);
/** The months when only a part was withheld. In November of 2026 it was half (Despacho n.º 12523-A/2026), except above the last limit. */
const REDUCED = { '2026-11': 0.5 };

export const isReduced = (month) => month in REDUCED;

/** The year of the tables used for a year: its own, or the closest one before it. The first one is also for the years before. */
export const taxTableYear = (year) => YEARS.findLast((known) => known <= year) ?? YEARS[0];

function rowOf(amount, { taxSituation, dependants }, month) {
  const tables = TABLES[taxTableYear(Number(month.slice(0, 4)))];
  const table = tables[taxSituation === 'oneEarner' ? 'oneEarner' : taxSituation === 'single' && dependants > 0 ? 'withDependants' : 'single'];
  if (amount <= table.free) return null;
  const [limit, rate, away] = table.rows.find(([up]) => amount <= up);
  // With three dependants or more the rate is one point lower.
  return { rate: dependants >= 3 ? rate - 0.01 : rate, away: Array.isArray(away) ? rate * away[0] * (away[1] - amount) : away, dependant: table.dependant, isLast: limit === Infinity };
}

/** The rate of the row where a monthly amount is, in percentage. */
export const taxBracket = (amount, item, month) => (item.taxRate ?? (rowOf(amount, item, month)?.rate ?? 0) * 100);

/** What is withheld from an amount paid in a month ("2026-07"), in whole euros. A rate chosen by who receives it is used instead of the tables. */
export function withheldTax(amount, item, month) {
  if (item.taxRate !== null) return Math.floor(amount * item.taxRate / 100 + 1e-6);
  const row = rowOf(amount, item, month);
  if (!row) return 0;
  const tax = Math.max(0, amount * row.rate - row.away - row.dependant * item.dependants);
  return Math.floor(tax * (row.isLast ? 1 : REDUCED[month] ?? 1) + 1e-6);
}
