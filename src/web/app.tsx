import { isAddress } from '@solana/kit';
import { useEffect, useState } from 'preact/hooks';
import devnet from '../../deployments/devnet.json';
import {
  getActivity,
  getCohort,
  getLaunches,
  getMirror,
  getWatch,
  type Cluster,
  type MemoSigner,
} from './api';
import { shortMint } from '../shared/activity';
import { HERO_LINE, TAGLINE } from '../shared/claim';
import { formatFigure } from '../shared/format';
import { ActivityView } from './activity-view';
import type { CompareResult } from '../shared/compare';
import { CompareView } from './compare-view';
import { LaunchesView } from './launches-view';
import { CohortView, MirrorView, NoPeers } from './mirror-view';
import { Async, FigureValue, useRemote } from './ui';
import { UpdateView } from './update-view';
import { VerifyStart, VerifyView } from './verify-view';
import { walletSigner } from './wallet-signer';
import { WatchView } from './watch-view';

export const EXAMPLES = [
  {
    name: 'Sailor, a new pump.fun token',
    mint: 'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump',
  },
  {
    name: 'TwoStrangers, a pump.fun token now on PumpSwap',
    mint: '7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump',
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
        Data: CoinGecko. Prices, pools and trades are provided by the{' '}
        <a
          href="https://www.coingecko.com/en/api"
          target="_blank"
          rel="noreferrer"
        >
          CoinGecko API
        </a>
        . Open Sources under a section to see the call and time behind each
        figure.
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
  const [mirror, refreshMirror] = useRemote(
    mint,
    () => getMirror(fetchFn, mint),
    true,
  );
  const pool = mirror.status === 'ok' ? mirror.data.mainPool : null;
  const launchpad = mirror.status === 'ok' && mirror.data.launchpad.dexId;
  const cohortKey =
    launchpad && pool?.dex && pool.createdAt ? pool.address : null;
  const [compared, setCompared] = useState<CompareResult | null>(null);
  const [cohort] = useRemote(cohortKey, () =>
    pool ? getCohort(fetchFn, pool) : Promise.reject(new Error('no pool')),
  );
  const [watch, reloadWatch] = useRemote(mint, () => getWatch(fetchFn, mint));

  return (
    <Async remote={mirror} what="CoinGecko data">
      {(data) => (
        <div class="page-grid">
          <MirrorView
            mirror={data}
            fetchFn={fetchFn}
            onRefresh={refreshMirror}
          />
          <div class="peers">
            {cohortKey === null ? (
              data.launchpad.dexId === null ? (
                <NoPeers />
              ) : null
            ) : (
              <Async remote={cohort} what="peer comparison">
                {(c) =>
                  c === null ? null : (
                    <CohortView
                      cohort={c}
                      figures={data.figures}
                      compare={compared}
                    />
                  )
                }
              </Async>
            )}
          </div>
          <CompareView mirror={data} fetchFn={fetchFn} onData={setCompared} />
          <WatchView
            mint={mint}
            fetchFn={fetchFn}
            remote={watch}
            reload={reloadWatch}
            figures={data.figures}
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
        </div>
      )}
    </Async>
  );
}

function Logo() {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
      <rect width="24" height="24" rx="6" fill="var(--accent)" />
      <path d="M12 4v16" stroke="#fff" stroke-width="1.5" opacity=".55" />
      <path
        d="M5 16l4-4 3 3 7-8"
        stroke="#fff"
        stroke-width="2"
        fill="none"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

function ExampleCard(props: {
  readonly example: (typeof EXAMPLES)[number];
  readonly fetchFn: typeof fetch;
  readonly onOpen: () => void;
}) {
  const { example, fetchFn, onOpen } = props;
  const [title = '', ...rest] = example.name.split(', ');
  const [remote] = useRemote(example.mint, () =>
    Promise.resolve().then(() => getMirror(fetchFn, example.mint)),
  );
  const mirror = remote.status === 'ok' ? remote.data : null;
  const price = mirror?.figures.find((f) => f.id === 'price_usd');
  const change = mirror?.figures.find((f) => f.id === 'price_change_24h_pct');
  return (
    <button type="button" class="example" onClick={onOpen}>
      {mirror?.image ? (
        <img src={mirror.image} alt="" width="44" height="44" />
      ) : (
        <span class="example-logo" aria-hidden="true" />
      )}
      <span class="example-text">
        <strong>{title}</strong>
        <span>{rest.join(', ')}</span>
        <code>{shortMint(example.mint)}</code>
      </span>
      <span class="example-quote">
        {price !== undefined && (
          <span class="num">{formatFigure(price, true)}</span>
        )}
        {change !== undefined && (
          <FigureValue figure={change} change mark={false} />
        )}
        <span class="open-cue">Open &rarr;</span>
      </span>
    </button>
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
  const [editing, setEditing] = useState(false);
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
  const [launches] = useRemote(mint === null ? 'home' : null, () =>
    getLaunches(fetchFn),
  );

  const verifying = where.pathname === '/verify';
  const sig = params.get('sig');
  const cluster = parseCluster(params.get('cluster'));

  const finder = (compact: boolean) => (
    <form
      class={compact ? 'finder compact' : 'finder'}
      onSubmit={(e) => {
        e.preventDefault();
        show(draft, true);
      }}
    >
      <label>
        <span class={compact ? 'sr-only' : undefined}>
          Your token's mint address
        </span>
        <input
          value={
            compact && !editing && draft === mint ? shortMint(draft) : draft
          }
          onFocus={() => {
            setEditing(true);
          }}
          onBlur={() => {
            setEditing(false);
          }}
          placeholder="Paste a Solana mint address"
          spellcheck={false}
          onInput={(e) => {
            setDraft(e.currentTarget.value);
          }}
        />
      </label>
      <button type="submit">Show me</button>
    </form>
  );
  const examples = (
    <div class="examples">
      {EXAMPLES.map((example) => {
        const [title = '', ...rest] = example.name.split(', ');
        return (
          <button
            type="button"
            class={example.mint === mint ? 'example active' : 'example'}
            aria-current={example.mint === mint ? 'true' : undefined}
            key={example.mint}
            onClick={() => {
              show(example.mint, true);
            }}
          >
            <strong>{title}</strong>
            <span>{rest.join(', ')}</span>
            <code>{shortMint(example.mint)}</code>
          </button>
        );
      })}
    </div>
  );
  const alertText =
    problem === null ? null : (
      <p class="error" role="alert">
        {problem}
      </p>
    );

  return (
    <>
      <header class="topbar">
        <div class="bar">
          <h1>
            <a href="/">
              <Logo />
              Launchmirror
            </a>
          </h1>
          {!verifying && mint !== null && finder(true)}
          <p class="nav">
            {verifying ? (
              <a href="/">Check a token</a>
            ) : (
              <a href="/verify">Verify an update</a>
            )}
          </p>
        </div>
      </header>
      <main>
        {verifying ? (
          <div class="narrow">
            {sig === null || cluster === null ? (
              <>
                {where.search !== '' && (
                  <p class="error" role="alert">
                    This link needs a signature and a network of mainnet-beta or
                    devnet.
                  </p>
                )}
                <VerifyStart example={EXAMPLE_VERIFY} />
              </>
            ) : (
              <VerifyView
                sig={sig}
                cluster={cluster}
                fetchFn={fetchFn}
                {...(sig === devnet.update.signature
                  ? { exampleText: devnet.update.text }
                  : {})}
              />
            )}
            {sig !== null && sig !== devnet.update.signature && (
              <p class="muted">
                <a href={EXAMPLE_VERIFY}>See a devnet example</a>. It is a
                devnet test token signed by its own update authority.
              </p>
            )}
          </div>
        ) : (
          <>
            {mint === null && (
              <div class="home">
                <div class="hero">
                  <p class="tagline">{TAGLINE}</p>
                  <p class="headline">{HERO_LINE}</p>
                  {finder(false)}
                  {alertText}
                </div>
                <div class="home-examples">
                  <p class="muted try">Try a live example</p>
                  <div class="examples">
                    {EXAMPLES.map((example) => (
                      <ExampleCard
                        key={example.mint}
                        example={example}
                        fetchFn={fetchFn}
                        onOpen={() => {
                          show(example.mint, true);
                        }}
                      />
                    ))}
                  </div>
                </div>
                <div class="home-log">
                  {activity.status === 'ok' && (
                    <ActivityView rows={activity.data.rows} />
                  )}
                </div>
                <div class="home-side">
                  {launches.status === 'ok' && (
                    <LaunchesView list={launches.data} />
                  )}
                </div>
              </div>
            )}
            {mint !== null && (
              <div class="try-row">
                <span class="muted">Examples:</span>
                {examples}
              </div>
            )}
            {mint !== null && alertText}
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
