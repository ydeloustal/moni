/**
 * `fetch` with a deadline for the whole answer (headers and body). Used for every request of the accounts:
 * the sync Edge Function and Supabase Auth (sign-in, token refresh). A request that never answers would
 * otherwise block the automatic sync, which waits for it.
 */

/** Longest wait for one request, answer included: past it, the request is dropped (retried later). */
export const REQUEST_TIMEOUT_MS = 25_000;

/** A request that got no complete answer in time. The automatic sync treats it as a passing failure. */
export class RequestTimeoutError extends Error {
  constructor() {
    super('Request timed out.');
    this.name = 'TimeoutError';
  }
}

/** Statuses whose Response must have no body. */
const NO_BODY = new Set([101, 204, 205, 304]);

export async function fetchWithTimeout(
  input: Parameters<typeof fetch>[0],
  init: RequestInit = {},
): Promise<Response> {
  const controller = new AbortController();
  const outer = init.signal;
  const forward = () => controller.abort();
  if (outer?.aborted) controller.abort();
  else outer?.addEventListener('abort', forward);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(input, { ...init, signal: controller.signal });
    // The body is read here, under the same deadline: a server that sends headers then stalls is dropped too.
    const body = await response.text();
    return new Response(NO_BODY.has(response.status) ? null : body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  } catch (error) {
    if (timedOut) throw new RequestTimeoutError();
    throw error;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', forward);
  }
}
