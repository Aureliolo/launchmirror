import { isAddress } from '@solana/kit';
import { useEffect, useState } from 'preact/hooks';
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
    name: 'Sailor, a new pump-fun token',
    mint: 'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump',
  },
  {
    name: 'mihao, a pump-fun token now on PumpSwap',
    mint: '4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump',
  },
] as const;

export const EXAMPLE_VERIFY = devnet.update.verify;

const NOT_A_MINT = 'That is not a Solana mint address.';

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
          <MirrorView
            mirror={data}
            peers={
              cohortKey === null ? (
                data.launchpad.dexId === null ? (
                  <NoPeers />
                ) : null
              ) : (
                <div class="peers">
                  <Async remote={cohort} what="peer comparison">
                    {(c) => (c === null ? null : <CohortView cohort={c} />)}
                  </Async>
                </div>
              )
            }
          />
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
            settled={
              (cohortKey === null ||
                cohort.status === 'ok' ||
                cohort.status === 'error') &&
              (watch.status === 'ok' || watch.status === 'error')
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
  const [mint, setMint] = useState<string | null>(
    linked !== null && isAddress(linked) ? linked : null,
  );
  const [problem, setProblem] = useState<string | null>(
    linked !== null && !isAddress(linked) ? NOT_A_MINT : null,
  );

  const show = (value: string, push: boolean) => {
    const next = value.trim();
    setDraft(next);
    setProblem(
      next === ''
        ? push
          ? 'Paste a mint address first, or try a live example.'
          : null
        : isAddress(next)
          ? null
          : NOT_A_MINT,
    );
    setMint(next !== '' && isAddress(next) ? next : null);
    if (push && next !== '' && isAddress(next))
      window.history.pushState(null, '', `/?mint=${next}`);
  };

  useEffect(() => {
    const onBack = () => {
      show(
        new URLSearchParams(window.location.search).get('mint') ?? '',
        false,
      );
    };
    window.addEventListener('popstate', onBack);
    return () => {
      window.removeEventListener('popstate', onBack);
    };
  }, []);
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
        <p>
          <a href="/verify">Verify an update</a>
        </p>
      </header>
      <main>
        {verifying ? (
          <>
            {sig === null || cluster === null ? (
              <>
                {where.search !== '' && (
                  <p class="error" role="alert">
                    This link needs a signature and a network of mainnet-beta or
                    devnet.
                  </p>
                )}
                <section aria-labelledby="verify-h">
                  <h2 id="verify-h">Check a signed update</h2>
                  <p>
                    Paste the signature of a Launchmirror update to see who
                    signed it and whether the posted text is the text they
                    signed.
                  </p>
                  <form class="verify-form" method="get" action="/verify">
                    <label>
                      Transaction signature
                      <input name="sig" spellcheck={false} required />
                    </label>
                    <label>
                      Network
                      <select name="cluster">
                        <option value="mainnet-beta">mainnet-beta</option>
                        <option value="devnet">devnet</option>
                      </select>
                    </label>
                    <button type="submit">Verify</button>
                  </form>
                </section>
              </>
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
            {sig !== devnet.update.signature && (
              <p class="muted">
                <a href={EXAMPLE_VERIFY}>See a devnet example</a>. It is a
                devnet test token signed by its own update authority.
              </p>
            )}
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
                show(draft, true);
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
            <p class="muted">Try a live example (public tokens, not ours)</p>
            <div class="examples">
              {EXAMPLES.map((example) => (
                <button
                  type="button"
                  class="example"
                  key={example.mint}
                  onClick={() => {
                    show(example.mint, true);
                  }}
                >
                  {example.name}
                </button>
              ))}
            </div>
            {problem !== null && (
              <p class="error" role="alert">
                {problem}
              </p>
            )}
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
