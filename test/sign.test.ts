import {
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { findWallets, signMemo, supportsMemoSigning } from '../src/web/sign';
import { fakeWallet, PAYER } from './fake-wallet';
import { fixtureFetch, recorded } from './rpc-fixtures';

const MEMO = 'launchmirror:v1:D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump:abc';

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
