import { inspect } from 'node:util';
import {
  createKeyPairSignerFromPrivateKeyBytes,
  getAddressEncoder,
  getBase58Decoder,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type KeyPairSigner,
} from '@solana/kit';
import { describe, expect, it, vi } from 'vitest';
import { buildMemo, parseMemo } from '../src/shared/attest';
import {
  balanceLamports,
  buildCreateTokenTransaction,
  buildUpdateText,
  DEMO_SUPPLY,
  ensureToken,
  sendAndConfirm,
  signerFromSecret,
  signUpdate,
  verifyPath,
} from '../src/shared/devnet-demo';
import { RpcError } from '../src/shared/solana';
import { fixtureFetch, parseRequest, recorded } from './rpc-fixtures';

const AUTHORITY = 'GGeFJVbtpRVLPe4qzcHtPpWLdeoirt7xGrZR9q42dzTR';
const WSOL = 'So11111111111111111111111111111111111111112';
const SYSTEM = '11111111111111111111111111111111';
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const TIMING = { delayMs: 0 };
const NOW = new Date('2026-12-11T12:00:00.000Z');

function signerFrom(fill: number): Promise<KeyPairSigner> {
  return createKeyPairSignerFromPrivateKeyBytes(new Uint8Array(32).fill(fill));
}

function compiled(
  messageBytes: Parameters<
    ReturnType<typeof getCompiledTransactionMessageDecoder>['decode']
  >[0],
) {
  const message = getCompiledTransactionMessageDecoder().decode(messageBytes);
  if (!('instructions' in message)) throw new Error('not a v0 message');
  return message;
}

/** A confirmed status in the recorded getSignatureStatuses shape. */
const confirmed = {
  jsonrpc: '2.0',
  id: 1,
  result: {
    context: { slot: 1 },
    value: [
      {
        slot: 1,
        confirmations: null,
        err: null,
        confirmationStatus: 'confirmed',
      },
    ],
  },
};

/** The recorded unfunded-key rejection for sends, or an acceptance, with the supply of a fresh demo mint. */
function devnet(accepted: boolean, sent: string[] = []): typeof fetch {
  const inner = fixtureFetch((_cluster, method) => {
    if (method === 'sendTransaction')
      return accepted
        ? { jsonrpc: '2.0', id: 1, result: 'accepted' }
        : recorded('devnet', method, 'unfunded');
    if (method === 'getSignatureStatuses') return confirmed;
    if (method === 'getTokenSupply')
      return {
        ...(recorded('devnet', method, WSOL) as object),
        result: {
          context: { slot: 1 },
          value: {
            amount: String(DEMO_SUPPLY),
            decimals: 6,
            uiAmount: 1000000,
            uiAmountString: '1000000',
          },
        },
      };
    return undefined;
  });
  return (input, init) => {
    const { method, params } = parseRequest(input, init);
    if (method === 'sendTransaction') sent.push(params[0] as string);
    return inner(input, init);
  };
}

describe('buildCreateTokenTransaction', () => {
  it('creates a Token-2022 mint with metadata and mints the supply to the creator', async () => {
    const authority = await signerFrom(1);
    const mint = await signerFrom(2);
    const tx = await buildCreateTokenTransaction(authority, mint, devnet(true));
    const message = compiled(tx.messageBytes);
    expect(
      message.instructions.map(
        (ix) => message.staticAccounts[ix.programAddressIndex],
      ),
    ).toEqual([
      SYSTEM,
      TOKEN_2022,
      TOKEN_2022,
      TOKEN_2022,
      ATA_PROGRAM,
      TOKEN_2022,
    ]);
    expect(message.staticAccounts[0]).toBe(authority.address);
    expect(Object.keys(tx.signatures).sort()).toEqual(
      [authority.address, mint.address].sort(),
    );
    expect(Object.values(tx.signatures).every((sig) => sig !== null)).toBe(
      true,
    );

    const metadata = new TextDecoder().decode(message.instructions[3]?.data);
    expect(metadata).toContain('Launchmirror Demo (devnet)');
    expect(metadata).toContain('LMDEMO');

    const rent = (
      recorded('devnet', 'getMinimumBalanceForRentExemption', 'latest') as {
        result: number;
      }
    ).result;
    const create = message.instructions[0]?.data ?? new Uint8Array();
    const view = new DataView(create.buffer, create.byteOffset, create.length);
    expect(view.getBigUint64(4, true)).toBe(BigInt(rent));

    const mintTo = message.instructions[5]?.data ?? new Uint8Array();
    const amount = new DataView(
      mintTo.buffer,
      mintTo.byteOffset,
      mintTo.length,
    );
    expect(amount.getBigUint64(1, true)).toBe(DEMO_SUPPLY);
  });
});

describe('signerFromSecret', () => {
  it.each(['[12,34,56,SENTINELJSON]', '0SENTINEL0bad', 'SENTINEL\n'])(
    'never puts a malformed secret into its error: %s',
    async (secret) => {
      const error = await signerFromSecret(secret).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      for (const shown of [
        (error as Error).message,
        String(error),
        inspect(error, { depth: 10 }),
      ])
        expect(shown).not.toContain('SENTINEL');
    },
  );
});

describe('create transaction authorities', () => {
  it('names the signing key as update authority and points the metadata at the mint', async () => {
    const authority = await signerFrom(1);
    const mint = await signerFrom(2);
    const message = compiled(
      (await buildCreateTokenTransaction(authority, mint, devnet(true)))
        .messageBytes,
    );
    const accounts = (index: number) =>
      [...(message.instructions[index]?.accountIndices ?? [])].map(
        (at) => message.staticAccounts[at],
      );
    expect(accounts(3).slice(0, 3)).toEqual([
      mint.address,
      authority.address,
      mint.address,
    ]);
    const pointer = message.instructions[1]?.data ?? new Uint8Array();
    const encoder = getAddressEncoder();
    expect([...pointer.slice(2, 34)]).toEqual([
      ...encoder.encode(authority.address),
    ]);
    expect([...pointer.slice(34, 66)]).toEqual([
      ...encoder.encode(mint.address),
    ]);
  });
});

describe('ensureToken', () => {
  it('sends nothing when the mint is already known', async () => {
    const fetchFn = vi.fn<typeof fetch>();
    expect(
      await ensureToken(await signerFrom(1), WSOL, fetchFn, TIMING),
    ).toEqual({
      mint: WSOL,
      signature: null,
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('creates one mint when none is known', async () => {
    const sent: string[] = [];
    const token = await ensureToken(
      await signerFrom(1),
      undefined,
      devnet(true, sent),
      TIMING,
    );
    expect(sent).toHaveLength(1);
    expect(token.signature).toMatch(/^[1-9A-HJ-NP-Za-km-z]{64,90}$/);
    const decoded = getTransactionDecoder().decode(
      getBase64Encoder().encode(sent[0] ?? ''),
    );
    expect(Object.keys(decoded.signatures)).toContain(token.mint);
  });
});

describe('sendAndConfirm', () => {
  it('surfaces the real rejection of an unfunded key', async () => {
    const authority = await signerFrom(1);
    const tx = await buildCreateTokenTransaction(
      authority,
      await signerFrom(2),
      devnet(false),
    );
    await expect(sendAndConfirm(tx, devnet(false), TIMING)).rejects.toThrow(
      /InvalidAccountForFee|may not be used to pay/,
    );
    await expect(
      sendAndConfirm(tx, devnet(false), TIMING),
    ).rejects.toBeInstanceOf(RpcError);
  });

  it('throws when the transaction fails on chain', async () => {
    const authority = await signerFrom(1);
    const tx = await buildCreateTokenTransaction(
      authority,
      await signerFrom(2),
      devnet(true),
    );
    const failed = fixtureFetch((_cluster, method) =>
      method === 'sendTransaction'
        ? { jsonrpc: '2.0', id: 1, result: 'accepted' }
        : method === 'getSignatureStatuses'
          ? {
              ...confirmed,
              result: {
                context: { slot: 1 },
                value: [
                  {
                    slot: 1,
                    confirmations: null,
                    err: { InstructionError: [0, 'Custom'] },
                    confirmationStatus: 'confirmed',
                  },
                ],
              },
            }
          : undefined,
    );
    await expect(sendAndConfirm(tx, failed, TIMING)).rejects.toThrow(
      /InstructionError/,
    );
  });

  it('gives up when the recorded status stays empty', async () => {
    const authority = await signerFrom(1);
    const tx = await buildCreateTokenTransaction(
      authority,
      await signerFrom(2),
      devnet(true),
    );
    const pending = fixtureFetch((_cluster, method) =>
      method === 'sendTransaction'
        ? { jsonrpc: '2.0', id: 1, result: 'accepted' }
        : undefined,
    );
    await expect(sendAndConfirm(tx, pending, TIMING)).rejects.toThrow(
      /not confirmed/,
    );
  });
});

describe('update text and signing', () => {
  it('drafts from the supply with a sourced footnote', async () => {
    const text = await buildUpdateText(WSOL, devnet(true), NOW);
    expect(text).toContain('Total supply 1,000,000 [1]');
    expect(text).toContain(
      '[1] Total supply, Solana devnet RPC /devnet/getTokenSupply, fetched 11 Dec 2026 12:00 UTC',
    );
    expect(text).toContain(
      'Every number links to its Solana devnet RPC source',
    );
    expect(text).not.toContain('CoinGecko');
  });

  it('sends one memo that commits to the text and is signed by the authority', async () => {
    const authority = await signerFrom(1);
    const sent: string[] = [];
    const update = await signUpdate(
      authority,
      WSOL,
      devnet(true, sent),
      TIMING,
      NOW,
    );
    expect(update.memo).toBe(await buildMemo(WSOL, update.text));
    expect(parseMemo(update.memo)?.mint).toBe(WSOL);
    expect(sent).toHaveLength(1);
    const tx = getTransactionDecoder().decode(
      getBase64Encoder().encode(sent[0] ?? ''),
    );
    expect(tx.signatures[authority.address]).not.toBeNull();
    expect(
      getBase58Decoder().decode(
        tx.signatures[authority.address] ?? new Uint8Array(),
      ),
    ).toBe(update.signature);
    const message = compiled(tx.messageBytes);
    const [ix] = message.instructions;
    expect(message.instructions).toHaveLength(1);
    expect(message.staticAccounts[ix?.programAddressIndex ?? -1]).toBe(
      MEMO_PROGRAM,
    );
    expect(new TextDecoder().decode(ix?.data)).toBe(update.memo);
  });

  it('names the verify route on devnet', () => {
    expect(verifyPath('abc')).toBe('/verify?sig=abc&cluster=devnet');
  });
});

describe('key and balance', () => {
  it('reads a 64-byte base58 secret into the same address', async () => {
    const seed = new Uint8Array(32).fill(9);
    const expected = await createKeyPairSignerFromPrivateKeyBytes(seed);
    const secret = new Uint8Array(64);
    secret.set(seed);
    secret.set(getAddressEncoder().encode(expected.address), 32);
    expect(
      (await signerFromSecret(getBase58Decoder().decode(secret))).address,
    ).toBe(expected.address);
  });

  it('reads the balance of the recorded demo address', async () => {
    expect(await balanceLamports(AUTHORITY, devnet(true))).toBe(0n);
  });
});
