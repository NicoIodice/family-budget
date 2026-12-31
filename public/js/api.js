let undoId = null; // what undoes the last change

/** The id that undoes the change just made, or null. It is given only once. */
export function takeUndo() {
  const id = undoId;
  undoId = null;
  return id;
}

const reading = new Map(); // what is being read now, by address

/** Reads something that several parts of a page need at the same time only once. A change makes the next ones read it again. */
function read(url) {
  if (!reading.has(url)) {
    const result = request('GET', url).finally(() => { if (reading.get(url) === result) reading.delete(url); });
    reading.set(url, result);
  }
  return reading.get(url);
}

async function request(method, url, body) {
  if (method !== 'GET') reading.clear();
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('offline');
  }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  if (method !== 'GET') {
    reading.clear(); // what started before the change ended can be old
    undoId = response.headers.get('X-Undo');
  }
  return result;
}

/** Failed calls throw an Error whose message is a code with a translation in "errors". */
let places = null;

export const api = {
  state: () => request('GET', '/api/state'),
  year: (year) => request('GET', `/api/years/${year}`),
  closing: (year) => request('GET', `/api/years/${year}/closing`),
  closeYear: (year) => request('POST', `/api/years/${year}/close`, {}),
  startPlan: (year) => request('POST', `/api/years/${year}/plan`, {}),
  reopenYear: (year) => request('POST', `/api/years/${year}/reopen`, {}),
  archiveYears: (years) => request('PUT', '/api/archive', { years }),
  undo: (id) => request('POST', `/api/undo/${id}`, {}),
  expenses: (year) => read(`/api/expenses/${year}`),
  addFood: (year, entry) => request('POST', `/api/expenses/${year}/food`, entry),
  updateFood: (year, id, entry) => request('PUT', `/api/expenses/${year}/food/${id}`, entry),
  removeFood: (year, id) => request('DELETE', `/api/expenses/${year}/food/${id}`),
  saveReceipt: (year, id, items) => request('PUT', `/api/expenses/${year}/food/${id}/items`, { items }),
  receipts: ({ archive = false } = {}) => request('GET', `/api/receipts${archive ? '?archive' : ''}`),
  updateBill: (year, kind, placeId, month, bill) => request('PUT', `/api/expenses/${year}/bills/${kind}/${placeId}/${month + 1}`, bill),
  addReading: (meter, reading) => request('POST', `/api/readings/${meter}`, reading),
  updateReading: (meter, id, reading) => request('PUT', `/api/readings/${meter}/${id}`, reading),
  removeReading: (meter, id) => request('DELETE', `/api/readings/${meter}/${id}`),
  catalog: () => request('GET', '/api/catalog'),
  places: () => { // they never change, so they are only asked for once
    places ??= request('GET', '/api/places').catch((error) => { places = null; throw error; });
    return places;
  },
  addToHousehold: (list, item) => request('POST', `/api/household/${list}`, item),
  updateInHousehold: (list, id, item) => request('PUT', `/api/household/${list}/${id}`, item),
  removeFromHousehold: (list, id) => request('DELETE', `/api/household/${list}/${id}`),
  savePicture: (list, id, image) => request('PUT', `/api/images/${list}/${id}`, { image }),
  removePicture: (list, id) => request('DELETE', `/api/images/${list}/${id}`),
  pendingBills: (id) => request('GET', `/api/household/contracts/${id}/pending`),
  endContract: (id, input) => request('POST', `/api/household/contracts/${id}/end`, input),
  contributions: () => request('GET', '/api/contributions'),
  car: () => read('/api/car'),
  addCar: (kind, item) => request('POST', `/api/car/${kind}`, item),
  updateCar: (kind, id, item) => request('PUT', `/api/car/${kind}/${id}`, item),
  removeCar: (kind, id) => request('DELETE', `/api/car/${kind}/${id}`),
  tariffs: () => request('GET', '/api/tariffs'),
  addTariff: (supply, tariff) => request('POST', `/api/tariffs/${supply}`, tariff),
  updateTariff: (supply, id, tariff) => request('PUT', `/api/tariffs/${supply}/${id}`, tariff),
  removeTariff: (supply, id) => request('DELETE', `/api/tariffs/${supply}/${id}`),
  addMember: (member) => request('POST', '/api/members', member),
  updateMember: (id, member) => request('PUT', `/api/members/${id}`, member),
  removeMember: (id) => request('DELETE', `/api/members/${id}`),
  savePreferences: (preferences) => request('PUT', '/api/preferences', preferences),
};
