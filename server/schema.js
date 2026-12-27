export const DEFAULT_CONFIG = Object.freeze({
  schemaVersion: 1,
  members: [],
  owners: {},
  preferences: { language: 'pt-PT', theme: 'system', accent: 'teal' },
});

const PREFERENCE_VALUES = {
  language: ['pt-PT', 'en'],
  theme: ['light', 'dark', 'system'],
  accent: ['teal', 'blue', 'violet', 'rose'],
};

/** An error caused by the request; `code` is translated by the interface. */
export class ValidationError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function validateMember(input, others = []) {
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 40) throw new ValidationError('invalidName');
  if (others.some((other) => other.name.toLowerCase() === name.toLowerCase())) {
    throw new ValidationError('duplicateName', 409);
  }
  return { name };
}

export function validatePreferences(input) {
  if (!isObject(input)) throw new ValidationError('invalidPreferences');
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(PREFERENCE_VALUES, key) || !PREFERENCE_VALUES[key].includes(value)) {
      throw new ValidationError('invalidPreferences');
    }
  }
  return input;
}

export function validateYear(data) {
  const validLine = (line) =>
    /^[a-z0-9-]+$/.test(line?.id ?? '') &&
    typeof line.name === 'string' &&
    Array.isArray(line.values) &&
    line.values.length === 12 &&
    line.values.every((value) => value === null || Number.isFinite(value));
  const validList = (lines) =>
    Array.isArray(lines) && lines.every(validLine) && new Set(lines.map((line) => line.id)).size === lines.length;
  if (!Number.isInteger(data?.year) || !validList(data.revenues) || !validList(data.expenses)) {
    throw new ValidationError('invalidYear');
  }
  return data;
}
