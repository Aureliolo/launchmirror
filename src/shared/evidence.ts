export interface Source {
  /** CoinGecko API path without host or query, never the key. */
  readonly endpoint: string;
  /** ISO 8601 time of the fetch. */
  readonly fetchedAt: string;
}

export interface Figure {
  readonly id: string;
  readonly value: number;
  readonly label: string;
  readonly unit: string;
  readonly source: Source;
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
    this.figures.set(figure.id, figure);
  }

  get(id: string): Figure | undefined {
    return this.figures.get(id);
  }

  all(): Figure[] {
    return [...this.figures.values()];
  }
}
