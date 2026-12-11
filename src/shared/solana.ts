export type Cluster = 'mainnet-beta' | 'devnet';

export const RPC_URL: Readonly<Record<Cluster, string>> = {
  'mainnet-beta': 'https://api.mainnet-beta.solana.com',
  devnet: 'https://api.devnet.solana.com',
};

export const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';

export function parseCluster(value: string | null): Cluster | null {
  return value === 'mainnet-beta' || value === 'devnet' ? value : null;
}

interface RpcBody {
  readonly result?: unknown;
  readonly error?: { readonly message?: string };
}

export class RpcError extends Error {
  constructor(
    readonly cluster: Cluster,
    readonly method: string,
    detail: string,
  ) {
    super(`${cluster} RPC ${method} failed: ${detail}`);
    this.name = 'RpcError';
  }
}

export async function rpcCall(
  cluster: Cluster,
  method: string,
  params: readonly unknown[],
  fetchFn: typeof fetch = fetch,
): Promise<unknown> {
  const response = await fetchFn(RPC_URL[cluster], {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!response.ok)
    throw new RpcError(cluster, method, String(response.status));
  const body = JSON.parse(await response.text()) as RpcBody;
  if (body.error !== undefined)
    throw new RpcError(cluster, method, body.error.message ?? 'unknown error');
  return body.result;
}
