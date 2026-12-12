import { describe, expect, it } from 'vitest';
import { taper } from '../src/components/AudioVisualizer/AudioVisualizer';

describe('visualizer shape', () => {
  it.each([12, 30])('is tallest in the middle and tapers to tiny pins at both edges (center %i)', (c) => {
    expect(taper(0, c)).toBe(1);
    expect(taper(c, c)).toBeCloseTo(0.03, 2);              // outermost pin
    expect(taper(c - 1, c)).toBeLessThan(0.1);             // 2nd from the edge
    expect(taper(c - 2, c)).toBeLessThan(0.15);            // 3rd from the edge
    for (let d = 1; d <= c; d++) expect(taper(d, c)).toBeLessThan(taper(d - 1, c)); // strictly falls outward
    expect(taper(-5, c)).toBe(taper(5, c));                // symmetric
  });
});
