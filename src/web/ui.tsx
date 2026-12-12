import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useState } from 'preact/hooks';
import type { Figure } from '../shared/evidence';
import { formatFetched } from '../shared/cohort-wording';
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

let closeOpenMark: (() => void) | undefined;

export function SourceMark({ figure }: { readonly figure: Figure }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => {
    setOpen(false);
  }, []);
  useEffect(
    () => () => {
      if (closeOpenMark === close) closeOpenMark = undefined;
    },
    [close],
  );
  const { page, endpoint, fetchedAt } = figure.source;
  const fetched = `fetched ${formatFetched(fetchedAt)}`;
  return (
    <sup class={open ? 'src open' : 'src'}>
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Source of ${figure.label}`}
        onClick={() => {
          if (open) {
            closeOpenMark = undefined;
            close();
            return;
          }
          closeOpenMark?.();
          closeOpenMark = close;
          setOpen(true);
        }}
      >
        CG
      </button>
      <span class="tip" role="tooltip">
        {page === undefined ? (
          `CoinGecko data, ${fetched}`
        ) : (
          <>
            <a href={page} target="_blank" rel="noreferrer">
              {page.includes('/pools/')
                ? 'GeckoTerminal pool page'
                : 'GeckoTerminal token page'}
            </a>
            , {fetched}
          </>
        )}
        <code class="api">{endpoint}</code>
      </span>
    </sup>
  );
}

/** change shows a sign and green or red, for a move that can go either way. */
export function FigureValue(props: {
  readonly figure: Figure;
  readonly change?: boolean;
}) {
  const { figure, change = false } = props;
  const text = formatFigure(figure);
  const direction =
    figure.value > 0 ? 'up' : figure.value < 0 ? 'down' : 'flat';
  return (
    <span class={change ? `num ${direction}` : 'num'}>
      {change && figure.value > 0 ? `+${text}` : text}
      <SourceMark figure={figure} />
    </span>
  );
}
