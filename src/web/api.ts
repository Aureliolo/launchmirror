import type { Figure } from '../shared/evidence';
import type { Alert, Snapshot } from '../shared/watch-diff';

export type Cluster = 'mainnet-beta' | 'devnet';

export interface Mirror {
  readonly mint: string;
  readonly name: string | null;
  readonly symbol: string | null;
  readonly image: string | null;
  readonly launchpad: {
    readonly dexId: string | null;
    readonly graduated: boolean | null;
  };
  readonly mainPool: {
    readonly address: string;
    readonly dex: string | null;
    readonly createdAt: string | null;
  } | null;
  readonly figures: readonly Figure[];
  readonly skipped: readonly string[];
}

export interface CohortResult {
  readonly dex: string;
  readonly window: { readonly from: string; readonly to: string };
  readonly peers: Figure;
  readonly capped: boolean;
  readonly ranks: readonly Figure[];
  readonly status: 'ranked' | 'too_small';
}

export interface SeededPoint {
  readonly day: string;
  readonly seeded: true;
  readonly holders: Figure;
}

export interface WatchData {
  readonly mint: string;
  readonly seeded: readonly SeededPoint[];
  readonly snapshots: readonly Snapshot[];
  readonly alerts: readonly Alert[];
}

export type SignerMatch =
  'update_authority' | 'mint_authority' | 'creator' | 'none';

export interface VerifyResult {
  readonly mint: string;
  readonly cluster: Cluster;
  readonly signature: string;
  readonly memo: { readonly mint: string; readonly textHash: string };
  readonly textHash: string;
  readonly signer: string;
  readonly signerMatches: SignerMatch;
  readonly textMatches: boolean | null;
  readonly note: string;
}

/** Wallet signing sits behind this so src/web/sign.ts can be wired in with one line in app.tsx. */
export interface WalletChoice {
  readonly name: string;
}

export interface MemoSigner {
  readonly wallets: () => readonly WalletChoice[];
  /** Signs the memo for this mint and update text and resolves the base58 signature. */
  readonly sign: (
    wallet: WalletChoice,
    cluster: Cluster,
    mint: string,
    text: string,
  ) => Promise<string>;
}

export const unwiredSigner: MemoSigner = {
  wallets: () => [],
  sign: () => Promise.reject(new Error('Wallet signing is not available.')),
};

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function plain(status: number): string {
  if (status === 400) return 'That request was not valid. Check the address.';
  if (status === 404) return 'CoinGecko has no data for that token.';
  if (status === 422) return 'That transaction is not a Launchmirror update.';
  if (status === 429 || status === 503)
    return 'Too many requests right now. Wait a minute and try again.';
  return 'CoinGecko or the network did not answer. Try again in a moment.';
}

async function request<T>(
  fetchFn: typeof fetch,
  path: string,
  init?: RequestInit,
): Promise<T> {
  let response: Response;
  try {
    response = await fetchFn(path, init);
  } catch {
    throw new ApiError(0, plain(0));
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: unknown;
    } | null;
    const detail = typeof body?.error === 'string' ? ` (${body.error})` : '';
    throw new ApiError(response.status, plain(response.status) + detail);
  }
  return (await response.json()) as T;
}

const q = (params: Record<string, string>): string =>
  new URLSearchParams(params).toString();

export const getMirror = (fetchFn: typeof fetch, mint: string) =>
  request<Mirror>(fetchFn, `/api/mirror?${q({ mint })}`);

/** Resolves null when the worker does not serve the cohort route, so the page hides the section. */
export const getCohort = (
  fetchFn: typeof fetch,
  pool: NonNullable<Mirror['mainPool']>,
): Promise<CohortResult | null> =>
  request<CohortResult | null>(
    fetchFn,
    `/api/cohort?${q({ dex: pool.dex ?? '', created: pool.createdAt ?? '', pool: pool.address })}`,
  ).catch((error: unknown) => {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  });

/** Resolves null when the mint is not on the watch list. */
export async function getWatch(
  fetchFn: typeof fetch,
  mint: string,
): Promise<WatchData | null> {
  try {
    return await request<WatchData>(fetchFn, `/api/watch?${q({ mint })}`);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export const addWatch = (fetchFn: typeof fetch, mint: string) =>
  request<{ added: boolean }>(fetchFn, '/api/watch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mint }),
  });

export const runWatch = (fetchFn: typeof fetch, mint: string) =>
  request<{ alerts: readonly Alert[] }>(
    fetchFn,
    `/api/watch/run?${q({ mint })}`,
    { method: 'POST' },
  );

export const getVerify = (
  fetchFn: typeof fetch,
  sig: string,
  cluster: Cluster,
  text?: string,
) =>
  request<VerifyResult>(
    fetchFn,
    `/api/verify?${q(text === undefined ? { sig, cluster } : { sig, cluster, text })}`,
  );
