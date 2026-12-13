import { useState } from 'preact/hooks';
import { textMatchesMemo } from '../shared/attest';
import {
  explorerAddressUrl,
  explorerTxUrl,
  SIGNER_ROLE,
  verifySignature,
  VerifyError,
  type SignerMatch,
  type VerifyResult,
} from '../shared/verify';
import type { Cluster } from './api';
import { Async, message, useRemote } from './ui';

const short = (value: string) => `${value.slice(0, 4)}...${value.slice(-4)}`;

function Value(props: {
  readonly label: string;
  readonly value: string;
  readonly href?: string;
}) {
  const { label, value, href } = props;
  const [copied, setCopied] = useState(false);
  const shown = <code title={value}>{short(value)}</code>;
  return (
    <dd>
      {href === undefined ? shown : <a href={href}>{shown}</a>}
      <button
        type="button"
        class="copy"
        aria-label={`Copy ${label}`}
        onClick={() => {
          navigator.clipboard.writeText(value).then(
            () => {
              setCopied(true);
            },
            () => undefined,
          );
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </dd>
  );
}

const FIGURE = /\d{1,3}(?:,\d{3})+/;

const bump = (digits: string) =>
  digits.replace(/\d(?=\D*$)/, (d) => String((Number(d) + 1) % 10));

/** The text with one digit changed: the first comma-grouped figure, else the last digit anywhere, else a full stop appended. */
export function tampered(text: string): string {
  if (FIGURE.test(text)) return text.replace(FIGURE, bump);
  return /\d/.test(text) ? bump(text) : `${text}.`;
}

/** The one name for the role that may sign, shared with the sign panel. */
export const SIGNER = 'authorised signer';

const signerVerdict = (match: SignerMatch) =>
  match === 'none'
    ? `The signer is not this token's ${SIGNER}, which is its update authority, mint authority or creator.`
    : `Signed by the token's ${SIGNER}, its ${SIGNER_ROLE[match]}.`;

type TextState = 'verified' | 'mismatch' | 'unsigned';

const TEXT_TITLE: Readonly<Record<TextState, string>> = {
  verified: 'Verified',
  mismatch: 'Does not match',
  unsigned: 'Text matches, signer not recognised',
};

const TEXT_BODY: Readonly<Record<TextState, string>> = {
  verified: 'This is exactly the text that was signed.',
  mismatch:
    'This text does not match what was signed. Even one changed character fails.',
  unsigned: 'This is the text that was signed, but not by a recognised signer.',
};

const textState = (match: SignerMatch, matches: boolean): TextState =>
  !matches ? 'mismatch' : match === 'none' ? 'unsigned' : 'verified';

export function HowAnyoneChecks() {
  return (
    <>
      <h3>How anyone checks it</h3>
      <ol>
        <li>The signer posts the exact text from the draft.</li>
        <li>
          The wallet signs a memo holding the token and a hash of that text.
        </li>
        <li>
          The verify page recomputes the hash and checks the signer is the
          token's authority.
        </li>
      </ol>
      <p class="muted small">
        Change one character and the hash differs, so the page says No.
      </p>
    </>
  );
}

/** The bare verify page: what to paste, the example, and the form. */
export function VerifyStart(props: { readonly example: string }) {
  const [empty, setEmpty] = useState(false);
  return (
    <div class="verify-start">
      <section class="card" aria-labelledby="verify-h">
        <h2 id="verify-h">Check a signed update</h2>
        <p>
          Paste the signature the team posts with its update to see who signed
          it and whether the posted text is the text they signed.
        </p>
        <form
          class="verify-form"
          method="get"
          action="/verify"
          onSubmit={(e) => {
            const sig = new FormData(e.currentTarget).get('sig');
            if (typeof sig !== 'string' || sig.trim() === '') {
              e.preventDefault();
              setEmpty(true);
            }
          }}
        >
          <label>
            Transaction signature
            <input
              name="sig"
              spellcheck={false}
              onInput={() => {
                setEmpty(false);
              }}
            />
          </label>
          <label>
            Network
            <select name="cluster">
              <option value="mainnet-beta">Mainnet</option>
              <option value="devnet">Devnet</option>
            </select>
          </label>
          <button type="submit">Verify</button>
        </form>
        {empty && (
          <p class="error" role="alert">
            Paste a transaction signature first.
          </p>
        )}
        <p class="muted">
          No signature to hand? <a href={props.example}>See a devnet example</a>
          . It is a devnet test token signed by its own update authority. Devnet
          is Solana's practice network, so the update holds one on-chain figure,
          its total supply, rather than CoinGecko figures.
        </p>
      </section>
      <aside class="card verify-how">
        <HowAnyoneChecks />
      </aside>
    </div>
  );
}

export function VerifyView(props: {
  readonly sig: string;
  readonly cluster: Cluster;
  readonly fetchFn: typeof fetch;
  /** The signed text of the example, offered through buttons and never filled in. */
  readonly exampleText?: string;
}) {
  const { sig, cluster, fetchFn, exampleText } = props;
  const [historyLimit, setHistoryLimit] = useState(false);
  const [remote] = useRemote(`${sig}@${cluster}`, () => {
    setHistoryLimit(false);
    return verifySignature(sig, cluster, fetchFn).catch((error: unknown) => {
      setHistoryLimit(
        error instanceof VerifyError && error.kind === 'history-limit',
      );
      throw error;
    });
  });
  const [pasted, setPasted] = useState('');
  const [matches, setMatches] = useState<boolean | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const check = (text: string, memo: VerifyResult['memo']) => {
    setFailure(null);
    textMatchesMemo(text, memo).then(setMatches, (error: unknown) => {
      setFailure(message(error));
    });
  };

  return (
    <section class="card" aria-labelledby="verify-h">
      <h2 id="verify-h" class="page-title">
        Check a signed update
        {cluster === 'devnet' && <span class="badge devnet">Devnet</span>}
      </h2>
      <p class="muted">
        This check runs in your browser, straight against Solana's public RPC.
      </p>
      {cluster === 'devnet' && (
        <p class="devnet-note">
          Devnet is Solana's practice network. Its tokens are free test tokens
          with no market, so CoinGecko has no prices for them.
          {exampleText !== undefined &&
            " This example signs one figure, the token's total supply, read from devnet. On mainnet the same check covers the CoinGecko figures in an update."}
        </p>
      )}
      <Async remote={remote} what="the transaction">
        {(result: VerifyResult) => (
          <>
            <div
              class={`verdict signer ${result.signerMatches === 'none' ? 'unknown' : 'verified'}`}
            >
              <p class="verdict-title">
                {result.signerMatches === 'none'
                  ? 'Signer not recognised'
                  : 'Signer recognised'}
              </p>
              <p role="status">
                <strong>{signerVerdict(result.signerMatches)}</strong>
              </p>
            </div>
            <dl class="facts">
              <dt>Transaction</dt>
              <Value
                label="transaction signature"
                value={sig}
                href={explorerTxUrl(sig, cluster)}
              />
              <dt>Token</dt>
              <Value
                label="token address"
                value={result.memo.mint}
                href={explorerAddressUrl(result.memo.mint, cluster)}
              />
              <dt>Signed by</dt>
              <Value
                label="signer address"
                value={result.signer}
                href={explorerAddressUrl(result.signer, cluster)}
              />
              <dt>Update hash (SHA-256)</dt>
              <Value label="update hash" value={result.memo.textHash} />
            </dl>
            {result.signerMatches === 'none' && (
              <p class="muted">{result.note}</p>
            )}
            <h3>Does this text match?</h3>
            <label>
              Paste the update text exactly as posted
              <textarea
                rows={Math.min(14, Math.max(3, pasted.split('\n').length))}
                placeholder="Paste the posted text"
                value={pasted}
                onInput={(e) => {
                  setPasted(e.currentTarget.value);
                  setMatches(null);
                }}
              />
            </label>
            <div class="check-actions">
              <button
                type="button"
                disabled={pasted === ''}
                onClick={() => {
                  check(pasted, result.memo);
                }}
              >
                Check text
              </button>
              {exampleText !== undefined && (
                <span class="try">
                  Try it:
                  <button
                    type="button"
                    class="link"
                    onClick={() => {
                      setPasted(exampleText);
                      check(exampleText, result.memo);
                    }}
                  >
                    Paste the example text
                  </button>
                  <button
                    type="button"
                    class="link"
                    onClick={() => {
                      const copy = tampered(exampleText);
                      setPasted(copy);
                      check(copy, result.memo);
                    }}
                  >
                    Try a tampered copy
                  </button>
                </span>
              )}
            </div>
            {matches !== null && (
              <div
                class={`verdict text ${textState(result.signerMatches, matches)}`}
              >
                <p class="verdict-title">
                  {TEXT_TITLE[textState(result.signerMatches, matches)]}
                </p>
                <p role="status">
                  <strong>
                    {TEXT_BODY[textState(result.signerMatches, matches)]}
                  </strong>
                </p>
              </div>
            )}
            {failure !== null && (
              <p class="error" role="alert">
                {failure}
              </p>
            )}
          </>
        )}
      </Async>
      {historyLimit && (
        <p>
          <a href={explorerTxUrl(sig, cluster)}>
            {explorerTxUrl(sig, cluster)}
          </a>
        </p>
      )}
    </section>
  );
}
