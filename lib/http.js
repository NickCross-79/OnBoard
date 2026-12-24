/* Request and response helpers shared by the API. */

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

/** A setup problem. `message` is only logged. */
export class ConfigError extends Error {}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export async function readJson(request, limit = 20_000) {
  if (!(request.headers.get('content-type') || '').includes('application/json')) {
    throw new HttpError(415, 'Expected a JSON request body.');
  }
  const text = await request.text();
  if (text.length > limit) throw new HttpError(413, 'Request body is too large.');
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new HttpError(400, 'Request body is not valid JSON.');
  }
}

export function clientIp(request) {
  const fwd = request.headers.get('x-forwarded-for');
  return (fwd ? fwd.split(',')[0] : request.headers.get('x-real-ip') || 'unknown').trim();
}

/** Wrap a handler so thrown errors become JSON responses. */
export function handle(fn) {
  return async (request) => {
    try {
      return await fn(request);
    } catch (err) {
      if (err instanceof HttpError) {
        return json({ error: err.message, ...(err.details ? { details: err.details } : {}), ...(err.own === undefined ? {} : { own: err.own }) }, err.status);
      }
      if (err instanceof ConfigError) {
        console.error('[onboard]', err.message);
        return json({ error: 'OnBoard isn\'t set up yet. Please try again later.' }, 503);
      }
      console.error('[onboard] Unhandled error', err);
      return json({ error: 'Something went wrong. Please try again.' }, 500);
    }
  };
}
