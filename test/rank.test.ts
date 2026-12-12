import { describe, expect, it } from 'vitest';
import { rankAmong } from '../src/shared/rank';

describe('rankAmong', () => {
  it('returns null for an empty cohort', () => {
    expect(rankAmong(5, [])).toBeNull();
  });
  it('ranks the highest value first in a field that counts itself', () => {
    expect(rankAmong(10, [1, 2, 3, 4])).toEqual({ position: 1, outOf: 5 });
    expect(rankAmong(2.5, [1, 2, 3, 4])).toEqual({ position: 3, outOf: 5 });
    expect(rankAmong(0, [1, 2, 3, 4])).toEqual({ position: 5, outOf: 5 });
  });
  it('counts a tie against the value', () => {
    expect(rankAmong(2, [1, 2, 2, 3])).toEqual({ position: 4, outOf: 5 });
    expect(rankAmong(7, [7, 7, 7, 7])).toEqual({ position: 5, outOf: 5 });
  });
});
