import { act, cleanup, fireEvent, render, within } from '@testing-library/preact';
import { afterEach, expect, it, vi } from 'vitest';
import { VideoPlayer } from '../../fixtures/VideoPlayer';

afterEach(cleanup);
afterEach(() => vi.restoreAllMocks());

it('initializes native volume at the displayed 50 percent', () => {
  const view = render(<VideoPlayer src="https://example.test/one.webm" />);
  const video = view.container.querySelector('video')!;
  const slider = view.getByRole('slider', { name: 'Volume' }) as HTMLInputElement;

  expect(slider.valueAsNumber).toBe(0.5);
  expect(video.volume).toBe(0.5);
});

it('stays paused when an untouched video becomes playable', () => {
  const view = render(<VideoPlayer src="https://example.test/one.webm" />);
  const video = view.container.querySelector('video')!;

  fireEvent.canPlay(video);

  expect(video.paused).toBe(true);
  const statuses = within(view.container as HTMLElement).getAllByRole('status').map((element) => element.textContent);
  expect(statuses).toContain('Paused');
  expect(statuses).not.toContain('Playing');
});

it('counts real elapsed time only while the clip is playing', () => {
  const track = vi.fn<(seconds: number) => void>();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1_000);
  const view = render(<VideoPlayer src="https://example.test/one.webm" onActiveTime={track} />);
  const video = view.container.querySelector('video')!;
  Object.defineProperty(video, 'paused', { configurable: true, value: false });
  fireEvent.playing(video);

  clock.mockReturnValue(1_300);
  fireEvent.stalled(video);
  clock.mockReturnValue(1_600);
  fireEvent.seeking(video);
  clock.mockReturnValue(8_000);
  fireEvent.playing(video);
  clock.mockReturnValue(8_900);
  fireEvent.waiting(video);
  clock.mockReturnValue(12_000);
  fireEvent.pause(video);

  expect(track.mock.calls).toEqual([[0.6], [0.9]]);
});

it('keeps the player controls when pausing an unresolved play request', async () => {
  const view = render(<VideoPlayer src="https://example.test/one.webm" />);
  const video = view.container.querySelector('video')!;
  let rejectPlay!: (error: DOMException) => void;
  vi.spyOn(video, 'play').mockImplementation(() => {
    Object.defineProperty(video, 'paused', { configurable: true, value: false });
    video.dispatchEvent(new Event('play'));
    return new Promise<void>((_resolve, reject) => { rejectPlay = reject; });
  });
  vi.spyOn(video, 'pause').mockImplementation(() => {
    Object.defineProperty(video, 'paused', { configurable: true, value: true });
    video.dispatchEvent(new Event('pause'));
    rejectPlay(new DOMException('Playback interrupted', 'AbortError'));
  });

  fireEvent.click(view.getByRole('button', { name: 'Play', exact: true }));
  await act(async () => { fireEvent.click(view.getByRole('button', { name: 'Pause', exact: true })); });

  expect(view.getByRole('button', { name: 'Play', exact: true })).toBeTruthy();
  expect(video.controls).toBe(false);
});

it('only shows playback fallback for a failed request on the current task', async () => {
  const src = 'https://example.test/one.webm';
  const view = render(<VideoPlayer src={src} mediaKey="one" />);
  const video = view.container.querySelector('video')!;
  let rejectPlay!: (error: DOMException) => void;
  vi.spyOn(video, 'play').mockImplementation(() => new Promise<void>((_resolve, reject) => { rejectPlay = reject; }));

  fireEvent.click(view.getByRole('button', { name: 'Play', exact: true }));
  view.rerender(<VideoPlayer src={src} mediaKey="two" />);
  await act(async () => { rejectPlay(new DOMException('Playback failed', 'NotSupportedError')); });
  expect(video.controls).toBe(false);

  fireEvent.click(view.getByRole('button', { name: 'Play', exact: true }));
  await act(async () => { rejectPlay(new DOMException('Playback failed', 'NotSupportedError')); });
  expect(video.controls).toBe(true);
  expect(view.getByRole('button', { name: 'Try again', exact: true })).toBeTruthy();
});

it('reuses one video element when the source changes', () => {
  const view = render(<VideoPlayer src="https://example.test/one.webm" />);
  const firstVideo = view.container.querySelector('video');
  expect(firstVideo).toBeTruthy();
  expect(within(view.container as HTMLElement).getAllByRole('button', { name: 'Play', exact: true })).toHaveLength(1);

  view.rerender(<VideoPlayer src="https://example.test/two.webm" />);
  expect(view.container.querySelectorAll('video')).toHaveLength(1);
  expect(view.container.querySelector('video')).toBe(firstVideo);
});

it('reports seek position synchronously while paused and ignores resumeAt updates after mount', () => {
  const onPositionChange = vi.fn<(seconds: number, force: boolean) => void>();
  const view = render(<VideoPlayer src="https://example.test/one.webm" mediaKey="t1" resumeAt={0} onPositionChange={onPositionChange} />);
  const video = view.container.querySelector('video')!;
  Object.defineProperty(video, 'duration', { configurable: true, value: 12 });
  fireEvent.loadedMetadata(video);

  const slider = view.getByRole('slider', { name: 'Seek' }) as HTMLInputElement;
  fireEvent.input(slider, { target: { value: '3.5' } });
  expect(onPositionChange).toHaveBeenCalledWith(3.5, true);

  // Updating resumeAt for the same mediaKey must not clear src or reload the video.
  const srcBefore = video.src;
  view.rerender(<VideoPlayer src="https://example.test/one.webm" mediaKey="t1" resumeAt={4} onPositionChange={onPositionChange} />);
  expect(video.src).toBe(srcBefore);

  // Non-finite seek input must be ignored cleanly, and zoom exposes aria-pressed.
  fireEvent.input(slider, { target: { value: '' } });
  expect(Number.isFinite(video.currentTime)).toBe(true);
  const zoom = view.getByRole('button', { name: /Zoom video/ });
  expect(zoom.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(zoom);
  expect(zoom.getAttribute('aria-pressed')).toBe('true');
});
