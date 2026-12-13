/**
 * What the map-service clients share: how they call a server, identify the
 * app, and report a failed request.
 */

/** A request a server answered with an error. `status` is the HTTP status. */
export class HttpError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

/**
 * Whether the server turned the request away as not allowed (HTTP 401 or 403:
 * no key, a bad key, or a service the plan does not include), rather than as
 * one it could not answer. An app can take that as its cue to use another server.
 */
export const isRefusal = (err: unknown): boolean =>
  err instanceof HttpError && (err.status === 401 || err.status === 403);

/**
 * Whether the server could not be reached or could not answer just now:
 * a network failure, a timeout, a server error (5xx) or "too many requests"
 * (429, also what Stadia answers when the month's credits are spent). Unlike
 * a request the server answered as impossible (a route with no path, a bad
 * parameter), asking another server may help.
 */
export function isUnavailable(err: unknown): boolean {
  if (err instanceof HttpError) return err.status >= 500 || err.status === 429;
  const name = (err as { name?: unknown } | null)?.name;
  return name === 'TypeError' || name === 'TimeoutError' || name === 'AbortError';
}

export interface ServiceOptions {
  /**
   * Identifies your app. Sent as User-Agent outside browsers (browsers do not
   * let a page set it; they send the Referer).
   */
  userAgent?: string;
  /** Sent as a query parameter (`api_key` unless the client says otherwise), as Stadia Maps expects. */
  apiKey?: string | null;
  /**
   * Extra request headers, such as `Authorization` for your own server
   * behind a login. A header other than the simple ones makes a browser ask
   * a cross-site server's permission first, so that server must allow it (CORS).
   */
  headers?: Record<string, string>;
  /** Request timeout in ms. Default 15000. */
  timeoutMs?: number;
  /** Injected for tests or non-standard runtimes. Default: global fetch. */
  fetch?: typeof fetch;
}

const isBrowser = () => typeof (globalThis as { window?: unknown }).window !== 'undefined';

export interface Http {
  /** GET `url` with `params` and return the parsed JSON. */
  get(url: string, params: Record<string, string>, what: string): Promise<unknown>;
  /** POST `body` as JSON to `url` and return the parsed JSON. */
  post(url: string, body: unknown, what: string): Promise<unknown>;
}

export function createHttp(options: ServiceOptions, defaultTimeoutMs = 15000, keyParam = 'api_key'): Http {
  const timeoutMs = options.timeoutMs ?? defaultTimeoutMs;
  const doFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
  const identify: Record<string, string> = {
    ...(options.userAgent && !isBrowser() ? { 'User-Agent': options.userAgent } : {}),
    ...options.headers,
  };

  const urlOf = (base: string, params: Record<string, string> = {}) => {
    const url = new URL(base);
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    // As a query parameter, not a header: a header would make a browser ask
    // the server's permission before every cross-site request.
    if (options.apiKey) url.searchParams.set(keyParam, options.apiKey);
    return url;
  };

  async function send(url: URL, init: RequestInit, what: string): Promise<unknown> {
    const res = await doFetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    const data: unknown = await res.json().catch(() => null);
    if (!res.ok || data == null) {
      const reason = (data as { error?: unknown } | null)?.error;
      throw new HttpError(
        typeof reason === 'string' && reason ? `${what} failed: ${reason} (HTTP ${res.status})` : `${what} failed (HTTP ${res.status})`,
        res.status,
      );
    }
    return data;
  }

  return {
    get: (url, params, what) => send(urlOf(url, params), { headers: identify }, what),
    post: (url, body, what) =>
      send(
        urlOf(url),
        { method: 'POST', headers: { 'Content-Type': 'application/json', ...identify }, body: JSON.stringify(body) },
        what,
      ),
  };
}

/**
 * One request at a time, answers remembered by key, with an optional pause
 * between requests. Failed requests are not remembered and do not block the
 * ones behind them.
 */
export function createQueue(
  intervalMs = 0,
  now: () => number = Date.now,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
) {
  const cache = new Map<string, unknown>();
  let queue: Promise<unknown> = Promise.resolve();
  let lastRequest = -Infinity;

  return function enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
    if (cache.has(key)) return Promise.resolve(cache.get(key) as T);
    const job = queue.then(async () => {
      if (cache.has(key)) return cache.get(key) as T; // an identical request ahead of us filled it
      const wait = intervalMs - (now() - lastRequest);
      if (wait > 0) await sleep(wait);
      lastRequest = now();
      const result = await task();
      cache.set(key, result);
      return result;
    });
    queue = job.catch(() => {});
    return job;
  };
}

/** Diagonal of a box in metres, at latitude `lat`. */
export function boxExtent(lat: number, west: number, north: number, east: number, south: number): number {
  const dy = (north - south) * 110540;
  const dx = (east - west) * 111320 * Math.cos((lat * Math.PI) / 180);
  return Math.hypot(dx, dy);
}
