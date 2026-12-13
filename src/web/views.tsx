import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { PHONE, useMedia } from './ui';

export const VIEWS = [
  { id: 'overview', label: 'Overview' },
  { id: 'trading', label: 'Trading' },
  { id: 'pools', label: 'Pools' },
  { id: 'ranking', label: 'Ranking' },
  { id: 'side', label: 'Side by side' },
  { id: 'charts', label: 'Charts' },
  { id: 'watch', label: 'Watch' },
  { id: 'update', label: 'Update' },
] as const;

export type ViewId = (typeof VIEWS)[number]['id'];

/** An unknown or missing hash opens the Overview. */
export function viewFromHash(hash: string): ViewId {
  const id = hash.replace(/^#/, '');
  return VIEWS.find((v) => v.id === id)?.id ?? 'overview';
}

export const viewHref = (mint: string, id: ViewId) => `/?mint=${mint}#${id}`;

export function ViewNav(props: {
  readonly mint: string;
  readonly active: ViewId;
  readonly available: readonly ViewId[];
  readonly onSelect: (id: ViewId) => void;
}) {
  const { mint, active, available, onSelect } = props;
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const strip = nav.current;
    const link = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (strip && link && strip.scrollWidth > strip.clientWidth)
      strip.scrollLeft =
        link.offsetLeft - (strip.clientWidth - link.offsetWidth) / 2;
  }, [active]);
  return (
    <nav class="side-nav" aria-label="Views" ref={nav}>
      <a href="/" class="side-link">
        Home
      </a>
      <ul>
        {VIEWS.filter((v) => available.includes(v.id)).map((v) => (
          <li key={v.id}>
            <a
              class="side-link"
              href={viewHref(mint, v.id)}
              aria-current={v.id === active ? 'page' : undefined}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0)
                  return;
                e.preventDefault();
                onSelect(v.id);
              }}
            >
              {v.label}
            </a>
          </li>
        ))}
      </ul>
      <a href="/verify" class="side-link">
        Verify an update
      </a>
    </nav>
  );
}

const SCROLLERS =
  '.pane, .table-scroll, .home-log > .card, .home-side .launch-list';

/** Marks each scrolling box that has more below it, for the "More below" cue. */
export function useScrollCue(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const mark = () => {
      for (const box of el.querySelectorAll<HTMLElement>(SCROLLERS)) {
        if (box.scrollHeight - box.scrollTop - box.clientHeight > 1)
          box.dataset['more'] = '';
        else delete box.dataset['more'];
        if (box.scrollWidth - box.scrollLeft - box.clientWidth > 1)
          box.dataset['moreX'] = '';
        else delete box.dataset['moreX'];
      }
    };
    el.addEventListener('scroll', mark, true);
    const changes = new MutationObserver(mark);
    changes.observe(el, {
      childList: true,
      subtree: true,
      attributeFilter: ['hidden'],
    });
    const resize =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(mark);
    resize?.observe(el);
    window.addEventListener('resize', mark);
    mark();
    return () => {
      el.removeEventListener('scroll', mark, true);
      changes.disconnect();
      resize?.disconnect();
      window.removeEventListener('resize', mark);
    };
  }, [root]);
}

/** A box whose scrolling cards show the "More below" cue. */
export function CueBox(props: {
  readonly className: string;
  readonly children: ComponentChildren;
}) {
  const root = useRef<HTMLDivElement>(null);
  useScrollCue(root);
  return (
    <div class={props.className} ref={root}>
      {props.children}
    </div>
  );
}

/** Every view stays mounted, so switching keeps fetched data and charts already drawn. */
export function Pane(props: {
  readonly id: ViewId;
  readonly active: ViewId | undefined;
  readonly className?: string;
  readonly children: ComponentChildren;
}) {
  return (
    <div
      class={props.className === undefined ? 'pane' : `pane ${props.className}`}
      id={`view-${props.id}`}
      hidden={props.id !== props.active}
    >
      {props.children}
    </div>
  );
}

export interface Part {
  readonly id: string;
  readonly name: string;
  readonly node: ComponentChildren;
}

/** A segmented control: one button per item, the active one pressed. */
export function SegTabs(props: {
  readonly label: string;
  readonly items: readonly { readonly id: string; readonly name: string }[];
  readonly active: string | undefined;
  readonly onSelect: (id: string) => void;
}) {
  const { label, items, active, onSelect } = props;
  return (
    <div class="seg-tabs" role="group" aria-label={label}>
      {items.map((item) => (
        <button
          type="button"
          key={item.id}
          aria-pressed={item.id === active}
          onClick={() => {
            onSelect(item.id);
          }}
        >
          {item.name}
        </button>
      ))}
    </div>
  );
}

/** On a phone one part shows at a time under a segmented control. Wider screens show the children as laid out. */
export function Segments(props: {
  readonly label: string;
  readonly parts: readonly Part[];
  readonly children: ComponentChildren;
}) {
  const { label, parts, children } = props;
  const phone = useMedia(PHONE);
  const [active, setActive] = useState(parts[0]?.id);
  if (!phone) return <>{children}</>;
  return (
    <>
      <SegTabs
        label={label}
        items={parts}
        active={active}
        onSelect={setActive}
      />
      {parts.map((part) => (
        <div class="segment" key={part.id} hidden={part.id !== active}>
          {part.node}
        </div>
      ))}
    </>
  );
}
