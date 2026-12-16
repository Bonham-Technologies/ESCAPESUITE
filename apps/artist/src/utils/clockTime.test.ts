import { describe, expect, it } from 'vitest';
import { clockTime } from './clockTime';

describe('clockTime (ESCSUITE-603)', () => {
  it.each([
    [0, '0:00.00'],
    [5.1, '0:05.10'],
    [59.994, '0:59.99'],
    [59.995, '1:00.00'],
    [59.999, '1:00.00'],
    [60, '1:00.00'],
    [119.994, '1:59.99'],
    [119.996, '2:00.00'],
    [605.5, '10:05.50'],
  ])('writes %f s as %s', (seconds, text) => {
    expect(clockTime(seconds)).toBe(text);
  });
});
