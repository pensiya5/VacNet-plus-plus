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

const shortcuts: Partial<Record<string, ReviewShortcut>> = {
  ' ': 'toggle-playback',
  k: 'toggle-playback',
  KeyK: 'toggle-playback',
  ArrowLeft: 'previous-frame',
  ArrowRight: 'next-frame',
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

export function getReviewShortcut(event: KeyboardEvent, mappings?: Readonly<Record<string, LiveMediaAction>>): ReviewShortcut | null {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) {
    return null;
  }
  if (!shortcutTarget(event)) return null;
  if (/^[1-9]$/.test(event.key)) return event.repeat ? null : { slot: Number(event.key) };
  const digitCode = /^(?:Digit|Numpad)([1-9])$/.exec(event.code);
  if (digitCode) return event.repeat ? null : { slot: Number(digitCode[1]) };
  const shortcut = mappings?.[event.code] ?? shortcuts[event.code] ?? shortcuts[event.key] ?? shortcuts[event.key.toLowerCase()];
  return shortcut && NON_REPEATING.has(shortcut) && event.repeat ? null : shortcut ?? null;
}
