import { useEffect, useMemo, useState } from 'preact/hooks';
import { draftFromTemplate, render } from '../shared/draft';
import { EvidenceLedger, type Figure } from '../shared/evidence';
import type { Alert } from '../shared/watch-diff';
import {
  rewriteDraft,
  rewriteOnSite,
  type Provider,
  type RewriteResult,
} from './llm';
import type { Cluster, CohortResult, Mirror, MemoSigner } from './api';
import { message } from './ui';

const PREFERRED = ['liquidity_usd', 'holders_count', 'fdv_usd'];
const CONCENTRATION = 'top10_holder_share_pct';

function pickMirror(figures: readonly Figure[]): Figure[] {
  const rest = figures.filter((f) => f.id !== CONCENTRATION);
  const first = PREFERRED.flatMap((id) => rest.find((f) => f.id === id) ?? []);
  return [...first, ...rest.filter((f) => !first.includes(f))].slice(0, 3);
}

function concentrationOf(figures: readonly Figure[]): {
  concentration?: Figure;
} {
  const concentration = figures.find((f) => f.id === CONCENTRATION);
  return concentration ? { concentration } : {};
}

const URL_IN_NOTE = /(https:\/\/\S+)/;

/** Makes the source pages in a footnote clickable. */
const linked = (note: string) =>
  note.split(URL_IN_NOTE).map((part, i) =>
    i % 2 === 1 ? (
      <a key={part} href={part} target="_blank" rel="noreferrer">
        {part}
      </a>
    ) : (
      part
    ),
  );

/** The peer group is the dex the cohort was built on, which can differ from the launchpad. */
const peerDex = (dex: string | null) =>
  dex === null ? {} : { launchpad: dex };

export function UpdateView(props: {
  readonly mirror: Mirror;
  readonly cohort: CohortResult | null;
  readonly alerts: readonly Alert[];
  /** True once the cohort and the watch have answered, so the draft will not grow under the rewrite. */
  readonly settled: boolean;
  readonly fetchFn: typeof fetch;
  readonly signer: MemoSigner;
}) {
  const { mirror, cohort, alerts, settled, fetchFn, signer } = props;
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (settled) setArmed(true);
  }, [settled]);
  const [provider, setProvider] = useState<Provider>('anthropic');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [rewrite, setRewrite] = useState<RewriteResult | null>(null);
  const [showTemplate, setShowTemplate] = useState(false);

  const base = useMemo(() => {
    if (mirror.figures.length === 0) return null;
    const alertFigures = alerts.map((a) => a.after);
    const ledger = new EvidenceLedger();
    const ranks = cohort?.ranks ?? [];
    for (const f of [
      ...mirror.figures,
      ...(cohort ? [cohort.peers] : []),
      ...ranks,
      ...alerts.flatMap((a) => [a.before, a.after]),
    ])
      ledger.add(f);
    const draft = draftFromTemplate({
      name: mirror.name ?? mirror.symbol ?? 'Our token',
      ...peerDex(cohort?.dex ?? mirror.launchpad.dexId),
      mirror: pickMirror(mirror.figures),
      ...concentrationOf(mirror.figures),
      cohort: ranks,
      ...(cohort ? { peers: cohort.peers, window: cohort.window } : {}),
      alerts: alertFigures,
    });
    return { draft, ledger, rendered: render(draft, ledger) };
  }, [mirror, cohort, alerts]);

  const draftText = base?.draft.lines.join('\n');
  useEffect(() => {
    if (base === null || !armed) return;
    let current = true;
    setRewrite(null);
    setShowTemplate(false);
    setBusy(true);
    void rewriteOnSite(base.draft, base.ledger, fetchFn).then((result) => {
      if (!current) return;
      setRewrite(result);
      setBusy(false);
    });
    return () => {
      current = false;
    };
    // Only a changed draft asks again, not a rebuilt but identical one.
  }, [draftText, fetchFn, armed]);

  if (base === null)
    return (
      <section aria-labelledby="update-h">
        <h2 id="update-h">Community update</h2>
        <p class="notice">
          CoinGecko returned no figures for this token, so there is nothing to
          draft yet.
        </p>
      </section>
    );

  const shown =
    rewrite?.source === 'llm' && !showTemplate
      ? rewrite.rendered
      : base.rendered;
  const reword = (work: Promise<RewriteResult>) => {
    setBusy(true);
    setShowTemplate(false);
    work
      .then(setRewrite, (error: unknown) => {
        setRewrite({
          source: 'template',
          rendered: base.rendered,
          reason: message(error),
          blocked: [],
        });
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <section aria-labelledby="update-h">
      <h2 id="update-h">Community update</h2>
      <article class="update">
        <h3>{shown.title}</h3>
        {shown.lines.map((line, index) => (
          <p key={`${String(index)}${line}`}>{line}</p>
        ))}
        <ol class="footnotes">
          {shown.footnotes.map((note) => (
            <li key={note}>{linked(note)}</li>
          ))}
        </ol>
      </article>
      {rewrite === null && busy && (
        <p class="muted" role="status">
          Rewriting with AI. This is the original draft for now.
        </p>
      )}
      {rewrite?.source === 'llm' && (
        <p class="muted">
          {showTemplate
            ? 'Showing the original draft. '
            : `Reworded by ${rewrite.by}. Every number was checked against CoinGecko's figures. `}
          <button
            type="button"
            onClick={() => {
              setShowTemplate(!showTemplate);
            }}
          >
            {showTemplate ? 'Show the AI version' : 'Show the original draft'}
          </button>
        </p>
      )}
      {rewrite?.source === 'template' && (
        <div class="notice" role="status">
          <p>
            The AI rewrite was not used, so this is the original draft.{' '}
            {rewrite.reason}
          </p>
          {rewrite.blocked.length > 0 && (
            <p>
              Blocked numbers:{' '}
              {rewrite.blocked.map((b, i) => (
                <code key={`${b.text}${String(i)}`}>{b.text} </code>
              ))}
            </p>
          )}
        </div>
      )}
      <p class="muted">
        The AI version is free, needs no key and runs on Cloudflare Workers AI.
      </p>
      <details>
        <summary>Reword with your own AI key</summary>
        <div class="row">
          <label>
            Provider
            <select
              value={provider}
              onChange={(e) => {
                setProvider(
                  e.currentTarget.value === 'openai' ? 'openai' : 'anthropic',
                );
              }}
            >
              <option value="anthropic">Anthropic</option>
              <option value="openai">OpenAI</option>
            </select>
          </label>
          <label>
            API key
            <input
              type="password"
              autocomplete="off"
              value={apiKey}
              onInput={(e) => {
                setApiKey(e.currentTarget.value);
              }}
            />
          </label>
          <button
            type="button"
            disabled={busy || apiKey === ''}
            onClick={() => {
              reword(
                rewriteDraft({
                  provider,
                  apiKey,
                  draft: base.draft,
                  ledger: base.ledger,
                  fetchFn,
                }),
              );
            }}
          >
            {busy ? 'Rewording...' : 'Reword'}
          </button>
        </div>
        <p class="muted">
          Your key stays in this browser tab and goes only to that provider.
        </p>
      </details>
      <SignView
        key={shown.text}
        mint={mirror.mint}
        text={shown.text}
        signer={signer}
      />
    </section>
  );
}

const EXPLORER = 'https://explorer.solana.com/tx/';

function SignView(props: {
  readonly mint: string;
  readonly text: string;
  readonly signer: MemoSigner;
}) {
  const { mint, text, signer } = props;
  const [, setWalletsSeen] = useState(0);
  useEffect(
    () =>
      signer.onWalletsChange?.(() => {
        setWalletsSeen((n) => n + 1);
      }),
    [signer],
  );
  const wallets = signer.wallets();
  const [cluster, setCluster] = useState<Cluster>('mainnet-beta');
  const [pick, setPick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const wallet = wallets[pick] ?? wallets[0];

  const sign = () => {
    if (wallet === undefined) return;
    setBusy(true);
    setFailure(null);
    signer
      .sign(wallet, cluster, mint, text)
      .then(setSignature, (error: unknown) => {
        setFailure(message(error));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const query =
    signature === null
      ? ''
      : new URLSearchParams({ sig: signature, cluster }).toString();
  const explorer =
    signature === null
      ? ''
      : `${EXPLORER}${signature}${cluster === 'devnet' ? '?cluster=devnet' : ''}`;

  return (
    <div class="sign">
      <h3>Sign this update</h3>
      <p class="muted">
        Your wallet signs a memo holding the token and a hash of this exact
        text. Post exactly this text, because the verify page checks it.
      </p>
      <label>
        Exact text that gets signed
        <textarea readOnly rows={8} value={text} />
      </label>
      <p>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(text).catch(() => undefined);
          }}
        >
          Copy text
        </button>
      </p>
      {wallet === undefined ? (
        <p class="notice">
          No Solana wallet found in this browser. Install one such as Phantom or
          Solflare, reload, and connect it here.
        </p>
      ) : (
        <div class="row">
          {wallets.length > 1 && (
            <label>
              Wallet
              <select
                value={String(pick)}
                onChange={(e) => {
                  setPick(Number(e.currentTarget.value));
                }}
              >
                {wallets.map((w, i) => (
                  <option key={w.name} value={String(i)}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Network
            <select
              value={cluster}
              onChange={(e) => {
                setCluster(
                  e.currentTarget.value === 'devnet'
                    ? 'devnet'
                    : 'mainnet-beta',
                );
              }}
            >
              <option value="mainnet-beta">Mainnet</option>
              <option value="devnet">Devnet</option>
            </select>
          </label>
          {cluster === 'devnet' && (
            <p class="muted">
              A devnet signature verifies only a devnet token.
            </p>
          )}
          <button type="button" disabled={busy} onClick={sign}>
            {busy ? 'Waiting for wallet...' : `Sign with ${wallet.name}`}
          </button>
        </div>
      )}
      {failure !== null && (
        <p class="error" role="alert">
          {failure}
        </p>
      )}
      {signature !== null && (
        <div class="notice" role="status">
          <p>
            Signed. Signature: <code class="wrap">{signature}</code>
          </p>
          <p>
            <a href={explorer} target="_blank" rel="noreferrer">
              View on Solana Explorer
            </a>
          </p>
          <p>
            Share:{' '}
            <a href={`/verify?${query}`}>
              {new URL(`/verify?${query}`, window.location.origin).href}
            </a>
          </p>
        </div>
      )}
    </div>
  );
}
