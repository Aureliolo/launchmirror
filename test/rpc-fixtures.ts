/// <reference types="vite/client" />
import type { Cluster } from '../src/shared/solana';

const files = import.meta.glob<unknown>('./fixtures/rpc/*/*.json', {
  eager: true,
  import: 'default',
});

export type FixtureOverride = (
  cluster: Cluster,
  method: string,
  key: string,
) => unknown;

interface RpcRequest {
  readonly cluster: Cluster;
  readonly method: string;
  readonly params: readonly unknown[];
}

export function parseRequest(
  input: string | URL | Request,
  init: RequestInit | undefined,
): RpcRequest {
  const url =
    typeof input === 'string' ? input : 'url' in input ? input.url : input.href;
  const body = JSON.parse(
    typeof init?.body === 'string' ? init.body : '{}',
  ) as {
    method: string;
    params: unknown[];
  };
  return {
    cluster: url.includes('devnet') ? 'devnet' : 'mainnet-beta',
    method: body.method,
    params: body.params,
  };
}

/** Serves recorded RPC responses by cluster, method and first parameter. */
export function fixtureFetch(override?: FixtureOverride): typeof fetch {
  return (input, init) => {
    const { cluster, method, params } = parseRequest(input, init);
    const key = typeof params[0] === 'string' ? params[0] : 'latest';
    const found =
      override?.(cluster, method, key) ??
      files[`./fixtures/rpc/${cluster}/${method}-${key}.json`];
    if (found === undefined)
      throw new Error(`no fixture for ${cluster} ${method} ${key}`);
    return Promise.resolve(Response.json(found));
  };
}

export function recorded(
  cluster: Cluster,
  method: string,
  key: string,
): unknown {
  return files[`./fixtures/rpc/${cluster}/${method}-${key}.json`];
}
