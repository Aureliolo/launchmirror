export interface Source {
  /** CoinGecko API path without host or query, never the key. */
  readonly endpoint: string;
  /** ISO 8601 time of the fetch. */
  readonly fetchedAt: string;
  /** Public GeckoTerminal page a holder can open to check the figure. */
  readonly page?: string;
}

const GECKOTERMINAL = 'https://www.geckoterminal.com/solana';

export const poolPage = (pool: string): string =>
  `${GECKOTERMINAL}/pools/${pool}`;

/** The token's main pool page when a pool is known, else its token page. */
export const sourcePage = (mint: string, pool: string | null): string =>
  pool ? poolPage(pool) : `${GECKOTERMINAL}/tokens/${mint}`;

export interface Figure {
  readonly id: string;
  readonly value: number;
  readonly label: string;
  readonly unit: string;
  readonly source: Source;
  /** Size of the field for unit 'rank', where value is the position in it. */
  readonly outOf?: number;
}

// Runtime check, since figures can be built from untyped JSON.
function isSource(value: unknown): value is Source {
  if (typeof value !== 'object' || value === null) return false;
  const { endpoint, fetchedAt } = value as Partial<
    Record<keyof Source, unknown>
  >;
  return (
    typeof endpoint === 'string' &&
    endpoint.startsWith('/') &&
    typeof fetchedAt === 'string' &&
    !Number.isNaN(Date.parse(fetchedAt))
  );
}

/** One launched token as the mirror shows it. Every number is a Figure. */
export interface Profile {
  readonly mint: string;
  readonly launchpad: string;
  readonly dex: string;
  readonly pool: string;
  readonly figures: readonly Figure[];
}

export class EvidenceLedger {
  private readonly figures = new Map<string, Figure>();

  add(figure: Figure): void {
    if (!isSource(figure.source)) {
      throw new Error(`Figure ${figure.id} has no valid source`);
    }
    if (!Number.isFinite(figure.value)) {
      throw new Error(`Figure ${figure.id} has no finite value`);
    }
    if (figure.unit === 'rank' && !Number.isInteger(figure.outOf)) {
      throw new Error(`Figure ${figure.id} is a rank without a field size`);
    }
    this.figures.set(figure.id, figure);
  }

  get(id: string): Figure | undefined {
    return this.figures.get(id);
  }

  all(): Figure[] {
    return [...this.figures.values()];
  }
}
