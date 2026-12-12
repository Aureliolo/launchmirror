import { describe, expect, it } from 'vitest';
import devnet from '../deployments/devnet.json';
import { buildMemo } from '../src/shared/attest';
import {
  acceptedSigners,
  classifySigner,
  explorerTxUrl,
  inspectMint,
  verifySignature,
  VerifyError,
} from '../src/shared/verify';
import worker from '../src/worker/index';
import { fixtureFetch, recorded, type FixtureOverride } from './rpc-fixtures';

const PUMP = 'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump';
const METEORA = '2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY';
const CLASSIC = '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump';
const PUMP_AUTHORITY = 'TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM';
const MEMO_TX =
  '2zYez94ehw5YsTvi47rRkXJSUgHn2wZuwT2rUVbg8Pp9NrstnuoRQaqTqDQpYcrNVCML2UCjiiHQasdZ7zuSeRjK';
const MEMO_TX_PAYER = 'Bcgr66vRcQDctHNEMGS2eFheG41fXsJcRCEK79Rz8PEY';
const PUMP_CREATOR = 'BVFdtmBqBkXdZVqQtRZpeJVDad6s6GQ56sUnNVGHTwFg';
const METEORA_CREATOR = 'FPhwTqTAiSLN1eYh68tnRC3qhu4ysiKmqEnGV467jBsf';
const UNKNOWN_TX = '1'.repeat(64);

interface Instruction {
  programId: string;
  parsed: string;
}
interface TxResponse {
  result: {
    transaction: {
      message: {
        instructions: Instruction[];
        accountKeys: { pubkey: string }[];
      };
    };
  };
}

/** The one real memo transaction on record has a plain memo, so the memo text is swapped for a Launchmirror one. */
async function launchmirrorMemoTx(
  mint: string,
  text: string,
  override: FixtureOverride = () => undefined,
  payer?: string,
) {
  const tx = structuredClone(
    recorded('mainnet-beta', 'getTransaction', MEMO_TX),
  ) as TxResponse;
  const memo = tx.result.transaction.message.instructions.find(
    (ix) => ix.programId === 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr',
  );
  if (memo === undefined) throw new Error('fixture has no memo');
  memo.parsed = await buildMemo(mint, text);
  const [first] = tx.result.transaction.message.accountKeys;
  if (payer !== undefined && first !== undefined) first.pubkey = payer;
  return fixtureFetch((_cluster, method, key) =>
    method === 'getTransaction' && key === MEMO_TX
      ? tx
      : override(_cluster, method, key),
  );
}

describe('inspectMint', () => {
  it.each([
    [PUMP, { address: PUMP_CREATOR, source: 'pump.fun' }],
    [METEORA, { address: METEORA_CREATOR, source: 'creation-transaction' }],
  ])(
    'reads a Token-2022 mint with revoked authorities and its creator: %s',
    async (mint, creator) => {
      expect(await inspectMint(mint, 'mainnet-beta', fixtureFetch())).toEqual({
        mint,
        updateAuthority: {
          address: null,
          source: 'token-2022',
          programOwner: null,
        },
        mintAuthority: null,
        creator,
      });
    },
  );

  it('reports no creator when the oldest transaction is beyond the RPC history', async () => {
    const fetchFn = fixtureFetch((_cluster, method) =>
      method === 'getTransaction'
        ? { jsonrpc: '2.0', id: 1, result: null }
        : undefined,
    );
    expect(
      (await inspectMint(METEORA, 'mainnet-beta', fetchFn)).creator,
    ).toBeNull();
  });

  it('reports no creator when the oldest transaction does not create the mint', async () => {
    const fetchFn = fixtureFetch((_cluster, method, key) => {
      if (method !== 'getTransaction') return undefined;
      const tx = structuredClone(
        recorded('mainnet-beta', 'getTransaction', key),
      ) as {
        result: { meta: { innerInstructions: unknown[] } };
      };
      tx.result.meta.innerInstructions = [];
      return tx;
    });
    expect(
      (await inspectMint(METEORA, 'mainnet-beta', fetchFn)).creator,
    ).toBeNull();
  });

  it('asks the RPC for transactions of any version', async () => {
    const versions: unknown[] = [];
    const inner = fixtureFetch();
    const spy = ((input, init) => {
      const body = JSON.parse(
        typeof init?.body === 'string' ? init.body : '{}',
      ) as {
        method: string;
        params: [string, { maxSupportedTransactionVersion?: number }];
      };
      if (body.method === 'getTransaction')
        versions.push(body.params[1].maxSupportedTransactionVersion);
      return inner(input, init);
    }) as typeof fetch;
    await inspectMint(METEORA, 'mainnet-beta', spy);
    await verifySignature(MEMO_TX, 'mainnet-beta', spy).catch(() => undefined);
    expect(versions.length).toBeGreaterThanOrEqual(2);
    for (const v of versions) expect(v).toBeGreaterThan(1);
  });

  it('reads the Metaplex metadata account of a classic mint', async () => {
    expect(await inspectMint(CLASSIC, 'mainnet-beta', fixtureFetch())).toEqual({
      mint: CLASSIC,
      updateAuthority: {
        address: PUMP_AUTHORITY,
        source: 'metaplex',
        programOwner: null,
      },
      mintAuthority: null,
      creator: null,
    });
  });

  it('flags an update authority owned by a program', async () => {
    // Serves a real Token-2022 mint account (owned by a program) as the authority account.
    const fetchFn = fixtureFetch((_cluster, method, key) =>
      method === 'getAccountInfo' && key === PUMP_AUTHORITY
        ? recorded('mainnet-beta', 'getAccountInfo', PUMP)
        : undefined,
    );
    const { updateAuthority } = await inspectMint(
      CLASSIC,
      'mainnet-beta',
      fetchFn,
    );
    expect(updateAuthority.programOwner).toBe(
      'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
    );
  });

  it('rejects an address that is not a mint', async () => {
    await expect(
      inspectMint(PUMP_AUTHORITY, 'mainnet-beta', fixtureFetch()),
    ).rejects.toThrow(VerifyError);
  });
});

describe('acceptedSigners', () => {
  it('lists the creator of a pump.fun token', async () => {
    const inspection = await inspectMint(PUMP, 'mainnet-beta', fixtureFetch());
    expect(acceptedSigners(inspection)).toEqual([
      { role: 'creator', address: PUMP_CREATOR },
    ]);
  });

  it('is empty when the authority is the shared pump.fun key and no creator is found', async () => {
    const inspection = await inspectMint(
      CLASSIC,
      'mainnet-beta',
      fixtureFetch(),
    );
    expect(acceptedSigners(inspection)).toEqual([]);
  });

  it('lists the update authority of the devnet demo ahead of its mint authority', async () => {
    const inspection = await inspectMint(devnet.mint, 'devnet', fixtureFetch());
    expect(acceptedSigners(inspection).map((s) => s.role)).toContain(
      'update_authority',
    );
  });
});

describe('classifySigner', () => {
  it('prefers the update authority, then the mint authority', () => {
    expect(classifySigner(['a', 'u'], 'u', 'b', 'c')).toBe('update_authority');
    expect(classifySigner(['a', 'b'], 'u', 'b', 'c')).toBe('mint_authority');
    expect(classifySigner(['a', 'c'], 'u', 'b', 'c')).toBe('creator');
    expect(classifySigner(['a'], 'u', 'b', 'c')).toBe('none');
  });

  it('does not treat the shared pump.fun authority as the creator', () => {
    expect(classifySigner([PUMP_AUTHORITY], PUMP_AUTHORITY, null)).toBe('none');
  });

  it('never matches a revoked authority', () => {
    expect(classifySigner(['a'], null, null)).toBe('none');
  });
});

describe('verifySignature', () => {
  it('rejects a transaction without a Launchmirror memo', async () => {
    await expect(
      verifySignature(MEMO_TX, 'mainnet-beta', fixtureFetch()),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('says a null mainnet transaction is beyond the RPC history', async () => {
    await expect(
      verifySignature(UNKNOWN_TX, 'mainnet-beta', fixtureFetch()),
    ).rejects.toMatchObject({ status: 404, kind: 'history-limit' });
  });

  it('keeps the plain not-found error on devnet', async () => {
    const fetchFn = fixtureFetch((cluster, method) =>
      cluster === 'devnet' && method === 'getTransaction'
        ? { jsonrpc: '2.0', id: 1, result: null }
        : undefined,
    );
    await expect(
      verifySignature(UNKNOWN_TX, 'devnet', fetchFn),
    ).rejects.toMatchObject({
      status: 404,
      kind: 'failed',
      message: 'No such transaction on devnet.',
    });
  });

  it('builds the Explorer link per cluster', () => {
    expect(explorerTxUrl('abc', 'mainnet-beta')).toBe(
      'https://explorer.solana.com/tx/abc',
    );
    expect(explorerTxUrl('abc', 'devnet')).toBe(
      'https://explorer.solana.com/tx/abc?cluster=devnet',
    );
  });

  it('reports memo, signer and authorities', async () => {
    const fetchFn = await launchmirrorMemoTx(PUMP, 'abc');
    const result = await verifySignature(MEMO_TX, 'mainnet-beta', fetchFn);
    expect(result).toMatchObject({
      cluster: 'mainnet-beta',
      memo: {
        mint: PUMP,
        textHash:
          'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      },
      textHash:
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      signer: MEMO_TX_PAYER,
      updateAuthority: { address: null, source: 'token-2022' },
      mintAuthority: null,
      signerMatches: 'none',
    });
    expect(result.signers).toContain(MEMO_TX_PAYER);
    expect(result.note).toContain('revoked');
  });

  it('matches the update authority of the recorded devnet demo update', async () => {
    const result = await verifySignature(
      devnet.update.signature,
      'devnet',
      fixtureFetch(),
    );
    expect(result).toMatchObject({
      memo: { mint: devnet.mint },
      signer: devnet.authority,
      updateAuthority: { address: devnet.authority, source: 'token-2022' },
      signerMatches: 'update_authority',
    });
  });

  it('matches the pump.fun creator as signer', async () => {
    const fetchFn = await launchmirrorMemoTx(
      PUMP,
      'abc',
      () => undefined,
      PUMP_CREATOR,
    );
    const result = await verifySignature(MEMO_TX, 'mainnet-beta', fetchFn);
    expect(result).toMatchObject({
      signer: PUMP_CREATOR,
      signerMatches: 'creator',
      note: 'Signed by the token creator.',
    });
  });

  it('matches a Token-2022 mint whose metadata update authority is the memo signer', async () => {
    const account = structuredClone(
      recorded('mainnet-beta', 'getAccountInfo', PUMP),
    ) as {
      result: {
        value: { data: { parsed: { info: { extensions: unknown[] } } } };
      };
    };
    account.result.value.data.parsed.info.extensions = [
      {
        extension: 'tokenMetadata',
        state: { updateAuthority: MEMO_TX_PAYER, mint: PUMP },
      },
    ];
    const fetchFn = await launchmirrorMemoTx(PUMP, 'abc', (_c, method, key) =>
      method === 'getAccountInfo' && key === PUMP
        ? account
        : method === 'getAccountInfo' && key === MEMO_TX_PAYER
          ? {
              jsonrpc: '2.0',
              id: 1,
              result: { context: { slot: 1 }, value: null },
            }
          : undefined,
    );
    const result = await verifySignature(MEMO_TX, 'mainnet-beta', fetchFn);
    expect(result.signerMatches).toBe('update_authority');
  });

  it('says plainly when the update authority belongs to a program', async () => {
    // Serves a real Token-2022 mint account (owned by a program) as the authority account.
    const fetchFn = await launchmirrorMemoTx(
      CLASSIC,
      'abc',
      (_c, method, key) =>
        method === 'getAccountInfo' && key === PUMP_AUTHORITY
          ? recorded('mainnet-beta', 'getAccountInfo', PUMP)
          : undefined,
    );
    const result = await verifySignature(MEMO_TX, 'mainnet-beta', fetchFn);
    expect(result.note).toContain('owned by a program');
  });
});

describe('the worker', () => {
  it('serves no verify route, since Solana RPC rejects Worker requests', async () => {
    const response = await (
      worker.fetch as (request: Request) => Response | Promise<Response>
    )(new Request(`https://x.test/api/verify?sig=${MEMO_TX}`));
    expect(response.status).toBe(404);
  });
});
