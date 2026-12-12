import { describe, expect, it } from 'vitest';
import { isOffensive } from '../src/worker/offensive';

const BAD = ['f', 'u', 'c', 'k'].join('');
const word = (...letters: string[]) => letters.join('');
const SLURS = [
  word('s', 'p', 'i', 'c'),
  word('c', 'o', 'o', 'n'),
  word('w', 'e', 't', 'b', 'a', 'c', 'k'),
  word('b', 'e', 'a', 'n', 'e', 'r'),
  word('p', 'a', 'k', 'i'),
  word('g', 'o', 'o', 'k'),
  word('n', 'i', 'g', 'g', 'e', 'r'),
];

describe('isOffensive', () => {
  it('flags a bad name or ticker, however it is spelled', () => {
    expect(isOffensive(`${BAD} coin`)).toBe(true);
    expect(isOffensive('ok', BAD.toUpperCase())).toBe(true);
    expect(isOffensive(['f', 'u', '.', 'c', 'k'].join(''))).toBe(true);
  });

  it.each(SLURS)('flags a racial slur plain, spaced and dotted', (slur) => {
    expect(isOffensive(slur)).toBe(true);
    expect(isOffensive(slur.toUpperCase())).toBe(true);
    expect(isOffensive(Array.from(slur).join(' '))).toBe(true);
    expect(isOffensive(Array.from(slur).join('.'))).toBe(true);
  });

  it('leaves ordinary names and missing ones alone', () => {
    expect(isOffensive('Heartbeat', 'HBT')).toBe(false);
    expect(isOffensive('Classic Assistant', null, undefined)).toBe(false);
    for (const ok of [
      'Raccoon',
      'Tycoon',
      'Cocoon',
      'Spicy',
      'Pakistan',
      'Hello World',
    ])
      expect(isOffensive(ok)).toBe(false);
  });
});
