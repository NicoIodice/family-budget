// Mistakes in a popup: the message at the top of it, and a red border in the fields to correct.
import { parseAmount } from './budget.js';
import { errorText, t } from './i18n.js';

/** The fields of each error. An error such as "invalidPrice" is of the field "price", without being here. */
const FIELDS = {
  invalidName: ['name', 'firstName'], duplicateName: ['name', 'firstName', 'lastName', 'nickname'], invalidHouse: ['name'], duplicateHouse: ['name'], duplicateNif: ['nif'], duplicateTaxRole: ['taxRole'], propertyTypeMissing: ['type'], residentMissing: ['residents'],
  invalidPropertyValue: ['initialValue', 'taxValue', 'purchasePrice'], invalidDebt: ['debt', 'repaid'], repaidTooMuch: ['repaid'], duplicateRepayment: ['date'], repaymentDate: ['date'], invalidAmount: ['amount', 'insuranceAmount', 'condominiumAmount', 'base', 'socialSecurityRate', 'deductions', 'mealRate', 'holidayBonus', 'christmasBonus', 'prize', 'itemPrice', 'itemAmount'], amountMissing: ['amount'],
  invalidDate: ['from', 'to', 'date', 'nextFrom', 'condominiumFrom', 'condominiumTo', 'chargesFrom', 'endedOn'], invalidMonth: ['month', 'billMonth', 'from', 'to', 'salaryFrom', 'salaryTo'],
  duplicateAmount: ['from'], duplicateIncome: ['from'], duplicateSalary: ['salaryFrom'], invalidMunicipalHoliday: ['municipalDay', 'municipalMonth'], loneOccupation: ['occupations'], oneCouple: ['relation-'], alreadyCouple: ['relation-'], salaryStillOpen: ['occupations'], duplicateCondominium: ['condominiumFrom'], invalidPeriod: ['to', 'condominiumTo', 'salaryTo'], invalidContract: ['provider', 'insurer'], duplicateContract: ['from', 'nextFrom'], separateBills: ['from', 'nextFrom'], holderMissing: ['holderId'], duplicatePhone: ['phone'], invalidLink: ['linkedTo'],
  invalidShares: ['payer', 'share-'], payerMissing: ['payer'], noCondominiumHouse: ['kind'], chargeBeforeLast: ['from'], duplicateCharge: ['from'], endDateMissing: ['to'], invalidEnd: ['to'], unpaidBills: ['to'],
  memberEndIncomplete: ['reason', 'date', 'endReason', 'endedOn'], endIncomplete: ['reason', 'date', 'endReason', 'endedOn'],
  memberStillInCharge: ['date', 'endedOn'], paidAfterEnd: ['date', 'endedOn'], invalidEndDate: ['date', 'endedOn'], entriesAfterEnd: ['date', 'endedOn'], carEnded: ['date'],
  invalidCar: ['make', 'model'], vehicleKindMissing: ['vehicleKind', 'electrification'], carOwnerMissing: ['ownerId'], invalidCarYear: ['year'],
  petrolAndDiesel: ['fuels'], hybridNeedsFuel: ['fuels'], gasNeedsFuel: ['fuels'], carFuelMissing: ['fuels'], fuelInUse: ['fuels', 'lpgSince'], electricTooOld: ['electrification', 'year'], invalidLpgYear: ['lpgSince'],
  plateTooOld: ['plate'], duplicatePlate: ['plate'], invalidRegistrationDate: ['registeredOn'], partsNeedKm: ['km'], invalidCostType: ['type'],
  invalidItems: ['itemName', 'itemQuantity', 'itemPrice', 'itemAmount'], itemAmountMissing: ['itemAmount'], duplicateReading: ['billMonth'], duplicateTariff: ['from'], invalidProvider: ['provider'],
};
/** Any number of the form can be the wrong one. */
const NUMBERS = ['invalidReading', 'invalidTariff'];
const WITH_NUMBERS = [...NUMBERS, 'invalidAmount', 'invalidPropertyValue', 'invalidItems'];

function isNumber(text) {
  try {
    parseAmount(text);
    return true;
  } catch {
    return false;
  }
}

function fieldsOf(dialog, code) {
  const names = FIELDS[code] ?? [code.replace(/^invalid(.)/, (_, first) => first.toLowerCase())];
  const shown = [...dialog.querySelectorAll('form :is(input, select)')].filter((control) => control.name && !control.matches(':disabled') && !control.closest('[hidden]'));
  const found = NUMBERS.includes(code) ? shown.filter(({ type }) => ['text', 'number'].includes(type))
    : shown.filter(({ name }) => names.some((item) => item === name || (item.endsWith('-') && name.startsWith(item))));
  // With several, only those that are clearly wrong.
  const wrong = found.filter((control) => (control.value === '' ? control.required || code.endsWith('Incomplete') : WITH_NUMBERS.includes(code) && control.type === 'text' && control.name !== 'itemName' && !isNumber(control.value)));
  return wrong.length || NUMBERS.includes(code) ? wrong : found;
}

/** What shows the border: the field, or the whole group of a tick box. */
const marked = (control) => control.closest?.('.payer-choice') || (control.type === 'checkbox' && control.closest('fieldset')) || control;
export const markField = (control) => marked(control).setAttribute('aria-invalid', 'true');
/** A field that is being corrected is no longer red. */
export const unmarkField = (control) => marked(control).removeAttribute?.('aria-invalid');

export function clearProblem(dialog) {
  const problem = dialog?.querySelector('.problem');
  if (problem) problem.textContent = '';
  dialog?.querySelectorAll('[aria-invalid]').forEach((field) => field.removeAttribute('aria-invalid'));
}

/** Explains a mistake at the top of the popup, and goes to the first field to correct. */
export function showProblem(dialog, error) {
  clearProblem(dialog);
  dialog.querySelector('.problem').textContent = errorText(error);
  const fields = fieldsOf(dialog, error.message);
  fields.forEach(markField);
  const [first] = fields;
  if (!first) return;
  if (first.closest('details')) first.closest('details').open = true;
  first.focus({ preventScroll: true });
  first.scrollIntoView?.({ block: 'center' });
}

/** A field that the browser refuses, before anything is sent. */
export function showInvalid(control) {
  markField(control);
  const problem = control.closest('dialog')?.querySelector('.problem');
  if (problem) problem.textContent = t('checkFields');
}
