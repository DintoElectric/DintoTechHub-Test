// Small helpers shared by the Drawings function.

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

// Raw bytes (one piece of a drawing). Pieces are cached privately by the browser for an hour.
export const binary = (bytes) =>
  new Response(bytes, {
    status: 200,
    headers: { 'content-type': 'application/octet-stream', 'cache-control': 'private, max-age=3600' },
  });

export async function readJson(req) {
  try {
    const text = await req.text();
    return text ? JSON.parse(text) : {};
  } catch {
    throw new HttpError(400, 'Request body is not valid JSON.');
  }
}

export function handleError(err) {
  if (err instanceof HttpError) return json({ error: err.message }, err.status);
  console.error(err);
  return json({ error: 'Something went wrong on the server. Please try again.' }, 500);
}

// Blobs wants an ArrayBuffer; a Node Buffer is a view into a bigger one.
export const toArrayBuffer = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
