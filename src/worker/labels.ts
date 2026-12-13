import type { ActivityRow } from '../shared/activity';
import type { Snapshot } from '../shared/watch-diff';
import { cgGet } from './coingecko';
import type { Env } from './index';
import { dig, str } from './mirror';
import { isOffensive } from './offensive';

export interface TokenMeta {
  readonly name?: string;
  readonly symbol?: string;
  readonly image?: string;
}

type LabelEnv = Pick<Env, 'CG_API_KEY' | 'WATCH'>;

const metaKey = (mint: string): string => `meta:${mint}`;

const present = (key: keyof TokenMeta, value: string | null): TokenMeta =>
  value === null ? {} : { [key]: value };

async function fetchMeta(
  env: LabelEnv,
  mint: string,
  fetchFn: typeof fetch,
): Promise<TokenMeta> {
  const { data } = await cgGet(
    env,
    `/onchain/networks/solana/tokens/${mint}/info`,
    {},
    fetchFn,
  );
  const get = (key: string) => str(dig(data, 'data', 'attributes', key));
  return {
    ...present('name', get('name')),
    ...present('symbol', get('symbol')),
    ...present('image', get('image_url')),
  };
}

/** Keeps a token's name, ticker and logo with its watch record. A failed read leaves it for the lazy fill. */
export async function storeMeta(
  env: LabelEnv,
  mint: string,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  try {
    await env.WATCH.put(
      metaKey(mint),
      JSON.stringify(await fetchMeta(env, mint, fetchFn)),
    );
  } catch {
    // Only a label, so the watch itself goes ahead without it.
  }
}

/** Keeps the label the snapshot already read, so the home log never needs a CoinGecko call. */
export async function storeSnapshotMeta(
  env: LabelEnv,
  mint: string,
  snapshot: Pick<Snapshot, 'name' | 'symbol' | 'image'>,
): Promise<void> {
  const { name, symbol, image } = snapshot;
  await env.WATCH.put(
    metaKey(mint),
    JSON.stringify({
      ...present('name', name ?? null),
      ...present('symbol', symbol ?? null),
      ...present('image', image ?? null),
    }),
  );
}

/** Brings the home log's logo for a watched token in line with the one the token page just showed. */
export async function syncMetaImage(
  env: LabelEnv,
  mint: string,
  image: string | null,
): Promise<void> {
  if (image === null) return;
  const meta = await env.WATCH.get<TokenMeta>(metaKey(mint), 'json');
  if (meta === null || meta.image === image) return;
  await env.WATCH.put(metaKey(mint), JSON.stringify({ ...meta, image }));
}

/**
 * Gives each row its token's name, ticker and logo from the kept labels.
 * An offensive name leaves the row with the short mint only.
 */
export async function labelRows(
  env: LabelEnv,
  rows: readonly ActivityRow[],
): Promise<ActivityRow[]> {
  const mints = [...new Set(rows.map((row) => row.mint))];
  const metas = new Map<string, TokenMeta>();
  await Promise.all(
    mints.map(async (mint) => {
      const meta = await env.WATCH.get<TokenMeta>(metaKey(mint), 'json');
      if (meta !== null) metas.set(mint, meta);
    }),
  );
  return rows.map((row) => {
    const { at, mint, text } = row;
    const meta = metas.get(mint) ?? {
      ...(row.name === undefined ? {} : { name: row.name }),
      ...(row.image === undefined ? {} : { image: row.image }),
    };
    return {
      at,
      mint,
      text,
      ...(isOffensive(meta.name, meta.symbol) ? {} : meta),
    };
  });
}
