import type { LiveMediaAction } from '../player/playerState';

type ReviewShortcut = LiveMediaAction | 'select-unclear' | 'confirm' | { slot: number };

const INTERACTIVE = [
  'input', 'textarea', 'select', 'button', 'summary', 'a[href]',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="button"]', '[role="textbox"]', '[role="radio"]', '[role="slider"]',
  '[role="checkbox"]', '[role="switch"]', '[role="combobox"]', '[role="listbox"]',
  '[role="option"]', '[role="menuitem"]', '[role="tab"]', '[role="spinbutton"]',
  'audio[controls]', 'video[controls]',
].join(',');

// Player keys can cross a shadow boundary while a clicked control still has focus.
const PLAYER_SHORTCUT_BLOCKERS = [
  'textarea', 'input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="reset"], [type="range"], [type="file"], [type="color"])',
  '[contenteditable]:not([contenteditable="false"])', '[role="textbox"]', '[role="searchbox"]',
  '[role="combobox"]', '[role="spinbutton"]', '[data-capturing-hotkey]',
  '[role="alertdialog"]', '[aria-modal="true"]',
].join(',');

const shortcuts: Partial<Record<string, ReviewShortcut>> = {
  ' ': 'toggle-playback',
  k: 'toggle-playback',
  KeyK: 'toggle-playback',
  j: 'seek-backward',
  KeyJ: 'seek-backward',
  l: 'seek-forward',
  KeyL: 'seek-forward',
  '[': 'slower',
  ']': 'faster',
  BracketLeft: 'slower',
  BracketRight: 'faster',
  r: 'restart',
  KeyR: 'restart',
  z: 'zoom',
  KeyZ: 'zoom',
  e: 'next-marker',
  KeyE: 'next-marker',
  m: 'toggle-mute',
  KeyM: 'toggle-mute',
  f: 'fullscreen',
  KeyF: 'fullscreen',
  Backspace: 'select-unclear',
  Enter: 'confirm',
};

const NON_REPEATING = new Set<ReviewShortcut>(['confirm', 'toggle-playback', 'fullscreen', 'toggle-mute', 'select-unclear']);

export function shortcutTarget(event: Event) {
  return !event.composedPath().some(target => target instanceof Element && target.matches(INTERACTIVE));
}

export function playerShortcutTarget(event: KeyboardEvent, pointerFocus = false) {
  const space = event.key === ' ';
  const arrow = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
  return !event.composedPath().some(target => {
    if (!(target instanceof Element)) return false;
    if (target.matches(PLAYER_SHORTCUT_BLOCKERS)) return true;
    if (space && target.matches('input[type="radio"]:not(:checked)')) return true;
    // After Tab, keep Space and arrows available for keyboard navigation.
    if (pointerFocus || target.matches('input[data-player-range], video[controls]')) return false;
    if (space) return target.matches(INTERACTIVE);
    return arrow && target.matches('select, input[type="range"], [role="listbox"], [role="option"], [role="slider"], [role="tab"]');
  });
}

export function getReviewShortcut(
  event: KeyboardEvent, mappings?: Readonly<Record<string, LiveMediaAction>>,
  { playing = false, pointerFocus = false } = {},
): ReviewShortcut | null {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) {
    return null;
  }
  const shortcut = mappings?.[event.code] ?? shortcuts[event.code] ?? shortcuts[event.key] ?? shortcuts[event.key.toLowerCase()];
  const playerAction = shortcut && shortcut !== 'confirm' && shortcut !== 'select-unclear';
  if (playerAction || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    if (!playerShortcutTarget(event, pointerFocus)) return null;
    if (event.key === 'ArrowLeft') return playing ? 'seek-backward' : 'previous-frame';
    if (event.key === 'ArrowRight') return playing ? 'seek-forward' : 'next-frame';
  } else {
    if (!shortcutTarget(event)) return null;
    if (/^[1-9]$/.test(event.key)) return event.repeat ? null : { slot: Number(event.key) };
    const digitCode = /^(?:Digit|Numpad)([1-9])$/.exec(event.code);
    if (digitCode) return event.repeat ? null : { slot: Number(digitCode[1]) };
  }
  return shortcut && NON_REPEATING.has(shortcut) && event.repeat ? null : shortcut ?? null;
}
