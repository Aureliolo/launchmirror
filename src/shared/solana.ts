export type Cluster = 'mainnet-beta' | 'devnet';

// api.mainnet-beta.solana.com answers 403 to any request with an Origin header, so the browser needs publicnode, which allows every origin.
// Neither official host takes Cloudflare Worker requests, so RPC runs in the browser or in scripts.
export const RPC_URL: Readonly<Record<Cluster, string>> = {
  'mainnet-beta': 'https://solana-rpc.publicnode.com',
  devnet: 'https://api.devnet.solana.com',
};

// The public hosts answer a burst of calls with 429, so rpcCall waits and retries.
const ATTEMPTS = 4;

export const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';

interface RpcBody {
  readonly result?: unknown;
  readonly error?: { readonly message?: string };
}

export class RpcError extends Error {
  constructor(
    readonly cluster: Cluster,
    readonly method: string,
    readonly detail: string,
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
  retryDelayMs = 500,
): Promise<unknown> {
  const init = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  };
  const send = () =>
    fetchFn(RPC_URL[cluster], init).catch(
      (error: unknown) =>
        new RpcError(
          cluster,
          method,
          error instanceof Error ? error.message : String(error),
        ),
    );
  let response = await send();
  for (let attempt = 1; attempt < ATTEMPTS; attempt++) {
    if (
      !(response instanceof RpcError) &&
      response.status !== 429 &&
      response.status < 500
    )
      break;
    await new Promise((done) => setTimeout(done, retryDelayMs * attempt));
    response = await send();
  }
  if (response instanceof RpcError) throw response;
  if (!response.ok)
    throw new RpcError(cluster, method, String(response.status));
  const body = JSON.parse(await response.text()) as RpcBody;
  if (body.error !== undefined)
    throw new RpcError(cluster, method, body.error.message ?? 'unknown error');
  return body.result;
}
