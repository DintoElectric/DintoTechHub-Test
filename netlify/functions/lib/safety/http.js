// Small helpers shared by the Netlify Functions.

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

export async function readJson(req) {
  try {
    const text = await req.text();
    return text ? JSON.parse(text) : {};
  } catch {
    throw new HttpError(400, 'Request body is not valid JSON');
  }
}

export function handleError(err) {
  if (err instanceof HttpError) return json({ error: err.message }, err.status);
  // Origin / auth library errors
  if (err && (err.name === 'AuthError' || err.name === 'MissingIdentityError')) {
    return json({ error: err.message || 'Authentication problem' }, 401);
  }
  console.error(err);
  return json({ error: 'Something went wrong on the server. Please try again.' }, 500);
}

export const intOrNull = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : null;
};
