import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Figure, Source } from '../shared/evidence';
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
  /** Keeps showing the last answer while a reload runs. */
  keep = false,
): [Remote<T>, () => void] {
  const [remote, setRemote] = useState<Remote<T>>({ status: 'idle' });
  const [tick, setTick] = useState(0);
  const loadedKey = useRef<string | null>(null);
  useEffect(() => {
    if (key === null) {
      loadedKey.current = null;
      setRemote({ status: 'idle' });
      return;
    }
    let current = true;
    const reloading = loadedKey.current === key;
    loadedKey.current = key;
    setRemote((last) =>
      keep && reloading && last.status === 'ok' ? last : { status: 'loading' },
    );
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

interface SourceEntry {
  readonly label: string;
  readonly source: Source;
}

function sourceLine(source: Source) {
  const fetched = `fetched ${formatFetched(source.fetchedAt)}`;
  return source.page === undefined ? (
    `CoinGecko data, ${fetched}`
  ) : (
    <>
      <a href={source.page} target="_blank" rel="noreferrer">
        {source.page.includes('/pools/')
          ? 'GeckoTerminal pool page'
          : 'GeckoTerminal token page'}
      </a>
      , {fetched}
    </>
  );
}

/** The hover text for one figure's source, for rows that share a section source line. */
export const sourceTitle = (source: Source): string =>
  `CoinGecko data, fetched ${formatFetched(source.fetchedAt)}`;

/**
 * A popup of every distinct source behind the entries. By default a small CG
 * mark after a figure. With line it is the section's "Data: CoinGecko" line.
 */
export function SourcesMark(props: {
  readonly entries: readonly SourceEntry[];
  readonly ariaLabel: string;
  readonly line?: boolean;
}) {
  const { entries, ariaLabel, line = false } = props;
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
  const groups = new Map<string, { labels: string[]; source: Source }>();
  for (const { label, source } of entries) {
    const key = `${source.endpoint}|${source.fetchedAt}|${source.page ?? ''}`;
    const group = groups.get(key);
    if (group) group.labels.push(label);
    else groups.set(key, { labels: [label], source });
  }
  const named = entries.length > 1;
  const Wrapper = line ? 'span' : 'sup';
  return (
    <Wrapper class={`src${line ? ' line' : ''}${open ? ' open' : ''}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={
          line
            ? undefined
            : 'CG: CoinGecko is the source. Open for the call and time.'
        }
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
        {line ? 'Sources' : 'CG'}
      </button>
      <span class="tip" role="tooltip">
        {[...groups.values()].map(({ labels, source }) => (
          <span class="src-group" key={source.endpoint + source.fetchedAt}>
            {named && <strong>{labels.join(', ')}: </strong>}
            {sourceLine(source)}
            <code class="api">{source.endpoint}</code>
          </span>
        ))}
      </span>
    </Wrapper>
  );
}

export function SourceMark({ figure }: { readonly figure: Figure }) {
  return (
    <SourcesMark
      ariaLabel={`Source of ${figure.label}`}
      entries={[{ label: figure.label, source: figure.source }]}
    />
  );
}

/** A value in the unit of a figure, for numbers a table or chart derives itself. */
const valueFigure = (value: number, unit: string): Figure => ({
  id: 'value',
  value,
  label: '',
  unit,
  source: { endpoint: '/', fetchedAt: '' },
});

export const formatValue = (value: number, unit: string): string =>
  formatFigure(valueFigure(value, unit), true);

/** The full digits of a price shown with a subscript count, for a hover title. */
export const fullValue = (value: number, unit = 'USD'): string | undefined => {
  const plain = formatFigure(valueFigure(value, unit));
  return plain === formatValue(value, unit) ? undefined : plain;
};

/** A percentage move with its sign, green or red. */
export function Change({ value }: { readonly value: number }) {
  const shown = formatValue(value, '%');
  const zero = /^-0(\.0+)?%$/.test(shown);
  const text = zero ? shown.slice(1) : shown;
  return (
    <span
      class={`num ${zero ? 'flat' : value > 0 ? 'up' : value < 0 ? 'down' : 'flat'}`}
    >
      {value > 0 ? `+${text}` : text}
    </span>
  );
}

/** change shows a sign and green or red, for a move that can go either way. A caller that shows its own source mark passes mark={false}. */
export function FigureValue(props: {
  readonly figure: Figure;
  readonly change?: boolean;
  readonly mark?: boolean;
}) {
  const { figure, change = false, mark = true } = props;
  const text = formatFigure(figure, true);
  const direction =
    figure.value > 0 ? 'up' : figure.value < 0 ? 'down' : 'flat';
  return (
    <span
      class={change ? `num ${direction}` : 'num'}
      title={figure.unit === 'USD' ? fullValue(figure.value) : undefined}
    >
      {change && figure.value > 0 ? `+${text}` : text}
      {mark && <SourceMark figure={figure} />}
    </span>
  );
}

/** Renders its children once the box has come near the screen, so charts below the fold cost nothing at first paint. Without IntersectionObserver it renders at once. */
export function WhenVisible(props: {
  readonly height: number;
  readonly children: ComponentChildren;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = box.current;
    if (seen || !el) return;
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
      },
      { rootMargin: '600px 0px' },
    );
    watch.observe(el);
    return () => {
      watch.disconnect();
    };
  }, [seen]);
  return seen ? (
    <>{props.children}</>
  ) : (
    <div
      ref={box}
      style={{ minHeight: `${String(props.height)}px` }}
      aria-hidden="true"
    />
  );
}

/** The width the chart's box has on screen, so one SVG unit is one pixel and the type stays readable. */
export function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const read = () => {
      const n = Math.round(box.getBoundingClientRect().width);
      if (n > 0) setWidth(n);
    };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(read);
    watch.observe(box);
    return () => {
      watch.disconnect();
    };
  }, []);
  return { ref, width };
}

export const PHONE = '(max-width: 40rem)';

/** Whether a media query matches now, kept current. False where the browser has no matchMedia. */
export function useMedia(query: string): boolean {
  const [on, setOn] = useState(
    () => typeof matchMedia === 'function' && matchMedia(query).matches,
  );
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const list = matchMedia(query);
    const read = () => {
      setOn(list.matches);
    };
    read();
    list.addEventListener('change', read);
    return () => {
      list.removeEventListener('change', read);
    };
  }, [query]);
  return on;
}
