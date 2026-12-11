import type { Figure } from './evidence';

const SUFFIXES: readonly (readonly [number, string])[] = [
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'k'],
];

function trimmed(value: number, decimals: number): string {
  return String(Number(value.toFixed(decimals)));
}

function formatUsd(value: number): string {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  for (const [size, suffix] of SUFFIXES) {
    if (abs >= size) return `${sign}$${trimmed(abs / size, 2)}${suffix}`;
  }
  if (abs === 0) return '$0';
  if (abs >= 1) return `${sign}$${abs.toFixed(2)}`;
  // Four significant digits, so tiny meme-coin prices stay readable.
  const decimals = Math.min(20, 3 - Math.floor(Math.log10(abs)));
  return `${sign}$${abs.toFixed(decimals)}`;
}

/** Whole percent. 0 and 100 only when the rank is exactly that. */
export function percentileShown(value: number): number {
  if (value <= 0) return 0;
  if (value >= 100) return 100;
  return Math.min(99, Math.max(1, Math.round(value)));
}

/**
 * The one display format for a figure. Unit 'USD' gives $1.23M style,
 * unit '%' gives one decimal and a percent sign, 'percentile' a whole
 * percent, any other unit a plain number with comma groups.
 */
export function formatFigure(figure: Figure): string {
  const { value, unit } = figure;
  if (unit === 'USD') return formatUsd(value);
  if (unit === '%') return `${value.toFixed(1)}%`;
  // Display only: the figure keeps its exact value.
  if (unit === 'percentile') return `${String(percentileShown(value))}%`;
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
}
