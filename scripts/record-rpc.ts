// Records the RPC fixtures under test/fixtures/rpc. Needs a mainnet memo transaction signature as argv 2.
import { mkdir, writeFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { rpcCall } from '../src/shared/solana';
import { inspectMint, verifySignature } from '../src/shared/verify';

const OUT = new URL('../test/fixtures/rpc/', import.meta.url);
const MINTS = [
  'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump',
  '2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY',
  '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump',
];
const RECORDED = new Set([
  'getTransaction',
  'getAccountInfo',
  'getLatestBlockhash',
]);

function recording(): typeof fetch {
  return async (input, init) => {
    const response = await fetch(input, init);
    const body = JSON.parse(
      typeof init?.body === 'string' ? init.body : '{}',
    ) as {
      method: string;
      params: unknown[];
    };
    if (RECORDED.has(body.method)) {
      const cluster = (typeof input === 'string' ? input : '').includes(
        'devnet',
      )
        ? 'devnet'
        : 'mainnet-beta';
      const [key] = body.params;
      await mkdir(new URL(cluster + '/', OUT), { recursive: true });
      await writeFile(
        new URL(
          `${cluster}/${body.method}-${typeof key === 'string' ? key : 'latest'}.json`,
          OUT,
        ),
        JSON.stringify(await response.clone().json(), null, 2) + '\n',
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return response;
  };
}

const fetchFn = recording();
await rpcCall(
  'devnet',
  'getLatestBlockhash',
  [{ commitment: 'confirmed' }],
  fetchFn,
);
await verifySignature(process.argv[2] ?? '', 'mainnet-beta', fetchFn).catch(
  (error: unknown) => {
    console.log(String(error));
  },
);
for (const mint of MINTS)
  console.log(JSON.stringify(await inspectMint(mint, 'mainnet-beta', fetchFn)));
