import { getCreateAccountInstruction } from '@solana-program/system';
import {
  extension,
  getCreateAssociatedTokenIdempotentInstruction,
  getInitializeMint2Instruction,
  getMintSize,
  getMintToInstruction,
  getPostInitializeInstructionsForMintExtensions,
  getPreInitializeInstructionsForMintExtensions,
  findAssociatedTokenPda,
  TOKEN_2022_PROGRAM_ADDRESS,
  type ExtensionArgs,
} from '@solana-program/token-2022';
import {
  appendTransactionMessageInstructions,
  createKeyPairSignerFromBytes,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase58Encoder,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransaction,
  signTransactionMessageWithSigners,
  type KeyPairSigner,
  type Transaction,
} from '@solana/kit';
import { buildMemoTransaction, latestLifetime } from '../web/sign';
import { buildMemo } from './attest';
import { draftFromTemplate, render } from './draft';
import { EvidenceLedger } from './evidence';
import { RpcError, rpcCall } from './solana';
import { verifyNumbers } from './verify-numbers';

export const DEMO_NAME = 'Launchmirror Demo (devnet)';
export const DEMO_SYMBOL = 'LMDEMO';
export const DEMO_DECIMALS = 6;
export const DEMO_SUPPLY = 1_000_000n * 10n ** BigInt(DEMO_DECIMALS);

const CLUSTER = 'devnet';
const CONFIRM_POLLS = 30;

export type Fetch = typeof fetch;

export interface Timing {
  readonly delayMs: number;
}

/** Throws a fixed message: the library's own errors carry the secret value. */
export async function signerFromSecret(base58: string): Promise<KeyPairSigner> {
  try {
    return await createKeyPairSignerFromBytes(
      getBase58Encoder().encode(base58),
    );
  } catch {
    throw new Error('DEVNET_SECRET_KEY is not a valid base58 keypair');
  }
}

export function explorerUrl(kind: 'address' | 'tx', id: string): string {
  return `https://explorer.solana.com/${kind}/${id}?cluster=${CLUSTER}`;
}

export function verifyPath(signature: string): string {
  return `/verify?sig=${signature}&cluster=${CLUSTER}`;
}

export async function balanceLamports(
  address: string,
  fetchFn: Fetch,
): Promise<bigint> {
  const result = (await rpcCall(CLUSTER, 'getBalance', [address], fetchFn)) as {
    value: number;
  };
  return BigInt(result.value);
}

function mintExtensions(
  authority: KeyPairSigner,
  mint: KeyPairSigner,
): ExtensionArgs[] {
  return [
    extension('MetadataPointer', {
      authority: authority.address,
      metadataAddress: mint.address,
    }),
    extension('TokenMetadata', {
      updateAuthority: authority.address,
      mint: mint.address,
      name: DEMO_NAME,
      symbol: DEMO_SYMBOL,
      uri: '',
      additionalMetadata: new Map<string, string>(),
    }),
  ];
}

/** One atomic transaction: the mint with its metadata, the creator's token account and the whole supply. */
export async function buildCreateTokenTransaction(
  authority: KeyPairSigner,
  mint: KeyPairSigner,
  fetchFn: Fetch,
): Promise<Transaction> {
  const extensions = mintExtensions(authority, mint);
  // The program writes the metadata after initialisation and grows the account itself, so only the rent covers it.
  const space = getMintSize(
    extensions.filter((item) => item.__kind !== 'TokenMetadata'),
  );
  const lamports = (await rpcCall(
    CLUSTER,
    'getMinimumBalanceForRentExemption',
    [getMintSize(extensions)],
    fetchFn,
  )) as number;
  const [ata] = await findAssociatedTokenPda({
    owner: authority.address,
    mint: mint.address,
    tokenProgram: TOKEN_2022_PROGRAM_ADDRESS,
  });
  const lifetime = await latestLifetime(CLUSTER, fetchFn);
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (tx) => setTransactionMessageFeePayerSigner(authority, tx),
    (tx) => setTransactionMessageLifetimeUsingBlockhash(lifetime, tx),
    (tx) =>
      appendTransactionMessageInstructions(
        [
          getCreateAccountInstruction({
            payer: authority,
            newAccount: mint,
            lamports,
            space,
            programAddress: TOKEN_2022_PROGRAM_ADDRESS,
          }),
          ...getPreInitializeInstructionsForMintExtensions(
            mint.address,
            extensions,
          ),
          getInitializeMint2Instruction({
            mint: mint.address,
            decimals: DEMO_DECIMALS,
            mintAuthority: authority.address,
            freezeAuthority: null,
          }),
          ...getPostInitializeInstructionsForMintExtensions(
            mint.address,
            authority,
            extensions,
          ),
          getCreateAssociatedTokenIdempotentInstruction({
            payer: authority,
            ata,
            owner: authority.address,
            mint: mint.address,
            tokenProgram: TOKEN_2022_PROGRAM_ADDRESS,
          }),
          getMintToInstruction({
            mint: mint.address,
            token: ata,
            mintAuthority: authority,
            amount: DEMO_SUPPLY,
          }),
        ],
        tx,
      ),
  );
  return signTransactionMessageWithSigners(message);
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

interface SignatureStatus {
  readonly err: unknown;
  readonly confirmationStatus?: string;
}

/** Sends a signed transaction and waits for it to be confirmed, throwing if it fails on chain. */
export async function sendAndConfirm(
  transaction: Transaction,
  fetchFn: Fetch,
  { delayMs }: Timing,
): Promise<string> {
  const signature = getSignatureFromTransaction(transaction);
  await rpcCall(
    CLUSTER,
    'sendTransaction',
    [
      getBase64EncodedWireTransaction(transaction),
      { encoding: 'base64', preflightCommitment: 'confirmed' },
    ],
    fetchFn,
  );
  for (let poll = 0; poll < CONFIRM_POLLS; poll++) {
    const { value } = (await rpcCall(
      CLUSTER,
      'getSignatureStatuses',
      [[signature]],
      fetchFn,
    )) as { value: (SignatureStatus | null)[] };
    const status = value[0];
    if (status?.err != null)
      throw new RpcError(
        CLUSTER,
        'sendTransaction',
        JSON.stringify(status.err),
      );
    if (
      status?.confirmationStatus === 'confirmed' ||
      status?.confirmationStatus === 'finalized'
    )
      return signature;
    await sleep(delayMs);
  }
  throw new RpcError(CLUSTER, 'getSignatureStatuses', 'not confirmed in time');
}

export interface CreatedToken {
  readonly mint: string;
  /** Null when the token already existed and nothing was sent. */
  readonly signature: string | null;
}

/** Creates the demo mint unless one is already known, so a rerun never makes a second token. */
export async function ensureToken(
  authority: KeyPairSigner,
  knownMint: string | undefined,
  fetchFn: Fetch,
  timing: Timing,
): Promise<CreatedToken> {
  if (knownMint !== undefined) return { mint: knownMint, signature: null };
  const mint = await generateKeyPairSigner();
  const signature = await sendAndConfirm(
    await buildCreateTokenTransaction(authority, mint, fetchFn),
    fetchFn,
    timing,
  );
  return { mint: mint.address, signature };
}

/** The update the app would draft for this mint, with the supply read from devnet as its one sourced figure. */
export async function buildUpdateText(
  mint: string,
  fetchFn: Fetch,
  now: Date,
): Promise<string> {
  const { value } = (await rpcCall(
    CLUSTER,
    'getTokenSupply',
    [mint],
    fetchFn,
  )) as { value: { uiAmountString: string } };
  const ledger = new EvidenceLedger();
  const supply = {
    id: 'supply',
    value: Number(value.uiAmountString),
    label: 'Total supply',
    unit: 'tokens',
    source: {
      endpoint: '/devnet/getTokenSupply',
      fetchedAt: now.toISOString(),
    },
  };
  ledger.add(supply);
  const draft = draftFromTemplate({
    name: `${DEMO_SYMBOL} (devnet test token)`,
    mirror: [supply],
    cohort: [],
    alerts: [],
    provider: 'Solana devnet RPC',
  });
  const rendered = render(draft, ledger);
  const blocked = verifyNumbers(rendered.body, ledger, draft.literals);
  if (blocked.length > 0)
    throw new Error(
      `Draft has unsourced numbers: ${blocked.map((b) => b.text).join(', ')}`,
    );
  return rendered.text;
}

export interface SignedUpdate {
  readonly signature: string;
  readonly memo: string;
  readonly text: string;
}

export async function signUpdate(
  authority: KeyPairSigner,
  mint: string,
  fetchFn: Fetch,
  timing: Timing,
  now: Date,
): Promise<SignedUpdate> {
  const text = await buildUpdateText(mint, fetchFn, now);
  const memo = await buildMemo(mint, text);
  const unsigned = buildMemoTransaction(
    authority.address,
    memo,
    await latestLifetime(CLUSTER, fetchFn),
  );
  const signed = await signTransaction([authority.keyPair], unsigned);
  return {
    signature: await sendAndConfirm(signed, fetchFn, timing),
    memo,
    text,
  };
}
