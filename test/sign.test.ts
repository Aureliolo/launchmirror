import {
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from '@solana/kit';
import { describe, expect, it, vi } from 'vitest';
import type { SigningWallet } from '../src/web/sign';
import { findWallets, signMemo, supportsMemoSigning } from '../src/web/sign';
import { fixtureFetch, recorded } from './rpc-fixtures';

const PAYER = 'TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM';
const MEMO = 'launchmirror:v1:D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump:abc';

function fakeWallet() {
  const account = {
    address: PAYER,
    publicKey: new Uint8Array(32),
    chains: [],
    features: [],
  };
  const signAndSendTransaction = vi.fn(() =>
    Promise.resolve([{ signature: new Uint8Array(64) }]),
  );
  const wallet = {
    version: '1.0.0',
    name: 'Fake',
    icon: 'data:image/svg+xml;base64,',
    chains: ['solana:devnet'],
    accounts: [],
    features: {
      'standard:connect': {
        version: '1.0.0',
        connect: () => Promise.resolve({ accounts: [account] }),
      },
      'solana:signAndSendTransaction': {
        version: '1.0.0',
        supportedTransactionVersions: [0],
        signAndSendTransaction,
      },
    },
  } as unknown as SigningWallet;
  return { wallet, signAndSendTransaction };
}

describe('signMemo', () => {
  it('sends one Memo instruction paid by the connected account', async () => {
    const { wallet, signAndSendTransaction } = fakeWallet();
    const signature = await signMemo(wallet, 'devnet', MEMO, fixtureFetch());
    expect(signature).toBe('1'.repeat(64));

    const [input] = signAndSendTransaction.mock.calls[0] as unknown as [
      { chain: string; transaction: Uint8Array },
    ];
    expect(input.chain).toBe('solana:devnet');
    const tx = getTransactionDecoder().decode(input.transaction);
    const message = getCompiledTransactionMessageDecoder().decode(
      tx.messageBytes,
    );
    if (!('instructions' in message)) throw new Error('not a v0 message');
    const [programIndex] = message.instructions;
    expect(message.instructions).toHaveLength(1);
    expect(message.staticAccounts[0]).toBe(PAYER);
    expect(
      message.staticAccounts[programIndex?.programAddressIndex ?? -1],
    ).toBe('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
    expect(new TextDecoder().decode(programIndex?.data)).toBe(MEMO);
    const blockhash = (
      recorded('devnet', 'getLatestBlockhash', 'latest') as {
        result: { value: { blockhash: string } };
      }
    ).result.value.blockhash;
    expect(message.lifetimeToken).toBe(blockhash);
  });

  it('selects the mainnet chain', async () => {
    const { wallet, signAndSendTransaction } = fakeWallet();
    const mainnetFetch = fixtureFetch((_cluster, method) =>
      method === 'getLatestBlockhash'
        ? recorded('devnet', method, 'latest')
        : undefined,
    );
    await signMemo(wallet, 'mainnet-beta', MEMO, mainnetFetch);
    const [input] = signAndSendTransaction.mock.calls[0] as unknown as [
      { chain: string },
    ];
    expect(input.chain).toBe('solana:mainnet');
  });
});

describe('wallet discovery', () => {
  it('accepts only wallets that connect and sign-and-send', () => {
    expect(supportsMemoSigning(fakeWallet().wallet)).toBe(true);
    expect(supportsMemoSigning({ features: {} } as never)).toBe(false);
  });

  it('finds no wallets outside a browser', () => {
    expect(findWallets()).toEqual([]);
  });
});
