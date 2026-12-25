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

it('allows playback toggles on player sliders without taking over other inputs', () => {
  const range = document.createElement('input');
  range.type = 'range';
  expect(press(' ', range)).toBeNull();
  range.dataset.playerRange = '';
  expect(press(' ', range)).toBe('toggle-playback');
  expect(press('k', range)).toBe('toggle-playback');
  expect(press(' ', range, { repeat: true })).toBeNull();
  expect(press('Enter', range)).toBeNull();
  expect(press(' ', document.createElement('textarea'))).toBeNull();
});

it('routes Space after a click to playback while preserving input and dialog actions', () => {
  const space = (...path: Element[]) => {
    const event = new KeyboardEvent('keydown', { key: ' ', code: 'Space' });
    Object.defineProperty(event, 'composedPath', { value: () => path });
    return getReviewShortcut(event, undefined, { pointerFocus: true });
  };
  const button = document.createElement('button');
  expect(space(button)).toBe('toggle-playback');
  const group = document.createElement('div');
  group.className = 'verdictbuttons';
  const answer = document.createElement('input');
  answer.type = 'radio';
  group.append(answer);
  expect(space(answer, group)).toBeNull();
  answer.checked = true;
  expect(space(answer, group)).toBe('toggle-playback');
  const confirm = document.createElement('div');
  confirm.setAttribute('role', 'alertdialog');
  expect(space(button, confirm)).toBeNull();
  expect(space(document.createElement('input'))).toBeNull();
  expect(space(document.createElement('textarea'))).toBeNull();
  const select = document.createElement('select');
  expect(space(select)).toBe('toggle-playback');
  expect(press(' ', select)).toBeNull();
});

it('seeks after clicks without taking over editing, shortcuts with modifiers or verdict submission', () => {
  const button = document.createElement('button');
  expect(press('ArrowRight', button)).toBe('next-frame');
  expect(press('ArrowLeft', button, { repeat: true })).toBe('previous-frame');
  expect(press('ArrowLeft', button, { altKey: true })).toBeNull();
  expect(press('Enter', button)).toBeNull();
  expect(press('l', button)).toBe('seek-forward');
  expect(press('ArrowRight', document.createElement('select'))).toBeNull();
  const editor = document.createElement('div');
  editor.setAttribute('contenteditable', 'true');
  expect(press('ArrowLeft', editor)).toBeNull();
  const range = document.createElement('input');
  range.type = 'range';
  expect(press('ArrowRight', range)).toBeNull();
  range.dataset.playerRange = '';
  expect(press('ArrowRight', range)).toBe('next-frame');
});

it('keeps all player actions available on controls and out of text editors and hotkey capture', () => {
  const keys = {
    k: 'toggle-playback', j: 'seek-backward', l: 'seek-forward', '[': 'slower', ']': 'faster',
    r: 'restart', z: 'zoom', e: 'next-marker', m: 'toggle-mute', f: 'fullscreen',
    ArrowLeft: 'previous-frame', ArrowRight: 'next-frame',
  };
  const capture = document.createElement('button');
  capture.dataset.capturingHotkey = '';
  const editable = document.createElement('div');
  editable.setAttribute('contenteditable', 'true');
  const search = document.createElement('div');
  search.setAttribute('role', 'searchbox');
  const answer = document.createElement('input');
  answer.type = 'radio';
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.dataset.playerRange = '';
  for (const [key, action] of Object.entries(keys)) {
    for (const target of [answer, slider, document.createElement('button')]) {
      expect(press(key, target)).toBe(action);
    }
    for (const target of [capture, editable, search, document.createElement('textarea'), document.createElement('input')]) {
      expect(press(key, target)).toBeNull();
    }
  }
  expect(press('ь', answer, { code: 'KeyM' })).toBe('toggle-mute');
  for (const key of ['1', 'Enter', 'Backspace']) expect(press(key, answer)).toBeNull();
});

it('supports Digit/Numpad codes on non-US layouts and ignores custom ARIA widgets', () => {
  expect(press('&', undefined, { code: 'Digit1' })).toEqual({ slot: 1 });
  expect(press('2', undefined, { code: 'Numpad2' })).toEqual({ slot: 2 });
  const toggle = document.createElement('div');
  toggle.setAttribute('role', 'switch');
  expect(press(' ', toggle)).toBeNull();
});
