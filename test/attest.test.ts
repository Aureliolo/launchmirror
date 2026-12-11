import { describe, expect, it } from 'vitest';
import {
  buildMemo,
  formatMemo,
  parseMemo,
  sha256Hex,
  textMatchesMemo,
} from '../src/shared/attest';

const MINT = 'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump';
const HASH = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

describe('attest', () => {
  it('hashes text as sha256 hex of its UTF-8 bytes', async () => {
    expect(await sha256Hex('abc')).toBe(HASH);
  });

  it('round-trips a memo', async () => {
    const memo = await buildMemo(MINT, 'abc');
    expect(memo).toBe(`launchmirror:v1:${MINT}:${HASH}`);
    expect(parseMemo(memo)).toEqual({ mint: MINT, textHash: HASH });
    expect(formatMemo({ mint: MINT, textHash: HASH })).toBe(memo);
  });

  it.each([
    ['empty', ''],
    ['another prefix', `other:v1:${MINT}:${HASH}`],
    ['another version', `launchmirror:v2:${MINT}:${HASH}`],
    ['missing hash', `launchmirror:v1:${MINT}`],
    ['short hash', `launchmirror:v1:${MINT}:${HASH.slice(1)}`],
    ['upper-case hash', `launchmirror:v1:${MINT}:${HASH.toUpperCase()}`],
    ['non-hex hash', `launchmirror:v1:${MINT}:${'g'.repeat(64)}`],
    [
      'mint with a character outside base58',
      `launchmirror:v1:${MINT.replace('D', '0')}:${HASH}`,
    ],
    ['mint too short', `launchmirror:v1:abc:${HASH}`],
    ['trailing text', `launchmirror:v1:${MINT}:${HASH} extra`],
    ['leading text', ` launchmirror:v1:${MINT}:${HASH}`],
    ['extra field', `launchmirror:v1:${MINT}:${HASH}:1`],
  ])('rejects a memo with %s', (_name, memo) => {
    expect(parseMemo(memo)).toBeNull();
  });

  it('matches only the exact text', async () => {
    const attestation = { mint: MINT, textHash: HASH };
    expect(await textMatchesMemo('abc', attestation)).toBe(true);
    expect(await textMatchesMemo('abc ', attestation)).toBe(false);
  });
});
