import { isAddress } from '@solana/kit';

const PREFIX = 'launchmirror:v1:';
const MEMO_PATTERN =
  /^launchmirror:v1:([1-9A-HJ-NP-Za-km-z]{32,44}):([0-9a-f]{64})$/;

export interface Attestation {
  readonly mint: string;
  readonly textHash: string;
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

export function formatMemo({ mint, textHash }: Attestation): string {
  return PREFIX + mint + ':' + textHash;
}

export async function buildMemo(mint: string, text: string): Promise<string> {
  return formatMemo({ mint, textHash: await sha256Hex(text) });
}

export function parseMemo(memo: string): Attestation | null {
  const match = MEMO_PATTERN.exec(memo);
  const mint = match?.[1];
  const textHash = match?.[2];
  if (mint === undefined || textHash === undefined || !isAddress(mint))
    return null;
  return { mint, textHash };
}

export async function textMatchesMemo(
  text: string,
  attestation: Attestation,
): Promise<boolean> {
  return (await sha256Hex(text)) === attestation.textHash;
}
