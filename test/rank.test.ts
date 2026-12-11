import { describe, expect, it } from 'vitest';
import { percentileRank } from '../src/shared/rank';

describe('percentileRank', () => {
  it('returns null for an empty cohort', () => {
    expect(percentileRank(5, [])).toBeNull();
  });
  it('ranks against one peer', () => {
    expect(percentileRank(5, [1])).toBe(100);
    expect(percentileRank(5, [9])).toBe(0);
    expect(percentileRank(5, [5])).toBe(50);
  });
  it('counts ties as half', () => {
    expect(percentileRank(2, [1, 2, 2, 3])).toBe(50);
    expect(percentileRank(7, [7, 7, 7, 7])).toBe(50);
  });
  it('gives the extremes of a cohort', () => {
    expect(percentileRank(10, [1, 2, 3, 4])).toBe(100);
    expect(percentileRank(0, [1, 2, 3, 4])).toBe(0);
  });
});
