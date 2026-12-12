import { hasTraded } from '../src/shared/rank';

export interface Attributes {
  address: string;
  pool_created_at: string;
  reserve_in_usd: string;
  fdv_usd: string;
  volume_usd: { h24: string };
  price_change_percentage: { h24: string };
  transactions: {
    h24: { buys: number; sells: number; unique_traders: number };
  };
}
export interface Row {
  attributes: Attributes;
}

export interface Recording {
  times: string[];
  calls: { search: string; data: { data: Row[] } }[];
}

export const seedOf = (address: string): number =>
  Array.from(address).reduce((n, ch) => n + ch.charCodeAt(0), 0);

/** The recorded pools are mostly idle, so two in three get trades worked out from their address. */
export const withTrades = (row: Row): Row => {
  const seed = seedOf(row.attributes.address);
  if (seed % 3 === 0) return row;
  const { transactions, volume_usd: volume } = row.attributes;
  return {
    attributes: {
      ...row.attributes,
      volume_usd: { ...volume, h24: String(seed * 7.5) },
      price_change_percentage: { h24: String((seed % 200) - 100) },
      transactions: {
        ...transactions,
        h24: {
          ...transactions.h24,
          buys: (seed % 40) + 1,
          sells: seed % 17,
          unique_traders: (seed % 30) + 1,
        },
      },
    },
  };
};
export const idle = (row: Row): Row => ({
  attributes: {
    ...row.attributes,
    volume_usd: { h24: '0' },
    transactions: {
      h24: {
        ...row.attributes.transactions.h24,
        buys: 0,
        sells: 0,
        unique_traders: 0,
      },
    },
  },
});
export const attributesTraded = (a: Attributes): boolean =>
  hasTraded({
    transactions24h: a.transactions.h24.buys + a.transactions.h24.sells,
    volume24h: Number(a.volume_usd.h24),
  });
export const tradedRecording = (recording: Recording): Recording => ({
  ...recording,
  calls: recording.calls.map((call) => ({
    ...call,
    data: { ...call.data, data: call.data.data.map(withTrades) },
  })),
});

/** A copy of a pool under a new address that traded in the last day. */
export const busy = (row: Row, address: string): Row => ({
  attributes: {
    ...row.attributes,
    address,
    volume_usd: { h24: '50' },
    transactions: {
      h24: {
        ...row.attributes.transactions.h24,
        buys: 5,
        sells: 2,
        unique_traders: 4,
      },
    },
  },
});
