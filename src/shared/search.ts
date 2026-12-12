import type { Source } from './evidence';

export interface SearchHit {
  readonly mint: string;
  readonly name: string;
  readonly symbol: string | null;
  readonly image: string | null;
  readonly liquidityUsd: number | null;
}

export interface SearchList {
  readonly hits: readonly SearchHit[];
  readonly source: Source;
}

export const SEARCH_MIN = 2;
export const SEARCH_MAX = 64;

/** One word as long as a mint cannot be a name or ticker, so it is judged as an address. */
export const looksLikeAddress = (text: string): boolean =>
  text.length >= 32 && !/\s/.test(text);
