// What is saved when a year is closed: the results of the calculations, and who and what the family had then. A
// closed year shows these values, so later changes to tariffs, houses or cars never change it.
import { withDistances } from '../public/js/car.js';
import { endPaidLoans } from '../public/js/household.js';
import { tariffsOf, withEstimates } from '../public/js/tariffs.js';

export const CLOSING_VERSION = 6; // version 2 has members, properties and vehicles with the fields of household/, version 3 the charges, version 4 those of a vehicle in two, version 5 the incomes, and version 6 the salaries and the vacations

export function closingOf(year, { config, household, readings, tariffs, refuels }) {
  const inYear = (text) => text.startsWith(`${year}-`);
  const { owners } = config;
  const { contracts, cars, charges, incomes = [], salaries = [], absences = [] } = household;
  const amounts = endPaidLoans(household.amounts, household.loans);
  // The tax data and the addresses are not needed to show a year, so they are kept in one place.
  const members = config.members.map(({ nif, civilStatus, relatives, firstName, lastName, nickname, ...member }) => member);
  const houses = household.houses.map(({ taxRecord, address, purchasePrice, ...house }) => house);
  return {
    schemaVersion: CLOSING_VERSION,
    year,
    members, owners, houses, contracts, amounts, cars, charges, incomes, salaries, absences: absences.filter((item) => [year - 1, year].includes(item.year)), // December can be paid in January
    // Readings taken this year that count for the next one are mentioned too.
    readings: Object.fromEntries(readings.map(({ key, kind, houseId, items }) => [key,
      withEstimates(kind, items, tariffsOf(tariffs, houseId))
        .filter(({ date, billMonth }) => inYear(billMonth) || inYear(date))
        .map((reading) => ({ ...reading, estimate: reading.estimate && { total: reading.estimate.total } }))])),
    refuels: withDistances(refuels).filter(({ date, month }) => inYear(month) || inYear(date)),
  };
}
