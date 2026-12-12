import { describe, expect, it } from 'vitest';
import { isLivePeer, medianOf, rankAmong, stripAxis } from '../src/shared/rank';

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

describe('isLivePeer', () => {
  it('needs 24h volume of at least $1,000', () => {
    expect(isLivePeer({ volume24h: 1000 })).toBe(true);
    expect(isLivePeer({ volume24h: 999 })).toBe(false);
    expect(isLivePeer({ volume24h: null })).toBe(false);
    expect(isLivePeer({})).toBe(false);
  });
});

describe('stripAxis', () => {
  it('spreads positive values on a log scale', () => {
    const at = stripAxis([10, 100, 1000], false);
    expect(at(10)).toBe(0);
    expect(at(100)).toBeCloseTo(0.5);
    expect(at(1000)).toBe(1);
  });
  it('stays linear for signed changes and for sets holding a zero', () => {
    expect(stripAxis([-10, 0, 10], true)(0)).toBeCloseTo(0.5);
    expect(stripAxis([0, 50, 100], false)(50)).toBeCloseTo(0.5);
  });
  it('puts a single value in the middle', () => {
    expect(stripAxis([5, 5], false)(5)).toBe(0.5);
  });
});
