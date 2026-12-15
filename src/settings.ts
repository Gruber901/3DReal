export interface Settings {
  /** Which of the user's hands performs actions; the other one picks modes. */
  dominant: 'Right' | 'Left';
  /** Flip MediaPipe's left/right labels (only used when a single hand is visible). */
  swapHandedness: boolean;
  /** Exponent on the palm-size depth ratio: higher = more depth per hand movement. */
  depthGain: number;
  /** Palm size (fraction of frame height) that maps to "neutral" depth. Set by calibration. */
  palmRef: number;
  /** How much of the webcam frame maps to the full screen (>1 = less arm movement). */
  reach: number;
  color: string;
  showSkeleton: boolean;
  /** Show the current tool's gesture description under its name (top left). */
  showHint: boolean;
  /** Left drawer (Undo/Redo/Calibrate/Reset to Default) open. */
  leftDrawerOpen: boolean;
  /** Right drawer (file actions + settings) open. */
  rightDrawerOpen: boolean;
  /** Webcam deviceId; empty = browser default. */
  cameraId: string;
}

const KEY = 'gesture-sandbox/settings/v1';

export const DEFAULT_SETTINGS: Settings = {
  dominant: 'Right',
  swapHandedness: false,
  depthGain: 1.6,
  palmRef: 0.22,
  reach: 1.35,
  color: '#4f9dff',
  showSkeleton: true,
  showHint: true,
  leftDrawerOpen: true,
  rightDrawerOpen: false,
  cameraId: '',
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    /* ignore corrupt settings */
  }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(s: Settings): void {
  localStorage.setItem(KEY, JSON.stringify(s));
}
