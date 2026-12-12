import { describe, expect, it } from 'vitest';
import { computeNotchGeometry, inferNotch, NOTCH_WINDOW, pickScreen, ScreenDescriptor } from '../shared/geometry';

// Real values reported by the native helper on a 14" MacBook Pro (default scaled resolution).
const mbp14: ScreenDescriptor = { id: 1, frame: { x: 0, y: 0, width: 1800, height: 1169 }, menuBarHeight: 39, builtin: true, notch: { x: 790, width: 220, height: 38 } };
const external: ScreenDescriptor = { id: 2, frame: { x: 1800, y: -300, width: 2560, height: 1440 }, menuBarHeight: 25, builtin: false };

describe('notch geometry', () => {
  it('centres the window on the hardware notch at the top of the screen', () => {
    const g = computeNotchGeometry(mbp14);
    expect(g.window).toEqual({ x: 590, y: 0, width: NOTCH_WINDOW.width, height: NOTCH_WINDOW.height });
    expect(g.notch).toEqual({ x: 200, width: 220, height: 38 });
    expect(g.hasHardwareNotch).toBe(true);
  });
  it('uses a virtual notch under the menu bar on external displays', () => {
    const g = computeNotchGeometry(external);
    expect(g.hasHardwareNotch).toBe(false);
    expect(g.window.y).toBe(-300);
    expect(g.window.x + g.notch.x + g.notch.width / 2).toBe(1800 + 2560 / 2);
    expect(g.notch.height).toBe(25);
  });
  it('follows the screen of the active window (default), falling back to the pointer', () => {
    expect(pickScreen([external, mbp14], 'active', 1, 1, 2)?.id).toBe(2);     // working on the external display
    expect(pickScreen([external, mbp14], 'active', 1, 1, null)?.id).toBe(1);  // unknown → pointer's screen
    expect(pickScreen([external, mbp14], 'active', null, 1, 99)?.id).toBe(1); // stale id → primary
  });
  it('picks the notched display or the cursor display when asked', () => {
    expect(pickScreen([external, mbp14], 'notch', 2, 2)?.id).toBe(1);
    expect(pickScreen([external, mbp14], 'cursor', 2, 1)?.id).toBe(2);
    expect(pickScreen([external], 'notch', null, 2)?.id).toBe(2);
  });
  it('infers a notch from Electron data only for internal displays with a tall menu bar', () => {
    expect(inferNotch({ width: 1512, menuBarHeight: 38, internal: true })).toMatchObject({ width: 184 });
    expect(inferNotch({ width: 1440, menuBarHeight: 25, internal: true })).toBeUndefined();
    expect(inferNotch({ width: 2560, menuBarHeight: 38, internal: false })).toBeUndefined();
  });
});
