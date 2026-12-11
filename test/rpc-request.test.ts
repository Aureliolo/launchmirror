import { describe, expect, it, vi } from 'vitest';
import { RPC_URL, RpcError, rpcCall } from '../src/shared/solana';

function sent(fetchFn: ReturnType<typeof vi.fn>, call: number) {
  const [url, init] = fetchFn.mock.calls[call] as unknown as [
    string,
    RequestInit,
  ];
  return { url, init };
}

describe('rpcCall request', () => {
  it.each([
    ['mainnet-beta', 'https://solana-rpc.publicnode.com'],
    ['devnet', 'https://api.devnet.solana.com'],
  ] as const)(
    'posts JSON-RPC to the browser-friendly %s host',
    async (cluster, host) => {
      const fetchFn = vi.fn(() =>
        Promise.resolve(Response.json({ result: 'ok' })),
      );
      await rpcCall(cluster, 'getVersion', [], fetchFn);
      const { url, init } = sent(fetchFn, 0);
      expect(url).toBe(host);
      expect(init.method).toBe('POST');
      expect(init.headers).toEqual({ 'content-type': 'application/json' });
      expect(JSON.parse(init.body as string)).toEqual({
        jsonrpc: '2.0',
        id: 1,
        method: 'getVersion',
        params: [],
      });
    },
  );

  it('retries when rate limited', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(new Response('slow down', { status: 429 }))
      .mockResolvedValueOnce(Response.json({ result: 'ok' }));
    const result = await rpcCall(
      'devnet',
      'getVersion',
      [],
      fetchFn as typeof fetch,
      1,
    );
    expect(result).toBe('ok');
    expect(sent(fetchFn, 1).url).toBe(RPC_URL.devnet);
  });

  it('retries a rejected fetch', async () => {
    const fetchFn = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('connection reset'))
      .mockResolvedValueOnce(Response.json({ result: 'ok' }));
    expect(
      await rpcCall('devnet', 'getVersion', [], fetchFn as typeof fetch, 1),
    ).toBe('ok');
  });

  it('gives up with an RpcError after four rejected fetches', async () => {
    const fetchFn = vi.fn(() => Promise.reject(new TypeError('offline')));
    const call = rpcCall('devnet', 'getVersion', [], fetchFn, 1);
    await expect(call).rejects.toBeInstanceOf(RpcError);
    await expect(call).rejects.toThrow('offline');
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });

  it('does not retry a client error', async () => {
    const fetchFn = vi.fn(() =>
      Promise.resolve(new Response('no', { status: 403 })),
    );
    await expect(
      rpcCall('devnet', 'getVersion', [], fetchFn as typeof fetch, 1),
    ).rejects.toThrow('403');
    expect(fetchFn).toHaveBeenCalledOnce();
  });
});
