import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { DISTRICTS } from './catalog.js';
import { ROOT } from './config.js';
import { MAX_PICTURE } from './pictures.js';
import { ValidationError } from './schema.js';

const PUBLIC_DIR = path.join(ROOT, 'public');
const MAX_BODY = 100_000;
const MAX_WITH_PICTURE = MAX_BODY + MAX_PICTURE * 1.4; // in base64 a picture takes a third more
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};
const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-cache',
};

function send(response, status, body, type = 'application/json; charset=utf-8') {
  const undo = status < 300 ? response.keepChange?.() : null;
  response.writeHead(status, { ...HEADERS, 'Content-Type': type, ...(undo && { 'X-Undo': undo }) });
  response.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

async function readBody(request, limit = MAX_BODY) {
  // Requiring JSON makes browsers block writes coming from other websites.
  if (!request.headers['content-type']?.startsWith('application/json')) {
    throw new ValidationError('invalidRequest', 415);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new ValidationError('invalidRequest', 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ValidationError('invalidRequest');
  }
}

/** The data is private: only answer pages opened from this computer. */
function isLocal({ headers }) {
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
  if (!local.test(headers.host ?? '')) return false;
  return !headers.origin || headers.origin === `http://${headers.host}`;
}

async function handleApi(store, today, request, response, { pathname, query }) {
  const route = `${request.method} ${pathname}`;
  const now = () => (today ? new Date(`${today}T12:00:00`) : new Date());
  const year = /^GET \/api\/years\/(\d{4})$/.exec(route);
  const close = /^POST \/api\/years\/(\d{4})\/(close|reopen)$/.exec(route);
  const plan = /^POST \/api\/years\/(\d{4})\/plan$/.exec(route);
  const closing = /^GET \/api\/years\/(\d{4})\/closing$/.exec(route);
  const undo = /^POST \/api\/undo\/([\w-]+)$/.exec(route);
  const expenses = /^GET \/api\/expenses\/(\d{4})$/.exec(route);
  const food = /^(POST|PUT|DELETE) \/api\/expenses\/(\d{4})\/food(?:\/([\w-]+))?$/.exec(route);
  const receipt = /^PUT \/api\/expenses\/(\d{4})\/food\/([\w-]+)\/items$/.exec(route);
  const bill = /^PUT \/api\/expenses\/(\d{4})\/bills\/([a-z]+)\/([\w-]+)\/(1[0-2]|[1-9])$/.exec(route);
  const reading = /^(POST|PUT|DELETE) \/api\/readings\/([a-z]+)(?:\/([\w-]+))?$/.exec(route);
  const tariff = /^(POST|PUT|DELETE) \/api\/tariffs\/([a-z]+)(?:\/([\w-]+))?$/.exec(route);
  const car = /^(POST|PUT|DELETE) \/api\/car\/([a-z]+)(?:\/([\w-]+))?$/.exec(route);
  const item = /^(POST|PUT|DELETE) \/api\/household\/([a-z]+)(?:\/([\w-]+))?$/.exec(route);
  const end = /^POST \/api\/household\/contracts\/([\w-]+)\/end$/.exec(route);
  const pending = /^GET \/api\/household\/contracts\/([\w-]+)\/pending$/.exec(route);
  const picture = /^(PUT|DELETE) \/api\/images\/([a-z]+)\/([\w-]+)$/.exec(route);
  const shown = /^GET \/api\/images\/([a-z]+)\/([\w-]+)\/([\w-]+)$/.exec(route);
  const member = /^(PUT|DELETE) \/api\/members\/([\w-]+)$/.exec(route);

  if (route === 'GET /api/state') {
    const [config, household, pictures, years, expenseYears, folders] = await Promise.all([store.getConfig(), store.getHousehold(), store.getPictures(), store.listYears(), store.listExpenseYears(), store.listFolders()]);
    return send(response, 200, { config, household, pictures, years, expenseYears, folders, today });
  }
  if (year) {
    const data = await store.getYear(Number(year[1]));
    if (!data) throw new ValidationError('yearNotFound', 404);
    return send(response, 200, data);
  }
  if (close) {
    await readBody(request);
    if (close[2] === 'reopen') return send(response, 200, await store.reopenYear(Number(close[1])));
    const problem = await store.closingProblem(Number(close[1]), now());
    if (problem) throw new ValidationError(problem, 409);
    return send(response, 200, await store.closeYear(Number(close[1])));
  }
  if (plan) {
    await readBody(request);
    return send(response, 200, await store.startPlan(Number(plan[1]), now()));
  }
  if (route === 'PUT /api/archive') {
    return send(response, 200, await store.archiveYears((await readBody(request))?.years, now()));
  }
  if (closing) {
    return send(response, 200, await store.getClosing(Number(closing[1])));
  }
  if (undo) {
    await readBody(request);
    await store.undo(undo[1]);
    return send(response, 200, {});
  }
  if (expenses) {
    return send(response, 200, await store.getExpenses(Number(expenses[1])));
  }
  if (route === 'GET /api/receipts') {
    return send(response, 200, await store.listReceipts({ archive: query.has('archive') }));
  }
  if (receipt) {
    return send(response, 200, await store.saveReceipt(Number(receipt[1]), receipt[2], (await readBody(request))?.items));
  }
  if (food) {
    const [, method, foodYear, id] = food;
    if (method === 'POST' && !id) {
      return send(response, 201, await store.addFood(Number(foodYear), await readBody(request)));
    }
    if (method === 'PUT' && id) {
      return send(response, 200, await store.updateFood(Number(foodYear), id, await readBody(request)));
    }
    if (method === 'DELETE' && id) {
      await store.removeFood(Number(foodYear), id);
      return send(response, 200, {});
    }
  }
  if (reading) {
    const [, method, meter, id] = reading;
    if (method === 'POST' && !id) return send(response, 201, await store.addReading(meter, await readBody(request)));
    if (method === 'PUT' && id) return send(response, 200, await store.updateReading(meter, id, await readBody(request)));
    if (method === 'DELETE' && id) {
      await store.removeReading(meter, id);
      return send(response, 200, {});
    }
  }
  if (route === 'GET /api/catalog') {
    return send(response, 200, await store.getCatalog());
  }
  if (route === 'GET /api/places') {
    return send(response, 200, DISTRICTS);
  }
  if (end) {
    return send(response, 200, await store.endContract(end[1], await readBody(request)));
  }
  if (pending) {
    return send(response, 200, await store.getPendingBills(pending[1]));
  }
  if (route === 'GET /api/contributions') {
    return send(response, 200, await store.getContributions());
  }
  if (item) {
    const [, method, list, id] = item;
    if (method === 'POST' && !id) return send(response, 201, await store.addHouseholdItem(list, await readBody(request, MAX_WITH_PICTURE)));
    if (method === 'PUT' && id) return send(response, 200, await store.updateHouseholdItem(list, id, await readBody(request)));
    if (method === 'DELETE' && id) {
      await store.removeHouseholdItem(list, id);
      return send(response, 200, {});
    }
  }
  if (shown) {
    const { type, bytes } = await store.getPicture(...shown.slice(1));
    return send(response, 200, bytes, type);
  }
  if (picture) {
    const [, method, list, id] = picture;
    if (method === 'PUT') return send(response, 200, await store.savePicture(list, id, (await readBody(request, MAX_WITH_PICTURE))?.image));
    await store.removePicture(list, id);
    return send(response, 200, {});
  }
  if (route === 'GET /api/car') {
    return send(response, 200, await store.getCar());
  }
  if (car) {
    const [, method, list, id] = car;
    if (method === 'POST' && !id) return send(response, 201, await store.addCarEntry(list, await readBody(request)));
    if (method === 'PUT' && id) return send(response, 200, await store.updateCarEntry(list, id, await readBody(request)));
    if (method === 'DELETE' && id) {
      await store.removeCarEntry(list, id);
      return send(response, 200, {});
    }
  }
  if (route === 'GET /api/tariffs') {
    return send(response, 200, await store.getTariffs());
  }
  if (tariff) {
    const [, method, supply, id] = tariff;
    if (method === 'POST' && !id) return send(response, 201, await store.addTariff(supply, await readBody(request)));
    if (method === 'PUT' && id) return send(response, 200, await store.updateTariff(supply, id, await readBody(request)));
    if (method === 'DELETE' && id) {
      await store.removeTariff(supply, id);
      return send(response, 200, {});
    }
  }
  if (bill) {
    const [, billYear, kind, houseId, month] = bill;
    return send(response, 200, await store.updateBill(Number(billYear), kind, houseId, Number(month) - 1, await readBody(request)));
  }
  if (route === 'POST /api/members') {
    return send(response, 201, await store.addMember(await readBody(request, MAX_WITH_PICTURE)));
  }
  if (member?.[1] === 'PUT') {
    return send(response, 200, await store.updateMember(member[2], await readBody(request)));
  }
  if (member?.[1] === 'DELETE') {
    await store.removeMember(member[2]);
    return send(response, 200, {});
  }
  if (route === 'PUT /api/owners') {
    const { line, memberId } = (await readBody(request)) ?? {};
    return send(response, 200, await store.setOwner(line, memberId));
  }
  if (route === 'PUT /api/preferences') {
    return send(response, 200, await store.updatePreferences(await readBody(request)));
  }
  throw new ValidationError('notFound', 404);
}

async function handleStatic(request, response, pathname) {
  if (request.method !== 'GET') throw new ValidationError('notFound', 404);
  const file = path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname);
  const type = TYPES[path.extname(file)];
  if (!type || !file.startsWith(PUBLIC_DIR + path.sep)) throw new ValidationError('notFound', 404);
  let content;
  try {
    content = await readFile(file);
  } catch {
    throw new ValidationError('notFound', 404);
  }
  send(response, 200, content, type);
}

/** today ("2030-01-01") replaces the real date, for the demo and the tests. */
export function createApp(store, { today = null } = {}) {
  return createServer(async (request, response) => {
    try {
      if (!isLocal(request)) throw new ValidationError('forbidden', 403);
      let pathname;
      let query;
      try {
        const address = new URL(request.url, 'http://localhost');
        pathname = decodeURIComponent(address.pathname);
        query = address.searchParams;
      } catch {
        throw new ValidationError('invalidRequest');
      }
      const api = () => handleApi(store, today, request, response, { pathname, query });
      if (/^\/api\/(undo|preferences|years)/.test(pathname) || (pathname.startsWith('/api/') && request.method === 'GET')) await api();
      else if (pathname.startsWith('/api/')) {
        await store.recordChange((keep) => {
          response.keepChange = keep;
          return api();
        });
      }
      else await handleStatic(request, response, pathname);
    } catch (error) {
      if (!(error instanceof ValidationError)) console.error(error);
      send(response, error.status ?? 500, { error: error.code && error.status ? error.code : 'serverError' });
    }
  });
}
