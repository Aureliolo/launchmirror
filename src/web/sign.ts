import {
  SolanaSignAndSendTransaction,
  type SolanaSignAndSendTransactionFeature,
} from '@solana/wallet-standard-features';
import {
  AccountRole,
  address,
  appendTransactionMessageInstruction,
  compileTransaction,
  createTransactionMessage,
  getBase58Decoder,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Blockhash,
  type Transaction,
} from '@solana/kit';
import { getWallets } from '@wallet-standard/app';
import type { Wallet } from '@wallet-standard/base';
import {
  StandardConnect,
  type StandardConnectFeature,
} from '@wallet-standard/features';
import { MEMO_PROGRAM, rpcCall, type Cluster } from '../shared/solana';

export type SigningWallet = Wallet & {
  readonly features: StandardConnectFeature &
    SolanaSignAndSendTransactionFeature;
};

export interface Lifetime {
  readonly blockhash: Blockhash;
  readonly lastValidBlockHeight: bigint;
}

export function supportsMemoSigning(wallet: Wallet): wallet is SigningWallet {
  return (
    StandardConnect in wallet.features &&
    SolanaSignAndSendTransaction in wallet.features
  );
}

export function findWallets(): SigningWallet[] {
  return getWallets().get().filter(supportsMemoSigning);
}

export function buildMemoTransaction(
  feePayer: string,
  message: string,
  lifetime: Lifetime,
): Transaction {
  const payer = address(feePayer);
  return pipe(
    createTransactionMessage({ version: 0 }),
    (tx) => setTransactionMessageFeePayer(payer, tx),
    (tx) => setTransactionMessageLifetimeUsingBlockhash(lifetime, tx),
    (tx) =>
      appendTransactionMessageInstruction(
        {
          programAddress: address(MEMO_PROGRAM),
          accounts: [{ address: payer, role: AccountRole.READONLY_SIGNER }],
          data: new TextEncoder().encode(message),
        },
        tx,
      ),
    compileTransaction,
  );
}

export async function latestLifetime(
  cluster: Cluster,
  fetchFn: typeof fetch,
): Promise<Lifetime> {
  const result = (await rpcCall(
    cluster,
    'getLatestBlockhash',
    [{ commitment: 'confirmed' }],
    fetchFn,
  )) as { value: { blockhash: Blockhash; lastValidBlockHeight: number } };
  return {
    blockhash: result.value.blockhash,
    lastValidBlockHeight: BigInt(result.value.lastValidBlockHeight),
  };
}

/** Connects the wallet and returns the address it shares. */
export async function connectWallet(wallet: SigningWallet): Promise<string> {
  const { accounts } = await wallet.features[StandardConnect].connect();
  const account = accounts[0] ?? wallet.accounts[0];
  if (account === undefined) throw new Error('The wallet shared no account');
  return account.address;
}

/** Connects the wallet, sends one Memo transaction and returns its base58 signature. */
export async function signMemo(
  wallet: SigningWallet,
  cluster: Cluster,
  message: string,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const { accounts } = await wallet.features[StandardConnect].connect();
  const account = accounts[0] ?? wallet.accounts[0];
  if (account === undefined) throw new Error('The wallet shared no account');
  const transaction = buildMemoTransaction(
    account.address,
    message,
    await latestLifetime(cluster, fetchFn),
  );
  const [output] = await wallet.features[
    SolanaSignAndSendTransaction
  ].signAndSendTransaction({
    account,
    chain: cluster === 'devnet' ? 'solana:devnet' : 'solana:mainnet',
    transaction: new Uint8Array(getTransactionEncoder().encode(transaction)),
    options: { commitment: 'confirmed' },
  });
  if (output === undefined) throw new Error('The wallet returned no signature');
  return getBase58Decoder().decode(output.signature);
}
