import { useState } from 'preact/hooks';
import { textMatchesMemo } from '../shared/attest';
import {
  explorerAddressUrl,
  explorerTxUrl,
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

export function VerifyView(props: {
  readonly sig: string;
  readonly cluster: Cluster;
  readonly fetchFn: typeof fetch;
  /** Text to start the match box with, such as the example's signed text. */
  readonly initialText?: string;
}) {
  const { sig, cluster, fetchFn, initialText = '' } = props;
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
  const [pasted, setPasted] = useState(initialText);
  const [matches, setMatches] = useState<boolean | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  return (
    <section aria-labelledby="verify-h">
      <h2 id="verify-h">Check a signed update</h2>
      <p class="muted">
        This check runs in your browser, straight against Solana's public RPC.
      </p>
      <Async remote={remote} what="the transaction">
        {(result: VerifyResult) => (
          <>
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
                setFailure(null);
                textMatchesMemo(pasted, result.memo).then(
                  setMatches,
                  (error: unknown) => {
                    setFailure(message(error));
                  },
                );
              }}
            >
              Check text
            </button>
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
