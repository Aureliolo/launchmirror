import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { Figure } from '../shared/evidence';
import { formatUtc } from '../shared/cohort-wording';
import { formatFigure } from '../shared/format';

export type Remote<T> =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly message: string }
  | { readonly status: 'ok'; readonly data: T };

export const message = (error: unknown): string =>
  error instanceof Error ? error.message : 'Something went wrong.';

/** Runs load whenever key changes and ignores answers that arrive after a newer key. */
export function useRemote<T>(
  key: string | null,
  load: () => Promise<T>,
): [Remote<T>, () => void] {
  const [remote, setRemote] = useState<Remote<T>>({ status: 'idle' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (key === null) {
      setRemote({ status: 'idle' });
      return;
    }
    let current = true;
    setRemote({ status: 'loading' });
    load().then(
      (data) => {
        if (current) setRemote({ status: 'ok', data });
      },
      (error: unknown) => {
        if (current) setRemote({ status: 'error', message: message(error) });
      },
    );
    return () => {
      current = false;
    };
    // load closes over key, so key and tick are the only triggers.
  }, [key, tick]);
  return [
    remote,
    () => {
      setTick((n) => n + 1);
    },
  ];
}

export function Async<T>(props: {
  readonly remote: Remote<T>;
  readonly what: string;
  readonly children: (data: T) => ComponentChildren;
}) {
  const { remote } = props;
  if (remote.status === 'loading')
    return (
      <p class="muted" role="status">
        Loading {props.what}...
      </p>
    );
  if (remote.status === 'error')
    return (
      <p class="error" role="alert">
        Could not load {props.what}. {remote.message}
      </p>
    );
  if (remote.status === 'ok') return <>{props.children(remote.data)}</>;
  return null;
}

export function SourceMark({ figure }: { readonly figure: Figure }) {
  const [open, setOpen] = useState(false);
  return (
    <sup class={open ? 'src open' : 'src'}>
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Source of ${figure.label}`}
        onClick={() => {
          setOpen(!open);
        }}
      >
        CG
      </button>
      <span class="tip" role="tooltip">
        {figure.source.page !== undefined && (
          <>
            <a href={figure.source.page} target="_blank" rel="noreferrer">
              Open on GeckoTerminal
            </a>
            <br />
          </>
        )}
        CoinGecko <code>{figure.source.endpoint}</code>, fetched{' '}
        {formatUtc(figure.source.fetchedAt)}
      </span>
    </sup>
  );
}

export function FigureValue({ figure }: { readonly figure: Figure }) {
  return (
    <span class="num">
      {formatFigure(figure)}
      <SourceMark figure={figure} />
    </span>
  );
}
