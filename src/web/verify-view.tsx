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

const MATCH_TEXT: Readonly<Record<SignerMatch, string>> = {
  update_authority: "Yes, the signer is the token's update authority.",
  mint_authority: "Yes, the signer is the token's mint authority.",
  creator: "Yes, the signer is the token's creator.",
  none: "No, the signer is none of the token's update authority, mint authority or creator.",
};

const FIGURE = /\d{1,3}(?:,\d{3})+/;

const bump = (digits: string) =>
  digits.replace(/\d(?=\D*$)/, (d) => String((Number(d) + 1) % 10));

/** The text with one digit changed: the first comma-grouped figure, else the last digit anywhere, else a full stop appended. */
export function tampered(text: string): string {
  if (FIGURE.test(text)) return text.replace(FIGURE, bump);
  return /\d/.test(text) ? bump(text) : `${text}.`;
}

const verdictOf = (match: SignerMatch, checked: boolean | null) => {
  const who =
    match === 'none'
      ? "The signer is not this token's update authority, mint authority or creator."
      : `Signed by the token's ${SIGNER_ROLE[match]}.`;
  if (checked === null) return `${who} Text not checked yet.`;
  return `${who} ${checked ? 'The text matches.' : 'The text does not match.'}`;
};

/** The bare verify page: what to paste, the example, and the form. */
export function VerifyStart(props: { readonly example: string }) {
  const [empty, setEmpty] = useState(false);
  return (
    <section aria-labelledby="verify-h">
      <h2 id="verify-h">Check a signed update</h2>
      <p>
        Paste the signature the team posts with its update to see who signed it
        and whether the posted text is the text they signed.
      </p>
      <p>
        <a class="button" href={props.example}>
          See a devnet example
        </a>
      </p>
      <p class="muted">
        It is a devnet test token signed by its own update authority.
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
    </section>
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
    <section aria-labelledby="verify-h">
      <h2 id="verify-h">Check a signed update</h2>
      <p class="muted">
        This check runs in your browser, straight against Solana's public RPC.
      </p>
      <Async remote={remote} what="the transaction">
        {(result: VerifyResult) => (
          <>
            <p class={matches === false ? 'error' : undefined} role="status">
              <strong>{verdictOf(result.signerMatches, matches)}</strong>
            </p>
            <dl class="facts">
              <dt>Transaction</dt>
              <dd>
                <a href={explorerTxUrl(sig, cluster)}>
                  <code class="wrap">{sig}</code>
                </a>
              </dd>
              <dt>Token</dt>
              <dd>
                <a href={explorerAddressUrl(result.memo.mint, cluster)}>
                  <code class="wrap">{result.memo.mint}</code>
                </a>
              </dd>
              <dt>Update hash (SHA-256)</dt>
              <dd>
                <code class="wrap">{result.memo.textHash}</code>
              </dd>
              <dt>Signed by</dt>
              <dd>
                <a href={explorerAddressUrl(result.signer, cluster)}>
                  <code class="wrap">{result.signer}</code>
                </a>
              </dd>
              <dt>Signer matches the token</dt>
              <dd>{MATCH_TEXT[result.signerMatches]}</dd>
            </dl>
            {result.signerMatches === 'none' && (
              <p class="muted">{result.note}</p>
            )}
            <h3>Does this text match?</h3>
            <label>
              Paste the update text exactly as posted
              <textarea
                rows={8}
                placeholder="Paste the posted text"
                value={pasted}
                onInput={(e) => {
                  setPasted(e.currentTarget.value);
                  setMatches(null);
                }}
              />
            </label>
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
              <>
                {' '}
                <button
                  type="button"
                  onClick={() => {
                    setPasted(exampleText);
                    check(exampleText, result.memo);
                  }}
                >
                  Paste the example text
                </button>{' '}
                <button
                  type="button"
                  onClick={() => {
                    const copy = tampered(exampleText);
                    setPasted(copy);
                    check(copy, result.memo);
                  }}
                >
                  Try a tampered copy
                </button>
              </>
            )}
            {failure !== null && (
              <p class="error" role="alert">
                {failure}
              </p>
            )}
            {matches === true && (
              <p class="ok" role="status">
                Yes, this text matches the signed hash.
              </p>
            )}
            {matches === false && (
              <p class="error" role="status">
                No, this text does not match the signed hash.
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
