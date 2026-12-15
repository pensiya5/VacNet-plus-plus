import { expect, it } from 'vitest';
import { getReviewShortcut } from '../../../src/portal/shortcuts';

function press(key: string, target?: Element, extra: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, ...extra });
  if (target) Object.defineProperty(event, 'composedPath', { value: () => [target] });
  return getReviewShortcut(event);
}

it('recognizes preset keys and 4.7 playback/verdict shortcuts without repeating toggle actions', () => {
  expect(press('7')).toEqual({ slot: 7 });
  expect(press('Enter')).toBe('confirm');
  expect(press('k')).toBe('toggle-playback');
  expect(press('j')).toBe('seek-backward');
  expect(press('l')).toBe('seek-forward');
  expect(press('m')).toBe('toggle-mute');
  expect(press('Backspace')).toBe('select-unclear');
  expect(press('7', undefined, { repeat: true })).toBeNull();
  expect(press('Enter', undefined, { repeat: true })).toBeNull();
  expect(press('m', undefined, { repeat: true })).toBeNull();
  expect(press('Backspace', undefined, { repeat: true })).toBeNull();
});

it('leaves typing and native controls to the browser', () => {
  expect(press('ArrowLeft', document.createElement('input'))).toBeNull();
  expect(press(' ', document.createElement('button'))).toBeNull();
  expect(press('r', undefined, { metaKey: true })).toBeNull();
  expect(press('r', undefined, { isComposing: true })).toBeNull();
  expect(press('ArrowRight')).toBe('next-frame');
});

it('supports Digit/Numpad codes on non-US layouts and ignores custom ARIA widgets', () => {
  expect(press('&', undefined, { code: 'Digit1' })).toEqual({ slot: 1 });
  expect(press('2', undefined, { code: 'Numpad2' })).toEqual({ slot: 2 });
  const toggle = document.createElement('div');
  toggle.setAttribute('role', 'switch');
  expect(press(' ', toggle)).toBeNull();
});
