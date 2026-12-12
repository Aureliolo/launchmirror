import type { Figure } from './evidence';

const SUFFIXES: readonly (readonly [number, string])[] = [
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'k'],
];

/** Three significant figures, so every amount above $1 reads at one precision. */
const threeFigures = (value: number): string =>
  String(Number(value.toPrecision(3)));

export const DEX_NAMES: Readonly<Record<string, string>> = {
  'pump-fun': 'pump.fun',
  pumpswap: 'PumpSwap',
  'meteora-dbc': 'Meteora DBC',
  'meteora-damm-v2': 'Meteora DAMM v2',
  meteora: 'Meteora DLMM',
  'meteora-dlmm-pro': 'Meteora DLMM Pro',
  raydium: 'Raydium',
  'raydium-clmm': 'Raydium CLMM',
  'raydium-cpmm': 'Raydium CPMM',
  orca: 'Orca',
  'bonk-fun': 'Bonk.fun',
  'lifinity-v2': 'Lifinity',
  fluxbeam: 'FluxBeam',
  moonshot: 'Moonshot',
};

/** The one spelling of a dex id wherever the page or a draft names a venue. */
export const dexName = (id: string): string => DEX_NAMES[id] ?? id;

const SUBSCRIPTS = '₀₁₂₃₄₅₆₇₈₉';
/** Leading zeros after the point from which a price is written as 0.0₅8731. */
const SUBSCRIPT_ZEROS = 4;

function formatUsd(value: number, subscript: boolean): string {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  for (const [size, suffix] of SUFFIXES) {
    if (abs >= size) return `${sign}$${threeFigures(abs / size)}${suffix}`;
  }
  if (abs === 0) return '$0';
  if (abs >= 1) {
    const text = abs.toPrecision(3);
    // 999.6 rounds to 1.00e+3, which is $1k.
    return text.includes('e')
      ? `${sign}$${threeFigures(abs / 1e3)}k`
      : `${sign}$${text}`;
  }
  if (subscript) {
    const [mantissa = '', exponent = '0'] = abs.toExponential(3).split('e');
    const zeros = -Number(exponent) - 1;
    if (zeros >= SUBSCRIPT_ZEROS) {
      const marks = Array.from(String(zeros), (d) => SUBSCRIPTS[Number(d)]);
      const digits = mantissa.replace('.', '').replace(/(?<=\d)0+$/, '');
      return `${sign}$0.0${marks.join('')}${digits}`;
    }
  }
  // Four significant digits, so tiny meme-coin prices stay readable.
  const decimals = Math.min(20, 3 - Math.floor(Math.log10(abs)));
  return `${sign}$${abs.toFixed(decimals)}`;
}

/**
 * The one display format for a figure. Unit 'USD' gives $1.23M style,
 * unit '%' gives one decimal and a percent sign, 'rank' gives #3 of 39,
 * any other unit a plain number with comma groups. subscript writes a long
 * run of zeros in a small price as a subscript count. Text that is signed or
 * number-checked keeps the plain digits.
 */
export function formatFigure(figure: Figure, subscript = false): string {
  const { value, unit, outOf } = figure;
  if (unit === 'USD') return formatUsd(value, subscript);
  if (unit === 'SOL')
    return `${formatUsd(value, subscript).replace('$', '')} SOL`;
  if (unit === '%') return `${value.toFixed(1)}%`;
  // Display only: the figure keeps its exact value.
  if (unit === 'rank' && outOf !== undefined)
    return `#${String(value)} of ${String(outOf)}`;
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
}
