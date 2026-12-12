import { useEffect, useMemo, useState } from 'preact/hooks';
import { draftFromTemplate, render, type RenderedDraft } from '../shared/draft';
import { EvidenceLedger, type Figure } from '../shared/evidence';
import type { Alert } from '../shared/watch-diff';
import {
  rewriteDraft,
  rewriteOnSite,
  type Provider,
  type RewriteResult,
} from './llm';
import type { Cluster, CohortResult, Mirror, MemoSigner } from './api';
import {
  acceptedSigners,
  inspectMint,
  SIGNER_ROLE,
  type MintInspection,
} from '../shared/verify';
import { Async, message, useRemote } from './ui';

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

function UpdateText({ rendered }: { readonly rendered: RenderedDraft }) {
  return (
    <article class="update">
      <h3>{rendered.title}</h3>
      {rendered.lines.map((line, index) => (
        <p key={`${String(index)}${line}`}>{line}</p>
      ))}
      <ol class="footnotes">
        {rendered.footnotes.map((note) => (
          <li key={note}>{linked(note)}</li>
        ))}
      </ol>
    </article>
  );
}

const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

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
  const [useAi, setUseAi] = useState(false);

  const base = useMemo(() => {
    if (mirror.figures.length === 0) return null;
    const alertFigures = alerts.map((a) => a.after);
    const ledger = new EvidenceLedger();
    const ranks = cohort?.ranks ?? [];
    for (const f of [
      ...mirror.figures,
      ...(cohort ? [cohort.peers] : []),
      ...ranks,
      ...Object.values(cohort?.medians ?? {}),
      ...Object.values(cohort?.owns ?? {}),
      ...alerts.flatMap((a) => [a.before, a.after]),
    ])
      ledger.add(f);
    const draft = draftFromTemplate({
      name: mirror.name ?? mirror.symbol ?? 'Our token',
      ...peerDex(cohort?.dex ?? mirror.launchpad.dexId),
      mirror: pickMirror(mirror.figures),
      ...concentrationOf(mirror.figures),
      cohort: ranks,
      ...(cohort ? { medians: cohort.medians, owns: cohort.owns ?? {} } : {}),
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
    setUseAi(false);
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

  const aiVersion =
    rewrite?.source === 'llm' &&
    squash(rewrite.rendered.text) !== squash(base.rendered.text)
      ? rewrite
      : null;
  const shown =
    aiVersion !== null && useAi ? aiVersion.rendered : base.rendered;
  const reword = (work: Promise<RewriteResult>) => {
    setBusy(true);
    setUseAi(false);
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
      <UpdateText rendered={base.rendered} />
      <p class="muted">
        {useAi
          ? 'The AI version is the signed text.'
          : 'This is the text you sign.'}
      </p>
      {rewrite === null && busy && (
        <p class="muted" role="status">
          Writing an AI version beside it...
        </p>
      )}
      {aiVersion !== null && (
        <>
          <h3>AI version</h3>
          <UpdateText rendered={aiVersion.rendered} />
          <p class="muted">
            Reworded by {aiVersion.by}. Every number checked against CoinGecko.{' '}
            <button
              type="button"
              onClick={() => {
                setUseAi(!useAi);
              }}
            >
              {useAi ? 'Use the original draft' : 'Use the AI version'}
            </button>
          </p>
        </>
      )}
      {rewrite?.source === 'template' && rewrite.reason !== '' && (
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
        fetchFn={fetchFn}
      />
    </section>
  );
}

const EXPLORER = 'https://explorer.solana.com/tx/';
const COPIED_MS = 2000;

const short = (address: string) =>
  `${address.slice(0, 4)}...${address.slice(-4)}`;

function Accepts(props: {
  readonly mint: string;
  readonly cluster: Cluster;
  readonly fetchFn: typeof fetch;
}) {
  const { mint, cluster, fetchFn } = props;
  const [remote] = useRemote(`${mint}@${cluster}`, () =>
    inspectMint(mint, cluster, fetchFn),
  );
  return (
    <Async remote={remote} what="the wallet the verify page accepts">
      {(inspection: MintInspection) => {
        const accepted = acceptedSigners(inspection);
        return accepted.length === 0 ? (
          <p class="notice" role="status">
            No wallet can match this token. Its update authority and mint
            authority are revoked or held by a program, and no creator was
            found, so the verify page will say No to any signature.
          </p>
        ) : (
          <p role="status">
            The verify page will accept a signature from:{' '}
            {accepted.map((who, i) => (
              <span key={who.role}>
                {i > 0 && ' or '}
                {SIGNER_ROLE[who.role]}{' '}
                <code title={who.address}>{short(who.address)}</code>
              </span>
            ))}
          </p>
        );
      }}
    </Async>
  );
}

function SignView(props: {
  readonly mint: string;
  readonly text: string;
  readonly signer: MemoSigner;
  readonly fetchFn: typeof fetch;
}) {
  const { mint, text, signer, fetchFn } = props;
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => {
      setCopied(false);
    }, COPIED_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);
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
            navigator.clipboard.writeText(text).then(
              () => {
                setCopied(true);
              },
              () => undefined,
            );
          }}
        >
          {copied ? 'Copied' : 'Copy text'}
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
      <Accepts mint={mint} cluster={cluster} fetchFn={fetchFn} />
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
