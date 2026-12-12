import {
  address,
  getAddressDecoder,
  getAddressEncoder,
  getProgramDerivedAddress,
} from '@solana/kit';
import { parseMemo, type Attestation } from './attest';
import { MEMO_PROGRAM, RpcError, rpcCall, type Cluster } from './solana';

const METADATA_PROGRAM = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s';
const SYSTEM_PROGRAM = '11111111111111111111111111111111';
const METADATA_V1_KEY = 4;
const PUMP_PROGRAM = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
/** Bonding-curve layout: 8 byte discriminator, five u64, a bool, then the creator. */
const PUMP_CREATOR_OFFSET = 49;
const PUMP_CURVE_LENGTH = PUMP_CREATOR_OFFSET + 32;
/** Metaplex update authority shared by every classic pump.fun token, so it proves nothing about one creator. */
const PUMP_SHARED_AUTHORITY = 'TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM';
const SIGNATURE_PAGE = 1000;
const SIGNATURE_PAGES = 3;
// The RPC refuses a transaction newer than this, and it only takes one number (u8).
const MAX_TX_VERSION = 255;

export type SignerMatch =
  'update_authority' | 'mint_authority' | 'creator' | 'none';

export interface Creator {
  readonly address: string;
  readonly source: 'pump.fun' | 'creation-transaction';
}

export interface UpdateAuthority {
  readonly address: string | null;
  readonly source: 'token-2022' | 'metaplex' | null;
  /** Set when the address is owned by a program, so no wallet can sign as it. */
  readonly programOwner: string | null;
}

export interface MintInspection {
  readonly mint: string;
  readonly updateAuthority: UpdateAuthority;
  readonly mintAuthority: string | null;
  readonly creator: Creator | null;
}

export interface VerifyResult extends MintInspection {
  readonly cluster: Cluster;
  readonly signature: string;
  readonly memo: Attestation;
  readonly textHash: string;
  readonly signer: string;
  readonly signers: readonly string[];
  readonly signerMatches: SignerMatch;
  readonly note: string;
}

/** history-limit: the RPC returned null for a mainnet signature, which a host with short history does for old transactions. */
export type VerifyErrorKind = 'failed' | 'history-limit';

export function explorerTxUrl(signature: string, cluster: Cluster): string {
  const base = `https://explorer.solana.com/tx/${signature}`;
  return cluster === 'devnet' ? `${base}?cluster=devnet` : base;
}

export function explorerAddressUrl(address: string, cluster: Cluster): string {
  const base = `https://explorer.solana.com/address/${address}`;
  return cluster === 'devnet' ? `${base}?cluster=devnet` : base;
}

export class VerifyError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly kind: VerifyErrorKind = 'failed',
  ) {
    super(message);
    this.name = 'VerifyError';
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function dig(value: unknown, ...keys: string[]): unknown {
  let current = value;
  for (const key of keys) current = record(current)?.[key];
  return current;
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? (value as unknown[]) : [];
}

export function classifySigner(
  signers: readonly string[],
  updateAuthority: string | null,
  mintAuthority: string | null,
  creator: string | null = null,
): SignerMatch {
  if (
    updateAuthority !== null &&
    updateAuthority !== PUMP_SHARED_AUTHORITY &&
    signers.includes(updateAuthority)
  )
    return 'update_authority';
  if (mintAuthority !== null && signers.includes(mintAuthority))
    return 'mint_authority';
  if (creator !== null && signers.includes(creator)) return 'creator';
  return 'none';
}

/** Plain-words role names, shared by the sign panel and the verify result. */
export const SIGNER_ROLE: Readonly<
  Record<Exclude<SignerMatch, 'none'>, string>
> = {
  update_authority: 'update authority',
  mint_authority: 'mint authority',
  creator: 'creator',
};

export interface AcceptedSigner {
  readonly role: Exclude<SignerMatch, 'none'>;
  readonly address: string;
}

/** The wallets classifySigner would accept, leaving out keys no wallet can sign with. */
export function acceptedSigners(inspection: MintInspection): AcceptedSigner[] {
  const { updateAuthority, mintAuthority, creator } = inspection;
  const found: AcceptedSigner[] = [];
  if (
    updateAuthority.address !== null &&
    updateAuthority.address !== PUMP_SHARED_AUTHORITY &&
    updateAuthority.programOwner === null
  )
    found.push({ role: 'update_authority', address: updateAuthority.address });
  if (mintAuthority !== null)
    found.push({ role: 'mint_authority', address: mintAuthority });
  if (creator !== null)
    found.push({ role: 'creator', address: creator.address });
  return found;
}

async function accountInfo(
  cluster: Cluster,
  address: string,
  config: Readonly<Record<string, unknown>>,
  fetchFn: typeof fetch,
): Promise<unknown> {
  const result = await rpcCall(
    cluster,
    'getAccountInfo',
    [address, config],
    fetchFn,
  );
  return dig(result, 'value');
}

async function metaplexUpdateAuthority(
  cluster: Cluster,
  mint: string,
  fetchFn: typeof fetch,
): Promise<string | null> {
  const encoder = getAddressEncoder();
  const [pda] = await getProgramDerivedAddress({
    programAddress: address(METADATA_PROGRAM),
    seeds: [
      'metadata',
      encoder.encode(address(METADATA_PROGRAM)),
      encoder.encode(address(mint)),
    ],
  });
  const value = await accountInfo(
    cluster,
    pda,
    { encoding: 'base64', dataSlice: { offset: 0, length: 65 } },
    fetchFn,
  );
  const encoded = text(list(dig(value, 'data'))[0]);
  if (encoded === null) return null;
  const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
  const decoder = getAddressDecoder();
  if (bytes[0] !== METADATA_V1_KEY || decoder.decode(bytes, 33) !== mint)
    return null;
  return decoder.decode(bytes, 1);
}

async function programOwner(
  cluster: Cluster,
  address: string,
  fetchFn: typeof fetch,
): Promise<string | null> {
  const value = await accountInfo(
    cluster,
    address,
    { encoding: 'base64', dataSlice: { offset: 0, length: 0 } },
    fetchFn,
  );
  const owner = text(dig(value, 'owner'));
  return owner === null || owner === SYSTEM_PROGRAM ? null : owner;
}

async function pumpCreator(
  cluster: Cluster,
  mint: string,
  fetchFn: typeof fetch,
): Promise<string | null> {
  const encoder = getAddressEncoder();
  const [curve] = await getProgramDerivedAddress({
    programAddress: address(PUMP_PROGRAM),
    seeds: ['bonding-curve', encoder.encode(address(mint))],
  });
  const value = await accountInfo(
    cluster,
    curve,
    {
      encoding: 'base64',
      dataSlice: { offset: 0, length: PUMP_CURVE_LENGTH },
    },
    fetchFn,
  );
  const encoded = text(list(dig(value, 'data'))[0]);
  if (encoded === null || dig(value, 'owner') !== PUMP_PROGRAM) return null;
  const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
  if (bytes.length < PUMP_CURVE_LENGTH) return null;
  const creator = getAddressDecoder().decode(bytes, PUMP_CREATOR_OFFSET);
  return creator === SYSTEM_PROGRAM ? null : creator;
}

function createsMint(tx: unknown, mint: string): boolean {
  const inner = list(dig(tx, 'meta', 'innerInstructions')).flatMap((group) =>
    list(dig(group, 'instructions')),
  );
  return [
    ...list(dig(tx, 'transaction', 'message', 'instructions')),
    ...inner,
  ].some(
    (ix) =>
      dig(ix, 'program') === 'spl-token' &&
      ['initializeMint', 'initializeMint2'].includes(
        text(dig(ix, 'parsed', 'type')) ?? '',
      ) &&
      dig(ix, 'parsed', 'info', 'mint') === mint,
  );
}

function feePayer(tx: unknown): string | null {
  for (const key of list(dig(tx, 'transaction', 'message', 'accountKeys')))
    if (dig(key, 'signer') === true) return text(dig(key, 'pubkey'));
  return null;
}

/** The fee payer of the oldest transaction touching the mint, only when that transaction creates the mint. */
async function creationPayer(
  cluster: Cluster,
  mint: string,
  fetchFn: typeof fetch,
): Promise<string | null> {
  let before: string | undefined;
  for (let page = 0; page < SIGNATURE_PAGES; page++) {
    const batch = list(
      await rpcCall(
        cluster,
        'getSignaturesForAddress',
        [
          mint,
          before === undefined
            ? { limit: SIGNATURE_PAGE }
            : { limit: SIGNATURE_PAGE, before },
        ],
        fetchFn,
      ),
    );
    if (batch.length < SIGNATURE_PAGE) {
      const oldest = text(dig(batch.at(-1), 'signature'));
      if (oldest === null) return null;
      const tx = await rpcCall(
        cluster,
        'getTransaction',
        [
          oldest,
          {
            encoding: 'jsonParsed',
            commitment: 'confirmed',
            maxSupportedTransactionVersion: MAX_TX_VERSION,
          },
        ],
        fetchFn,
      );
      return dig(tx, 'meta', 'err') === null && createsMint(tx, mint)
        ? feePayer(tx)
        : null;
    }
    before = text(dig(batch.at(-1), 'signature')) ?? undefined;
    if (before === undefined) return null;
  }
  return null;
}

async function findCreator(
  cluster: Cluster,
  mint: string,
  fetchFn: typeof fetch,
): Promise<Creator | null> {
  const pump = await pumpCreator(cluster, mint, fetchFn);
  if (pump !== null) return { address: pump, source: 'pump.fun' };
  const payer = await creationPayer(cluster, mint, fetchFn);
  return payer === null
    ? null
    : { address: payer, source: 'creation-transaction' };
}

/** Token-2022 mints carry their own metadata, classic mints use the Metaplex account. */
export async function inspectMint(
  mint: string,
  cluster: Cluster,
  fetchFn: typeof fetch = fetch,
): Promise<MintInspection> {
  const value = await accountInfo(
    cluster,
    mint,
    { encoding: 'jsonParsed' },
    fetchFn,
  );
  const info = dig(value, 'data', 'parsed', 'info');
  if (dig(value, 'data', 'parsed', 'type') !== 'mint' || record(info) === null)
    throw new VerifyError(404, `${mint} is not a mint on ${cluster}`);

  const extension = list(dig(info, 'extensions')).find(
    (item) => dig(item, 'extension') === 'tokenMetadata',
  );
  let address: string | null;
  let source: UpdateAuthority['source'] = null;
  if (extension === undefined) {
    address = await metaplexUpdateAuthority(cluster, mint, fetchFn);
    if (address !== null) source = 'metaplex';
  } else {
    address = text(dig(extension, 'state', 'updateAuthority'));
    source = 'token-2022';
  }
  return {
    mint,
    updateAuthority: {
      address,
      source,
      programOwner:
        address === null ? null : await programOwner(cluster, address, fetchFn),
    },
    mintAuthority: text(dig(info, 'mintAuthority')),
    creator: await findCreator(cluster, mint, fetchFn),
  };
}

function describe(result: {
  updateAuthority: UpdateAuthority;
  signerMatches: SignerMatch;
}): string {
  const { updateAuthority, signerMatches } = result;
  if (signerMatches === 'creator') return 'Signed by the token creator.';
  if (signerMatches === 'update_authority')
    return 'Signed by the token update authority.';
  if (signerMatches === 'mint_authority')
    return 'Signed by the mint authority.';
  if (updateAuthority.programOwner !== null)
    return `The update authority is owned by a program (${updateAuthority.programOwner}), typically the launchpad, so no wallet can sign as it. The signer is not proven to be the creator.`;
  if (updateAuthority.address === null)
    return 'The update authority is revoked and no mint authority is set, and the signer is not the creator found on chain.';
  if (updateAuthority.address === PUMP_SHARED_AUTHORITY)
    return 'The update authority is the shared pump.fun key, so it proves nothing about one creator, and the signer is not the creator found on chain.';
  return 'The signer is neither the update authority nor the mint authority.';
}

export async function verifySignature(
  signature: string,
  cluster: Cluster,
  fetchFn: typeof fetch = fetch,
): Promise<VerifyResult> {
  const tx = await rpcCall(
    cluster,
    'getTransaction',
    [
      signature,
      {
        encoding: 'jsonParsed',
        commitment: 'confirmed',
        maxSupportedTransactionVersion: MAX_TX_VERSION,
      },
    ],
    fetchFn,
  ).catch((error: unknown) => {
    if (error instanceof RpcError && error.detail.includes('Invalid param'))
      throw new VerifyError(400, 'That is not a valid transaction signature.');
    throw error;
  });
  if (tx === null)
    throw cluster === 'mainnet-beta'
      ? new VerifyError(
          404,
          'This free Solana RPC keeps only recent history, so it cannot load this transaction. Check it on Solana Explorer:',
          'history-limit',
        )
      : new VerifyError(404, `No such transaction on ${cluster}.`);
  if (dig(tx, 'meta', 'err') !== null)
    throw new VerifyError(422, 'transaction failed on chain');

  const memos = list(dig(tx, 'transaction', 'message', 'instructions'))
    .filter((ix) => dig(ix, 'programId') === MEMO_PROGRAM)
    .map((ix) => text(dig(ix, 'parsed')));
  const memo = memos
    .map((raw) => (raw === null ? null : parseMemo(raw)))
    .find((parsed) => parsed !== null);
  if (memo === undefined)
    throw new VerifyError(422, 'no Launchmirror memo in this transaction');

  const keys = list(dig(tx, 'transaction', 'message', 'accountKeys'));
  const signers = keys
    .filter((key) => dig(key, 'signer') === true)
    .map((key) => text(dig(key, 'pubkey')))
    .filter((key) => key !== null);
  const [signer] = signers;
  if (signer === undefined)
    throw new VerifyError(422, 'transaction has no signer');

  const inspection = await inspectMint(memo.mint, cluster, fetchFn);
  const signerMatches = classifySigner(
    signers,
    inspection.updateAuthority.address,
    inspection.mintAuthority,
    inspection.creator?.address ?? null,
  );
  return {
    ...inspection,
    cluster,
    signature,
    memo,
    textHash: memo.textHash,
    signer,
    signers,
    signerMatches,
    note: describe({
      updateAuthority: inspection.updateAuthority,
      signerMatches,
    }),
  };
}
