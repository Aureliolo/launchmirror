// Devnet demo of a signed update. Run through cred_exec so DEVNET_SECRET_KEY is set, see the usage lines below.
//   cred_exec.py solana/launchmirror-devnet DEVNET_SECRET_KEY=secret -- npx tsx scripts/devnet-demo.ts balance
//   ... create-token [mint]    creates the demo mint unless one is passed or saved in deployments/devnet.json
//   ... sign <mint>            signs one update memo for the mint
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { URL } from 'node:url';
import {
  balanceLamports,
  DEMO_NAME,
  DEMO_SYMBOL,
  ensureToken,
  explorerUrl,
  signerFromSecret,
  signUpdate,
  verifyPath,
} from '../src/shared/devnet-demo';

const DEPLOYMENT = new URL('../deployments/devnet.json', import.meta.url);
const TIMING = { delayMs: 1500 };
const LAMPORTS_PER_SOL = 1_000_000_000n;

interface Deployment {
  cluster: 'devnet';
  authority: string;
  name: string;
  symbol: string;
  mint?: string;
  mintExplorer?: string;
  createSignature?: string;
  createExplorer?: string;
  update?: {
    signature: string;
    memo: string;
    text: string;
    explorer: string;
    verify: string;
  };
}

async function readDeployment(): Promise<Deployment | null> {
  try {
    return JSON.parse(await readFile(DEPLOYMENT, 'utf8')) as Deployment;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function writeDeployment(deployment: Deployment): Promise<void> {
  await mkdir(new URL('./', DEPLOYMENT), { recursive: true });
  await writeFile(DEPLOYMENT, JSON.stringify(deployment, null, 2) + '\n');
}

const secret = process.env['DEVNET_SECRET_KEY'];
if (secret === undefined || secret === '')
  throw new Error('DEVNET_SECRET_KEY is not set');
const authority = await signerFromSecret(secret);
const [command, argument] = process.argv.slice(2);
const saved = await readDeployment();

if (command === 'balance') {
  const lamports = await balanceLamports(authority.address, fetch);
  console.log(
    `${authority.address} ${String(lamports / LAMPORTS_PER_SOL)}.${String(lamports % LAMPORTS_PER_SOL).padStart(9, '0')} SOL`,
  );
} else if (command === 'create-token') {
  const token = await ensureToken(
    authority,
    argument ?? saved?.mint,
    fetch,
    TIMING,
  );
  if (token.signature === null) {
    console.log(`${token.mint} already exists, nothing sent`);
  } else {
    await writeDeployment({
      cluster: 'devnet',
      authority: authority.address,
      name: DEMO_NAME,
      symbol: DEMO_SYMBOL,
      mint: token.mint,
      mintExplorer: explorerUrl('address', token.mint),
      createSignature: token.signature,
      createExplorer: explorerUrl('tx', token.signature),
    });
    console.log(token.mint);
  }
} else if (command === 'sign' && argument !== undefined) {
  const update = await signUpdate(
    authority,
    argument,
    fetch,
    TIMING,
    new Date(),
  );
  await writeDeployment({
    cluster: 'devnet',
    authority: authority.address,
    name: DEMO_NAME,
    symbol: DEMO_SYMBOL,
    ...(saved?.mint === argument ? saved : { mint: argument }),
    update: {
      signature: update.signature,
      memo: update.memo,
      text: update.text,
      explorer: explorerUrl('tx', update.signature),
      verify: verifyPath(update.signature),
    },
  });
  console.log(update.signature);
  console.log(verifyPath(update.signature));
} else {
  throw new Error('Usage: balance | create-token [mint] | sign <mint>');
}
