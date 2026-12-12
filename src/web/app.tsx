import { useState } from 'preact/hooks';
import devnet from '../../deployments/devnet.json';
import {
  getActivity,
  getCohort,
  getMirror,
  getWatch,
  type Cluster,
  type MemoSigner,
} from './api';
import { ActivityView } from './activity-view';
import { CohortView, MirrorView, NoPeers } from './mirror-view';
import { Async, useRemote } from './ui';
import { UpdateView } from './update-view';
import { VerifyView } from './verify-view';
import { walletSigner } from './wallet-signer';
import { WatchView } from './watch-view';

export const EXAMPLES = [
  {
    name: 'Sailor (pump-fun)',
    mint: 'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump',
  },
  {
    name: 'mihao (pumpswap)',
    mint: '4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump',
  },
] as const;

export const EXAMPLE_VERIFY = devnet.update.verify;

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

export interface AppProps {
  readonly fetchFn?: typeof fetch;
  /** Defaults to the browser's Wallet Standard wallets. */
  readonly signer?: MemoSigner;
  readonly location?: { readonly pathname: string; readonly search: string };
}

function parseCluster(value: string | null): Cluster | null {
  if (value === null || value === 'mainnet-beta') return 'mainnet-beta';
  return value === 'devnet' ? 'devnet' : null;
}

function Footer() {
  return (
    <footer>
      <p>
        Data provided by{' '}
        <a href="https://www.coingecko.com" target="_blank" rel="noreferrer">
          CoinGecko
        </a>
        . Powered by{' '}
        <a
          href="https://www.coingecko.com/en/api"
          target="_blank"
          rel="noreferrer"
        >
          CoinGecko API
        </a>
        .
      </p>
    </footer>
  );
}

function Mirrored(props: {
  readonly mint: string;
  readonly fetchFn: typeof fetch;
  readonly signer: MemoSigner;
}) {
  const { mint, fetchFn, signer } = props;
  const [mirror] = useRemote(mint, () => getMirror(fetchFn, mint));
  const pool = mirror.status === 'ok' ? mirror.data.mainPool : null;
  const launchpad = mirror.status === 'ok' && mirror.data.launchpad.dexId;
  const cohortKey =
    launchpad && pool?.dex && pool.createdAt ? pool.address : null;
  const [cohort] = useRemote(cohortKey, () =>
    pool ? getCohort(fetchFn, pool) : Promise.reject(new Error('no pool')),
  );
  const [watch, reloadWatch] = useRemote(mint, () => getWatch(fetchFn, mint));

  return (
    <Async remote={mirror} what="CoinGecko data">
      {(data) => (
        <>
          {cohortKey === null ? (
            data.launchpad.dexId === null && <NoPeers />
          ) : (
            <Async remote={cohort} what="peer comparison">
              {(c) => (c === null ? null : <CohortView cohort={c} />)}
            </Async>
          )}
          <MirrorView mirror={data} />
          <WatchView
            mint={mint}
            fetchFn={fetchFn}
            remote={watch}
            reload={reloadWatch}
          />
          <UpdateView
            mirror={data}
            cohort={cohort.status === 'ok' ? cohort.data : null}
            alerts={
              watch.status === 'ok' && watch.data ? watch.data.alerts : []
            }
            fetchFn={fetchFn}
            signer={signer}
          />
        </>
      )}
    </Async>
  );
}

export function App(props: AppProps) {
  const fetchFn = props.fetchFn ?? defaultFetch;
  const signer = props.signer ?? walletSigner(fetchFn);
  const where = props.location ?? window.location;
  const params = new URLSearchParams(where.search);
  const linked = params.get('mint');
  const [draft, setDraft] = useState(linked ?? '');
  const [mint, setMint] = useState<string | null>(linked);
  const [activity] = useRemote(mint === null ? 'home' : null, () =>
    getActivity(fetchFn),
  );

  const verifying = where.pathname === '/verify';
  const sig = params.get('sig');
  const cluster = parseCluster(params.get('cluster'));

  return (
    <>
      <header>
        <h1>
          <a href="/">Launchmirror</a>
        </h1>
        <p class="tagline">
          An agent that watches your token and shows it the way traders see it.
        </p>
      </header>
      <main>
        {verifying ? (
          <>
            {sig === null || cluster === null ? (
              <p class="error" role="alert">
                This link needs a signature and a network of mainnet-beta or
                devnet.
              </p>
            ) : (
              <VerifyView
                sig={sig}
                cluster={cluster}
                fetchFn={fetchFn}
                {...(sig === devnet.update.signature
                  ? { initialText: devnet.update.text }
                  : {})}
              />
            )}
            <p class="muted">
              <a href={EXAMPLE_VERIFY}>See a real example</a>
            </p>
          </>
        ) : (
          <>
            <p class="headline">
              For token teams: rank against your launch peers, get alerts when
              things move, post a signed update holders can check.
            </p>
            <form
              class="finder"
              onSubmit={(e) => {
                e.preventDefault();
                setMint(draft.trim() === '' ? null : draft.trim());
              }}
            >
              <label>
                Your token's mint address
                <input
                  value={draft}
                  placeholder="Solana mint address"
                  spellcheck={false}
                  onInput={(e) => {
                    setDraft(e.currentTarget.value);
                  }}
                />
              </label>
              <button type="submit">Show me</button>
            </form>
            <p class="muted">
              No token handy? These are examples of public tokens, not ours:
              {EXAMPLES.map((example) => (
                <button
                  type="button"
                  class="link"
                  key={example.mint}
                  onClick={() => {
                    setDraft(example.mint);
                    setMint(example.mint);
                  }}
                >
                  {example.name}
                </button>
              ))}
            </p>
            {mint === null && activity.status === 'ok' && (
              <ActivityView rows={activity.data.rows} />
            )}
            {mint !== null && (
              <Mirrored mint={mint} fetchFn={fetchFn} signer={signer} />
            )}
          </>
        )}
      </main>
      <Footer />
    </>
  );
}
