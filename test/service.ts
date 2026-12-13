// A fake fetch for the service clients: every request is answered here and
// recorded; nothing reaches the network.
export interface Call {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body: any;
}

export function fakeFetch(answer: (call: Call) => { status?: number; json: unknown }) {
  const calls: Call[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: new URL(String(input)),
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    };
    calls.push(call);
    const { status = 200, json } = answer(call);
    return new Response(JSON.stringify(json), { status });
  }) as typeof fetch;
  const where = () => calls.map((c) => c.url.host + c.url.pathname);
  return { fn, calls, where };
}
