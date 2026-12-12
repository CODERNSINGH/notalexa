// Notch window placement. Pure so it can be tested against real MacBook geometries.

import { NotchGeometry } from './types';

export interface ScreenDescriptor {
  id: number;
  frame: { x: number; y: number; width: number; height: number };
  menuBarHeight: number;
  builtin: boolean;
  /** Present only when the display physically has a notch. */
  notch?: { x: number; width: number; height: number };
}

/** Size of the transparent window that hosts the expanding island. */
export const NOTCH_WINDOW = { width: 620, height: 340 };

export function computeNotchGeometry(screen: ScreenDescriptor): NotchGeometry {
  const { frame } = screen;
  let notch = screen.notch;
  const hasHardwareNotch = !!notch && notch.width > 0;
  if (!notch || notch.width <= 0) {
    // No hardware notch (external display or older MacBook): a virtual notch emerges from
    // the menu bar at the top centre of the screen.
    const height = Math.max(24, Math.min(40, screen.menuBarHeight || 24));
    const width = 200;
    notch = { x: (frame.width - width) / 2, width, height };
  }
  const width = Math.min(NOTCH_WINDOW.width, frame.width);
  const height = Math.min(NOTCH_WINDOW.height, frame.height);
  const notchCenter = frame.x + notch.x + notch.width / 2;
  let x = Math.round(notchCenter - width / 2);
  x = Math.max(frame.x, Math.min(frame.x + frame.width - width, x));
  return {
    window: { x, y: frame.y, width, height },
    notch: { x: Math.round(frame.x + notch.x - x), width: Math.round(notch.width), height: Math.round(notch.height) },
    hasHardwareNotch,
  };
}

/**
 * Fallback when the native helper is unavailable: infer a notch from Electron's display info.
 * Notched MacBooks have an internal display with a ~32–38pt menu bar; the notch is centred
 * and roughly 12% of the screen width in the default scaled resolution.
 */
export function inferNotch(screen: { width: number; menuBarHeight: number; internal: boolean }) {
  if (!screen.internal || screen.menuBarHeight < 32) return undefined;
  const width = Math.round(Math.min(240, Math.max(170, screen.width * 0.122)));
  return { x: (screen.width - width) / 2, width, height: screen.menuBarHeight - 1 };
}

/**
 * Chooses the display for the island.
 *  active  → the screen of the window the user is working in (falls back to the pointer's screen)
 *  cursor  → the screen with the mouse pointer
 *  notch   → the display with a hardware notch
 *  primary → the main display
 */
export function pickScreen(
  screens: ScreenDescriptor[],
  preference: 'active' | 'cursor' | 'notch' | 'primary',
  cursorScreenId: number | null,
  primaryId: number | null,
  activeScreenId: number | null = null,
): ScreenDescriptor | undefined {
  if (screens.length === 0) return undefined;
  const byId = (id: number | null) => screens.find((s) => s.id === id);
  if (preference === 'active') return byId(activeScreenId) ?? byId(cursorScreenId) ?? byId(primaryId) ?? screens[0];
  if (preference === 'cursor') return byId(cursorScreenId) ?? byId(primaryId) ?? screens[0];
  if (preference === 'primary') return byId(primaryId) ?? screens[0];
  return screens.find((s) => s.notch && s.notch.width > 0) ?? byId(primaryId) ?? screens[0];
}
