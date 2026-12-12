import { vi } from 'vitest';
import type { SigningWallet } from '../src/web/sign';

export const PAYER = 'TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM';

export function fakeWallet(address = PAYER) {
  const account = {
    address,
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
