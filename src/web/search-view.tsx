import type { SearchList } from '../shared/search';
import { shortMint } from '../shared/activity';
import { formatFigure } from '../shared/format';
import { initial } from './launches-view';

export type Lookup =
  | { readonly status: 'idle' }
  | { readonly status: 'searching'; readonly query: string }
  | {
      readonly status: 'done';
      readonly query: string;
      readonly list: SearchList;
    }
  | { readonly status: 'error'; readonly message: string };

const usd = (value: number) =>
  formatFigure({
    id: 'usd',
    value,
    label: '',
    unit: 'USD',
    source: { endpoint: '/', fetchedAt: '' },
  });

/** Where a name or ticker search stands: pending, a pick list, or one plain not-found line. */
export function SearchView(props: {
  readonly lookup: Lookup;
  readonly onPick: (mint: string) => void;
}) {
  const { lookup, onPick } = props;
  if (lookup.status === 'idle') return null;
  if (lookup.status === 'searching')
    return (
      <p class="muted" role="status">
        Searching Solana for {lookup.query}...
      </p>
    );
  if (lookup.status === 'error')
    return (
      <p class="error" role="alert">
        {lookup.message}
      </p>
    );
  if (lookup.list.hits.length === 0)
    return (
      <p class="error" role="alert">
        No Solana token found for {lookup.query}. Check the spelling, paste the
        mint address, or pick a token from{' '}
        <a href="/#launches">New on Solana</a>.
      </p>
    );
  return (
    <section class="card search-results" aria-labelledby="search-h">
      <h2 id="search-h">Tokens matching {lookup.query}</h2>
      <ul class="search-list">
        {lookup.list.hits.map((hit) => (
          <li key={hit.mint}>
            <button
              type="button"
              class="search-hit"
              onClick={() => {
                onPick(hit.mint);
              }}
            >
              {hit.image === null ? (
                <span class="logo" aria-hidden="true">
                  {initial(hit.name)}
                </span>
              ) : (
                <img src={hit.image} alt="" width="32" height="32" />
              )}
              <span class="launch-name">
                <strong>{hit.name}</strong>
                <span class="muted">
                  {hit.symbol ?? ''} {shortMint(hit.mint)}
                </span>
              </span>
              <span class="num">
                {hit.liquidityUsd === null
                  ? ''
                  : `${usd(hit.liquidityUsd)} liquidity`}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
