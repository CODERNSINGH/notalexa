import type { NativeHelper } from './nativeHelper';

export type HapticMoment = 'activate' | 'recorded' | 'responding';

/**
 * Native trackpad haptics via NSHapticFeedbackManager (through the helper).
 * macOS only delivers these on Force Touch trackpads while a finger rests on the trackpad;
 * there is no API to query support, so when the helper is missing this silently does nothing.
 * Never simulated with sound.
 */
export class HapticService {
  enabled = true;
  constructor(private helper: NativeHelper) {}

  get supported(): boolean {
    return this.helper.available;
  }

  perform(moment: HapticMoment) {
    if (!this.enabled || !this.helper.available) return;
    const pattern = moment === 'activate' ? 'levelChange' : moment === 'recorded' ? 'alignment' : 'generic';
    this.helper.send({ cmd: 'haptic', pattern });
  }
}
