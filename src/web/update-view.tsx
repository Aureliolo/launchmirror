import { useEffect, useMemo, useState } from 'preact/hooks';
import devnet from '../../deployments/devnet.json';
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
import { ownFromMirror } from '../shared/cohort-align';
import { Async, message, useRemote, type Remote } from './ui';
import { SIGNER } from './verify-view';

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

/** Makes the source pages in a note clickable. */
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
      <h2 id="update-h">{rendered.title}</h2>
      {rendered.lines.map((line, index) => (
        <p key={`${String(index)}${line}`}>{line}</p>
      ))}
      <details class="sources">
        <summary>Sources</summary>
        <p class="muted">{rendered.summary}</p>
        <ul class="footnotes" aria-label="Sources">
          {rendered.footnotes.map((note) => (
            <li key={note}>{linked(note)}</li>
          ))}
        </ul>
      </details>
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
  const { mirror, alerts, settled, fetchFn, signer } = props;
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
    const cohort = props.cohort && ownFromMirror(props.cohort, mirror.figures);
    const alertFigures = alerts.map((a) => a.after);
    const ledger = new EvidenceLedger();
    const ranks = cohort?.ranks ?? [];
    for (const f of [
      ...mirror.figures,
      ...(cohort ? [cohort.peers, cohort.launched] : []),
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
      ...(cohort
        ? {
            peers: cohort.peers,
            launched: cohort.launched,
            window: cohort.window,
            ...(cohort.incomplete ? { incomplete: true } : {}),
          }
        : {}),
      alerts: alertFigures,
    });
    return { draft, ledger, rendered: render(draft, ledger) };
  }, [mirror, props.cohort, alerts]);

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
      <section class="card" aria-labelledby="update-h">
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
    <section class="card" aria-labelledby="update-h">
      <div class="update-grid">
        <div class="doc-col">
          <UpdateText rendered={shown} />
          {rewrite === null && busy && (
            <p class="muted" role="status">
              Writing an AI version beside it...
            </p>
          )}
          <div class="ai-row">
            <p class="muted version" role="status">
              Showing the{' '}
              <strong>
                {aiVersion !== null && useAi ? 'AI version' : 'original draft'}
              </strong>
              .
              {aiVersion !== null &&
                ` Reworded by ${aiVersion.by}. Every number checked against CoinGecko.`}
            </p>
            {aiVersion !== null && (
              <button
                type="button"
                class="secondary"
                onClick={() => {
                  setUseAi(!useAi);
                }}
              >
                {useAi ? 'Use the original draft' : 'Use the AI version'}
              </button>
            )}
          </div>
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
        </div>
        <SignView
          key={shown.text}
          mint={mirror.mint}
          text={shown.text}
          signer={signer}
          fetchFn={fetchFn}
        />
      </div>
      <details class="byo">
        <summary>Reword with your own Anthropic or OpenAI key</summary>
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
            class="secondary"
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
    </section>
  );
}

const EXPLORER = 'https://explorer.solana.com/tx/';
const COPIED_MS = 2000;
const CLUSTER_NAME: Readonly<Record<Cluster, string>> = {
  'mainnet-beta': 'Mainnet',
  devnet: 'Devnet',
};

const short = (address: string) =>
  `${address.slice(0, 4)}...${address.slice(-4)}`;

function Accepts({ remote }: { readonly remote: Remote<MintInspection> }) {
  return (
    <Async remote={remote} what="the wallet the verify page accepts">
      {(inspection: MintInspection) => {
        const accepted = acceptedSigners(inspection);
        return accepted.length === 0 ? (
          <p class="sign-note" role="status">
            No wallet can match this token. Its update authority and mint
            authority are revoked or held by a program, and no creator was
            found, so the verify page will say No to any signature.
          </p>
        ) : (
          <p class="sign-note" role="status">
            Only the token's {SIGNER}, its{' '}
            {accepted.map((who, i) => (
              <span key={who.role}>
                {i > 0 && ' or '}
                {SIGNER_ROLE[who.role]}{' '}
                <code title={who.address}>({short(who.address)})</code>
              </span>
            ))}
            , can sign.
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
  const [account, setAccount] = useState<string | null>(null);
  const [inspection] = useRemote(`${mint}@${cluster}`, () =>
    inspectMint(mint, cluster, fetchFn),
  );
  const accepted =
    inspection.status === 'ok' ? acceptedSigners(inspection.data) : [];
  const wrongWallet =
    account !== null &&
    accepted.length > 0 &&
    !accepted.some((who) => who.address === account);

  const connect = () => {
    if (wallet === undefined) return;
    setBusy(true);
    setFailure(null);
    signer
      .connect(wallet)
      .then(setAccount, (error: unknown) => {
        setFailure(message(error));
      })
      .finally(() => {
        setBusy(false);
      });
  };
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

  const copyAndText = (
    <div class="post">
      <button
        type="button"
        class="secondary"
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
      <details>
        <summary>Show exact signed text</summary>
        <textarea
          readOnly
          rows={8}
          value={text}
          aria-label="Exact text that gets signed"
        />
      </details>
    </div>
  );

  return (
    <div class={account === null ? 'sign panel' : 'sign panel connected'}>
      <h3>Sign this update</h3>
      {wallet !== undefined && account !== null && (
        <p class="wallet-ready">
          <span class="dot" aria-hidden="true" />
          Wallet ready: {wallet.name}
        </p>
      )}
      <p class="muted">
        Your wallet signs a memo holding the token and a hash of this exact
        text. Post exactly this text, because the verify page checks it.
      </p>
      <Accepts remote={inspection} />
      {wrongWallet && (
        <p class="error" role="alert">
          The connected wallet <code title={account}>({short(account)})</code>{' '}
          is not this token's authority, so the verify page would say No. Switch
          to{' '}
          {accepted.map((who, i) => (
            <span key={who.role}>
              {i > 0 && ' or '}
              <code title={who.address}>{short(who.address)}</code>
            </span>
          ))}{' '}
          in your wallet and connect again.
        </p>
      )}
      <div class="row">
        {wallets.length > 1 && (
          <label>
            Wallet
            <select
              value={String(pick)}
              onChange={(e) => {
                setPick(Number(e.currentTarget.value));
                setAccount(null);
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
                e.currentTarget.value === 'devnet' ? 'devnet' : 'mainnet-beta',
              );
            }}
          >
            <option value="mainnet-beta">Mainnet</option>
            <option value="devnet">Devnet</option>
          </select>
        </label>
      </div>
      {cluster === 'devnet' && (
        <p class="muted">A devnet signature verifies only a devnet token.</p>
      )}
      {wallet === undefined && (
        <p class="sign-note" role="status">
          No Solana wallet found in this browser. Phantom, Solflare and Backpack
          work. Install one and reload this page.{' '}
          <a href={devnet.update.verify}>See a signed devnet example</a>.
        </p>
      )}
      {account === null || wallet === undefined ? (
        <button
          type="button"
          class="sign-button"
          disabled={busy || wallet === undefined}
          onClick={connect}
        >
          {busy ? 'Waiting for wallet...' : 'Connect wallet to sign'}
        </button>
      ) : (
        <button
          type="button"
          class="sign-button"
          disabled={busy || wrongWallet}
          onClick={sign}
        >
          {busy ? 'Waiting for wallet...' : `Sign with ${wallet.name}`}
        </button>
      )}
      {failure !== null && (
        <p class="error" role="alert">
          {failure}
        </p>
      )}
      {signature !== null && (
        <div class="signed" role="status">
          <p class="signed-title">Signed on {CLUSTER_NAME[cluster]}</p>
          <p>
            <code title={signature}>{short(signature)}</code>
          </p>
          <p class="links">
            <a class="button" href={`/verify?${query}`}>
              Open the verify page
            </a>
            <a href={explorer} target="_blank" rel="noreferrer">
              View on Solana Explorer
            </a>
          </p>
        </div>
      )}
      {copyAndText}
    </div>
  );
}
