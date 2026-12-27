async function request(method, url, body) {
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
  return result;
}

/** Failed calls throw an Error whose message is a code with a translation in "errors". */
export const api = {
  state: () => request('GET', '/api/state'),
  year: (year) => request('GET', `/api/years/${year}`),
  addMember: (name) => request('POST', '/api/members', { name }),
  updateMember: (id, name) => request('PUT', `/api/members/${id}`, { name }),
  removeMember: (id) => request('DELETE', `/api/members/${id}`),
  setOwner: (line, memberId) => request('PUT', '/api/owners', { line, memberId }),
  savePreferences: (preferences) => request('PUT', '/api/preferences', preferences),
};
