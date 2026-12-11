import { useState } from 'preact/hooks';
import {
  getVerify,
  type Cluster,
  type SignerMatch,
  type VerifyResult,
} from './api';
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
}) {
  const { sig, cluster, fetchFn } = props;
  const [remote] = useRemote(`${sig}@${cluster}`, () =>
    getVerify(fetchFn, sig, cluster),
  );
  const [pasted, setPasted] = useState('');
  const [checked, setChecked] = useState<VerifyResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const check = () => {
    setFailure(null);
    getVerify(fetchFn, sig, cluster, pasted).then(
      setChecked,
      (error: unknown) => {
        setFailure(message(error));
      },
    );
  };

  return (
    <section aria-labelledby="verify-h">
      <h2 id="verify-h">Check a signed update</h2>
      <Async remote={remote} what="the transaction">
        {(result: VerifyResult) => (
          <>
            <dl class="facts">
              <dt>Token</dt>
              <dd>
                <code class="wrap">{result.memo.mint}</code>
              </dd>
              <dt>Update hash (SHA-256)</dt>
              <dd>
                <code class="wrap">{result.memo.textHash}</code>
              </dd>
              <dt>Signed by</dt>
              <dd>
                <code class="wrap">{result.signer}</code>
              </dd>
              <dt>Signer matches the token</dt>
              <dd>{MATCH_TEXT[result.signerMatches]}</dd>
            </dl>
            <p class="muted">{result.note}</p>
            <h3>Does this text match?</h3>
            <label>
              Paste the update text exactly as posted
              <textarea
                rows={8}
                value={pasted}
                onInput={(e) => {
                  setPasted(e.currentTarget.value);
                }}
              />
            </label>
            <button type="button" disabled={pasted === ''} onClick={check}>
              Check text
            </button>
            {failure !== null && (
              <p class="error" role="alert">
                {failure}
              </p>
            )}
            {checked?.textMatches === true && (
              <p class="notice" role="status">
                Yes, this text matches the signed hash.
              </p>
            )}
            {checked?.textMatches === false && (
              <p class="error" role="status">
                No, this text does not match the signed hash.
              </p>
            )}
          </>
        )}
      </Async>
    </section>
  );
}
