import { getWallets } from '@wallet-standard/app';
import { buildMemo } from '../shared/attest';
import type { MemoSigner } from './api';
import { connectWallet, findWallets, signMemo } from './sign';

/** Browser extensions register after the page loads, so wallets are read on every call and changes are announced. */
export function walletSigner(fetchFn: typeof fetch): MemoSigner {
  return {
    wallets: () => findWallets().map(({ name }) => ({ name })),
    onWalletsChange: (listener) => {
      const registry = getWallets();
      const offs = [
        registry.on('register', listener),
        registry.on('unregister', listener),
      ];
      return () => {
        for (const off of offs) off();
      };
    },
    connect: async (choice) => {
      const wallet = findWallets().find((w) => w.name === choice.name);
      if (wallet === undefined)
        throw new Error(`The wallet ${choice.name} is no longer available.`);
      return connectWallet(wallet);
    },
    sign: async (choice, cluster, mint, text) => {
      const wallet = findWallets().find((w) => w.name === choice.name);
      if (wallet === undefined)
        throw new Error(`The wallet ${choice.name} is no longer available.`);
      return signMemo(wallet, cluster, await buildMemo(mint, text), fetchFn);
    },
  };
}
