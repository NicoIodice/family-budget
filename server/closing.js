// What is saved when a year is closed: the results of the calculations, and who and what the family had then. A
// closed year shows these values, so later changes to tariffs, houses or cars never change it.
import { withDistances } from '../public/js/car.js';
import { tariffsOf, withEstimates } from '../public/js/tariffs.js';

export function closingOf(year, { config, household, readings, tariffs, refuels }) {
  const inYear = (text) => text.startsWith(`${year}-`);
  const { members, owners } = config;
  const { houses, contracts, cars } = household;
  return {
    schemaVersion: 1,
    year,
    members, owners, houses, contracts, cars,
    // Readings taken this year that count for the next one are mentioned too.
    readings: Object.fromEntries(readings.map(({ key, kind, houseId, items }) => [key,
      withEstimates(kind, items, tariffsOf(tariffs, houseId))
        .filter(({ date, billMonth }) => inYear(billMonth) || inYear(date))
        .map((reading) => ({ ...reading, estimate: reading.estimate && { total: reading.estimate.total } }))])),
    refuels: withDistances(refuels).filter(({ date, month }) => inYear(month) || inYear(date)),
  };
}
