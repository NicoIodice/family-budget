import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ROOT } from './config.js';
import { ValidationError } from './schema.js';

const PUBLIC_DIR = path.join(ROOT, 'public');
const MAX_BODY = 100_000;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};
const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-cache',
};

function send(response, status, body, type = 'application/json; charset=utf-8') {
  response.writeHead(status, { ...HEADERS, 'Content-Type': type });
  response.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

async function readBody(request) {
  // Requiring JSON makes browsers block writes coming from other websites.
  if (!request.headers['content-type']?.startsWith('application/json')) {
    throw new ValidationError('invalidRequest', 415);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw new ValidationError('invalidRequest', 413);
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

async function handleApi(store, request, response, pathname) {
  const route = `${request.method} ${pathname}`;
  const year = /^GET \/api\/years\/(\d{4})$/.exec(route);
  const member = /^(PUT|DELETE) \/api\/members\/([\w-]+)$/.exec(route);

  if (route === 'GET /api/state') {
    const [config, years] = await Promise.all([store.getConfig(), store.listYears()]);
    return send(response, 200, { config, years });
  }
  if (year) {
    const data = await store.getYear(Number(year[1]));
    if (!data) throw new ValidationError('yearNotFound', 404);
    return send(response, 200, data);
  }
  if (route === 'POST /api/members') {
    return send(response, 201, await store.addMember(await readBody(request)));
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

export function createApp(store) {
  return createServer(async (request, response) => {
    try {
      if (!isLocal(request)) throw new ValidationError('forbidden', 403);
      let pathname;
      try {
        pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      } catch {
        throw new ValidationError('invalidRequest');
      }
      if (pathname.startsWith('/api/')) await handleApi(store, request, response, pathname);
      else await handleStatic(request, response, pathname);
    } catch (error) {
      if (!(error instanceof ValidationError)) console.error(error);
      send(response, error.status ?? 500, { error: error.code && error.status ? error.code : 'serverError' });
    }
  });
}
