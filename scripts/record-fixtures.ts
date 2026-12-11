import { mkdir, writeFile } from 'node:fs/promises';
import { cgGet, cgGetAllPages, type CgResponse } from '../src/worker/coingecko';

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

// The launch week is the 168 hours centred on the main pool's creation time.
const pool = (
  pools.data as {
    data: {
      relationships: { dex: { data: { id: string } } };
      attributes: { pool_created_at: string };
    }[];
  }
).data[0];
if (!pool) throw new Error('Token has no pools');
const ageHours =
  (Date.now() - Date.parse(pool.attributes.pool_created_at)) / 3_600_000;
await save(
  'megafilter',
  await cgGetAllPages(env, '/onchain/pools/megafilter', {
    networks: 'solana',
    dexes: pool.relationships.dex.data.id,
    pool_created_hour_min: Math.max(0, Math.floor(ageHours - 84)),
    pool_created_hour_max: Math.ceil(ageHours + 84),
    sort: 'reserve_in_usd_desc',
  }),
);
