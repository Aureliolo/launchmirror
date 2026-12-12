import { mkdir, writeFile } from 'node:fs/promises';
import { cgGet, type CgResponse } from '../src/worker/coingecko';
import { buildCohort, type CohortEnv } from '../src/worker/cohort';

const mint = process.argv[2];
const key = process.env['CG_API_KEY'];
if (!mint || !key)
  throw new Error(
    'Usage: CG_API_KEY=... tsx scripts/record-fixtures.ts <solana mint>',
  );
const env = { CG_API_KEY: key };
const token = `/onchain/networks/solana/tokens/${mint}`;
const dir = `test/fixtures/${mint}`;
await mkdir(dir, { recursive: true });

async function save(name: string, response: CgResponse): Promise<void> {
  await writeFile(
    `${dir}/${name}.json`,
    JSON.stringify(response, null, 2) + '\n',
  );
}

await save('info', await cgGet(env, `${token}/info`));
const pools = await cgGet(env, `${token}/pools`);
await save('pools', pools);
await save(
  'top_holders',
  await cgGet(env, `${token}/top_holders`, { holders: 'max' }),
);
await save(
  'holders_chart',
  await cgGet(env, `${token}/holders_chart`, { days: 30 }),
);

// The page ranks the pool with the most liquidity, so the cohort is recorded for that one.
const poolAddress = (
  pools.data as {
    data: { attributes: { address: string; reserve_in_usd: string } }[];
  }
).data.reduce<{ address: string; reserve: number } | undefined>(
  (best, pool) => {
    const reserve = Number(pool.attributes.reserve_in_usd);
    return best === undefined || reserve > best.reserve
      ? { address: pool.attributes.address, reserve }
      : best;
  },
  undefined,
)?.address;
if (!poolAddress) throw new Error('Token has no pools');
const own = await cgGet(env, `/onchain/networks/solana/pools/${poolAddress}`);
await save('pool', own);
// Runs the Worker's own cohort build and keeps every megafilter reply it reads, so tests replay the same calls.
const calls: { search: string; data: unknown }[] = [];
const store = new Map<string, string>();
const memoryKv = {
  get: (k: string) => {
    const v = store.get(k);
    return Promise.resolve(v === undefined ? null : JSON.parse(v));
  },
  put: (k: string, v: string) => {
    store.set(k, v);
    return Promise.resolve();
  },
} as unknown as CohortEnv['WATCH'];
const recordingFetch = (async (url: URL, init?: RequestInit) => {
  const response = await fetch(url, init);
  if (url.pathname.endsWith('/megafilter'))
    calls.push({ search: url.search, data: await response.clone().json() });
  return response;
}) as typeof fetch;
const times: string[] = [];
await buildCohort(
  { ...env, WATCH: memoryKv },
  poolAddress,
  recordingFetch,
  () => {
    const now = new Date();
    times.push(now.toISOString());
    return now;
  },
);
await writeFile(
  `${dir}/megafilter.json`,
  JSON.stringify({ times, calls }, null, 2) + '\n',
);
