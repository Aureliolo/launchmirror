import { describe, expect, it } from 'vitest';
import { medianOf, rankAmong } from '../src/shared/rank';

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

describe('medianOf', () => {
  it('returns null for no values', () => {
    expect(medianOf([])).toBeNull();
  });
  it('takes the middle value, or the mean of the two middle ones', () => {
    expect(medianOf([9, 1, 5])).toBe(5);
    expect(medianOf([4, 1, 3, 2])).toBe(2.5);
  });
});
