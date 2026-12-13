import { isAddress } from '@solana/kit';
import { useEffect, useRef, useState } from 'preact/hooks';
import devnet from '../../deployments/devnet.json';
import {
  getActivity,
  getCohort,
  getLaunches,
  getMirror,
  getSearch,
  getWatch,
  NOT_FOUND,
  type Cluster,
  type MemoSigner,
} from './api';
import { shortMint } from '../shared/activity';
import { EXAMPLE_MINTS } from '../shared/examples';
import { HERO_LINE, TAGLINE } from '../shared/claim';
import { formatFigure } from '../shared/format';
import { SEARCH_MAX, SEARCH_MIN, looksLikeAddress } from '../shared/search';
import { ActivityView } from './activity-view';
import type { CompareResult } from '../shared/compare';
import { CompareView } from './compare-view';
import {
  CueBox,
  Pane,
  Segments,
  VIEWS,
  viewFromHash,
  viewHref,
  type ViewId,
} from './views';
import { LaunchesView } from './launches-view';
import { CohortView, MirrorView, NoPeers } from './mirror-view';
import { SearchView, type Lookup } from './search-view';
import { Async, FigureValue, message, useRemote } from './ui';
import { UpdateView } from './update-view';
import { VerifyStart, VerifyView } from './verify-view';
import { walletSigner } from './wallet-signer';
import { WatchView } from './watch-view';

export const EXAMPLES = [
  {
    name: 'Heartbeat, a pump.fun token ranked against live peers',
    mint: EXAMPLE_MINTS[0],
  },
  {
    name: 'TwoStrangers, a pump.fun token now on PumpSwap',
    mint: EXAMPLE_MINTS[1],
  },
] as const;

export const EXAMPLE_VERIFY = devnet.update.verify;

/** Typing pauses this long before a suggestion search, so the per-visitor rate limit holds. */
const SUGGEST_DELAY_MS = 400;
const TOO_SHORT = `A name or ticker needs at least ${String(SEARCH_MIN)} characters. Type more, or paste the token's mint address.`;

const NOT_A_MINT =
  'That is not a valid Solana mint address. A mint is 32 to 44 letters and digits, without 0, O, I or l.';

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
        <span class="footer-more">
          . Open Sources under a section to see the call and time behind each
          figure.
        </span>
      </p>
    </footer>
  );
}

function Mirrored(props: {
  readonly mint: string;
  readonly view: ViewId;
  readonly onView: (id: ViewId) => void;
  readonly fetchFn: typeof fetch;
  readonly signer: MemoSigner;
}) {
  const { mint, view, onView, fetchFn, signer } = props;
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
  const [half, setHalf] = useState<number | null>(null);
  const [cohort] = useRemote(
    cohortKey === null ? null : `${cohortKey}|${String(half)}`,
    () =>
      pool
        ? getCohort(fetchFn, pool, half)
        : Promise.reject(new Error('no pool')),
  );
  const [watch, reloadWatch] = useRemote(mint, () => getWatch(fetchFn, mint));

  if (mirror.status === 'error' && mirror.message.startsWith(NOT_FOUND))
    return (
      <p class="error" role="alert">
        CoinGecko has no record of this token yet. It may be too new or not on
        Solana. Check the address, or pick a token from{' '}
        <a href="/#launches">New on Solana</a>.
      </p>
    );
  return (
    <Async remote={mirror} what="CoinGecko data">
      {(data) => {
        const hasCompare =
          data.launchpad.dexId !== null && compared?.status !== 'too_small';
        const available = VIEWS.map((v) => v.id).filter((id) =>
          id === 'pools'
            ? data.pools
            : id === 'side' || id === 'charts'
              ? hasCompare
              : true,
        );
        const active = available.includes(view) ? view : 'overview';
        return (
          <MirrorView
            mirror={data}
            fetchFn={fetchFn}
            view={active}
            available={available}
            onView={onView}
            onRefresh={refreshMirror}
          >
            <Pane id="ranking" active={active}>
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
                        ownName={data.symbol ?? data.name ?? 'Ours'}
                        compare={compared}
                        onWider={setHalf}
                      />
                    )
                  }
                </Async>
              )}
            </Pane>
            <CompareView
              mirror={data}
              fetchFn={fetchFn}
              half={half}
              view={active}
              onData={setCompared}
            />
            <Pane id="watch" active={active}>
              <WatchView
                mint={mint}
                fetchFn={fetchFn}
                remote={watch}
                reload={reloadWatch}
                figures={data.figures}
              />
            </Pane>
            <Pane id="update" active={active}>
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
            </Pane>
          </MirrorView>
        );
      }}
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

function SearchIcon() {
  return (
    <svg
      class="btn-icon"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      stroke-width="2.2"
      stroke-linecap="round"
    >
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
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
  const [lookup, setLookup] = useState<Lookup>({ status: 'idle' });
  const [view, setView] = useState<ViewId>(() =>
    viewFromHash(window.location.hash),
  );
  const searched = useRef(new Map<string, Lookup>());
  const latest = useRef('');
  const [problem, setProblem] = useState<string | null>(
    linked !== null && !isAddress(linked) ? NOT_A_MINT : null,
  );

  const search = (query: string, openTop = false) => {
    const key = query.toLowerCase();
    latest.current = key;
    setProblem(null);
    const known = searched.current.get(key);
    if (known) {
      const top =
        openTop && known.status === 'done' ? known.list.hits[0] : undefined;
      if (top) show(top.mint, true);
      else setLookup(known);
      return;
    }
    setLookup({ status: 'searching', query });
    getSearch(fetchFn, query).then(
      (list) => {
        const done: Lookup = { status: 'done', query, list };
        searched.current.set(key, done);
        const top = openTop ? list.hits[0] : undefined;
        if (latest.current !== key) return;
        if (top) show(top.mint, true);
        else setLookup(done);
      },
      (error: unknown) => {
        if (latest.current === key)
          setLookup({ status: 'error', message: message(error) });
      },
    );
  };

  const show = (value: string, push: boolean) => {
    const next = value.trim();
    setDraft(next);
    latest.current = '';
    setLookup({ status: 'idle' });
    if (push && next !== '' && !isAddress(next) && !looksLikeAddress(next)) {
      if (next.length < SEARCH_MIN) setProblem(TOO_SHORT);
      else search(next, true);
      return;
    }
    setProblem(
      next === ''
        ? push
          ? 'Type a token name, ticker or mint address first, or try a live example.'
          : null
        : isAddress(next)
          ? null
          : NOT_A_MINT,
    );
    setMint(next !== '' && isAddress(next) ? next : null);
    if (push && next !== '' && isAddress(next)) {
      window.history.pushState(null, '', `/?mint=${next}`);
      setView('overview');
    }
  };

  useEffect(() => {
    const query = draft.trim();
    if (query.length < SEARCH_MIN) {
      latest.current = '';
      setLookup({ status: 'idle' });
      return;
    }
    if (
      query.length > SEARCH_MAX ||
      isAddress(query) ||
      looksLikeAddress(query)
    )
      return;
    const timer = setTimeout(() => {
      if (latest.current !== query.toLowerCase()) search(query);
    }, SUGGEST_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [draft]);

  useEffect(() => {
    const onBack = () => {
      show(
        new URLSearchParams(window.location.search).get('mint') ?? '',
        false,
      );
      setView(viewFromHash(window.location.hash));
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
          Your token's name, ticker or mint address
        </span>
        <input
          value={draft}
          placeholder="Search a name, ticker or mint address"
          spellcheck={false}
          onInput={(e) => {
            setDraft(e.currentTarget.value);
          }}
        />
      </label>
      <button type="submit" aria-label="Show me">
        <span class="btn-text">Show me</span>
        {compact && <SearchIcon />}
      </button>
    </form>
  );
  const log = activity.status === 'ok' && (
    <ActivityView rows={activity.data.rows} />
  );
  const fresh = launches.status === 'ok' && (
    <LaunchesView list={launches.data} />
  );
  const alertText =
    problem === null ? null : (
      <p class="error" role="alert">
        {problem}
      </p>
    );
  const found = (
    <SearchView
      lookup={lookup}
      onPick={(picked) => {
        show(picked, true);
      }}
    />
  );

  return (
    <>
      <header class="topbar">
        <div class="bar">
          <h1>
            <a href="/" aria-label="Launchmirror">
              <Logo />
              <span class="brand-text">Launchmirror</span>
            </a>
          </h1>
          {!verifying && mint !== null && (
            <div class="finder-drop compact-drop">
              {finder(true)}
              {found}
            </div>
          )}
          <nav class="nav" aria-label="Pages">
            <a
              href="/"
              aria-current={verifying || mint !== null ? undefined : 'page'}
            >
              Home
            </a>
            <a href="/verify" aria-current={verifying ? 'page' : undefined}>
              Verify<span class="nav-more"> an update</span>
            </a>
          </nav>
        </div>
      </header>
      <main class={mint !== null && !verifying ? 'token-main' : undefined}>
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
              <CueBox className="home">
                <div class="hero">
                  <p class="tagline">{TAGLINE}</p>
                  <p class="headline">{HERO_LINE}</p>
                  <div class="finder-drop">
                    {finder(false)}
                    {found}
                  </div>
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
                <Segments
                  label="Home sections"
                  parts={[
                    { id: 'log', name: 'What the agent did', node: log },
                    { id: 'launches', name: 'New on Solana', node: fresh },
                  ]}
                >
                  <div class="home-log">{log}</div>
                  <div class="home-side">{fresh}</div>
                </Segments>
              </CueBox>
            )}
            {mint !== null && alertText}
            {mint !== null && (
              <Mirrored
                key={mint}
                mint={mint}
                view={view}
                onView={(id) => {
                  window.history.pushState(null, '', viewHref(mint, id));
                  setView(id);
                }}
                fetchFn={fetchFn}
                signer={signer}
              />
            )}
          </>
        )}
      </main>
      <Footer />
    </>
  );
}
