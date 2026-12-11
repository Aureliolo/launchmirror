const BASE = 'https://pro-api.coingecko.com/api/v3';
// A visitor request must never wait long on a rate limit.
const MAX_RETRY_SECONDS = 10;

export interface CgEnv {
  readonly CG_API_KEY: string;
}

export interface CgResponse {
  readonly data: unknown;
  readonly endpoint: string;
  readonly fetchedAt: string;
}

export class CoinGeckoError extends Error {
  constructor(
    readonly status: number,
    readonly endpoint: string,
  ) {
    super(`CoinGecko ${endpoint} returned ${String(status)}`);
    this.name = 'CoinGeckoError';
  }
}

export async function cgGet(
  env: CgEnv,
  path: string,
  query: Readonly<Record<string, string | number>> = {},
  fetchFn: typeof fetch = fetch,
): Promise<CgResponse> {
  const url = new URL(BASE + path);
  for (const [key, value] of Object.entries(query))
    url.searchParams.set(key, String(value));
  const request = () =>
    fetchFn(url, { headers: { 'x-cg-pro-api-key': env.CG_API_KEY } });

  let response = await request();
  if (response.status === 429) {
    const wait = Math.min(
      Number(response.headers.get('retry-after')) || 1,
      MAX_RETRY_SECONDS,
    );
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    response = await request();
  }
  if (!response.ok) throw new CoinGeckoError(response.status, path);
  return {
    data: await response.json(),
    endpoint: path,
    fetchedAt: new Date().toISOString(),
  };
}

const MAX_PAGES = 30;

/** Fetches every page of a list endpoint whose body is { data: [...] }. */
export async function cgGetAllPages(
  env: CgEnv,
  path: string,
  query: Readonly<Record<string, string | number>> = {},
  fetchFn: typeof fetch = fetch,
): Promise<CgResponse> {
  const items: unknown[] = [];
  let meta: CgResponse | undefined;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const response = await cgGet(env, path, { ...query, page }, fetchFn);
    meta ??= response;
    const batch = (response.data as { data?: unknown }).data;
    if (!Array.isArray(batch) || batch.length === 0) break;
    items.push(...(batch as unknown[]));
  }
  return {
    data: { data: items },
    endpoint: path,
    fetchedAt: meta?.fetchedAt ?? new Date().toISOString(),
  };
}
