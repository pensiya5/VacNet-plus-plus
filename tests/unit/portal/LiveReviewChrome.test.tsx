import { cleanup, render } from '@testing-library/preact';
import { afterEach, expect, it } from 'vitest';
import { LiveReviewChrome, readHistoryMetadata } from '../../../src/portal/LiveReviewChrome';
import { findNativeReview } from '../../../src/portal/nativeReview';

afterEach(cleanup);

function createReviewDom(withPublishedStatus = false) {
  const container = document.createElement('div');
  container.className = 'page-container';
  container.innerHTML = `<div class="review-layout">
    <div class="video-column"><div class="videocontainer"><video></video></div></div>
    <div class="verdict-column">
      <div class="panel-header"></div>
      <div class="submitbuttons"></div>
    </div>
  </div>
  <div id="detailsModalContent" hidden><table class="detailstable">
    ${withPublishedStatus ? '<tr><td>Video</td><td>New</td></tr><tr><td>Clip</td><td>New</td></tr>' : ''}
    <tr><td>Task ID</td><td>task-101</td></tr>
    <tr><td>Segment</td><td>1.500 - 9.500</td></tr>
    <tr><td>Event time</td><td>4.25</td></tr>
  </table></div>`;
  document.body.append(container);
  return { container, review: findNativeReview(document)! };
}

it('renders video and clip novelty statuses independently and labels Clip ID', () => {
  const { container, review } = createReviewDom();
  try {
    expect(readHistoryMetadata(document)).toMatchObject({
      publishedTaskId: 'task-101',
      range: { start: 1.5, end: 9.5 },
      eventTime: 4.25,
    });

    const view = render(<LiveReviewChrome review={review} locale="ru" format="modern" />);
    const details = container.querySelector('.vacnet-clip-details')!;
    const videoCell = details.querySelector<HTMLElement>('[data-field="videoStatus"]')!;
    const clipCell = details.querySelector<HTMLElement>('[data-field="clipStatus"]')!;
    const taskCell = details.querySelector<HTMLElement>('[data-field="taskId"]')!;
    const videoLabel = videoCell.previousElementSibling as HTMLElement;
    const clipLabel = clipCell.previousElementSibling as HTMLElement;
    const taskLabel = taskCell.previousElementSibling as HTMLElement;

    expect(videoLabel.textContent).toBe('Видео');
    expect(clipLabel.textContent).toBe('Клип');
    expect(taskLabel.textContent).toBe('ID клипа');
    expect(videoCell.hidden).toBe(true);
    expect(clipCell.hidden).toBe(true);

    view.rerender(<LiveReviewChrome review={review} locale="ru" format="modern" novelty={{ video: 'new', clip: 'new' }} />);
    expect(videoCell.hidden).toBe(false);
    expect(clipCell.hidden).toBe(false);
    expect(videoCell.textContent).toBe('Новый');
    expect(clipCell.textContent).toBe('Новый');
    expect(videoCell.hasAttribute('data-fresh')).toBe(true);
    expect(clipCell.hasAttribute('data-fresh')).toBe(true);

    view.rerender(<LiveReviewChrome review={review} locale="ru" format="modern" novelty={{ video: 'repeat', clip: 'new' }} />);
    expect(videoCell.textContent).toBe('Повтор');
    expect(clipCell.textContent).toBe('Новый');
    expect(videoCell.hasAttribute('data-repeat')).toBe(true);
    expect(videoCell.hasAttribute('data-fresh')).toBe(false);
    expect(clipCell.hasAttribute('data-fresh')).toBe(true);

    view.rerender(<LiveReviewChrome review={review} locale="ru" format="modern" novelty={{ video: 'new', clip: 'repeat' }} />);
    expect(videoCell.textContent).toBe('Новый');
    expect(clipCell.textContent).toBe('Повтор');
    expect(videoCell.hasAttribute('data-fresh')).toBe(true);
    expect(clipCell.hasAttribute('data-repeat')).toBe(true);

    view.rerender(<LiveReviewChrome review={review} locale="ru" format="modern" novelty={{ video: 'repeat', clip: 'repeat' }} />);
    expect(videoCell.textContent).toBe('Повтор');
    expect(clipCell.textContent).toBe('Повтор');
    expect(videoCell.hasAttribute('data-repeat')).toBe(true);
    expect(clipCell.hasAttribute('data-repeat')).toBe(true);
  } finally {
    container.remove();
  }
});

it('prefers local ID-based novelty over static website Video/Clip status rows once resolved', () => {
  const { container, review } = createReviewDom(true);
  try {
    const view = render(<LiveReviewChrome review={review} locale="ru" format="modern" />);
    const details = container.querySelector('.vacnet-clip-details')!;
    const videoCell = details.querySelector<HTMLElement>('[data-field="videoStatus"]')!;
    const clipCell = details.querySelector<HTMLElement>('[data-field="clipStatus"]')!;
    expect(videoCell.textContent).toBe('Новый');
    expect(clipCell.textContent).toBe('Новый');

    view.rerender(<LiveReviewChrome review={review} locale="ru" format="modern" novelty={{ video: 'repeat', clip: 'new' }} />);
    expect(videoCell.textContent).toBe('Повтор');
    expect(clipCell.textContent).toBe('Новый');

    const dateCell = details.querySelector<HTMLElement>('[data-field="clipDate"]')!;
    expect(dateCell.hidden).toBe(true);
    view.rerender(
      <LiveReviewChrome review={review} locale="ru" format="modern" novelty={{ video: 'repeat', clip: 'new' }} clipDate="30.11.26 | 09:05:02" />,
    );
    expect(dateCell.hidden).toBe(false);
    expect(dateCell.textContent).toBe('30.11.26 | 09:05:02');
  } finally {
    container.remove();
  }
});

it('omits Match ID (including "none") from Clip details while parsing real Match IDs for history', () => {
  const { container, review } = createReviewDom(true);
  try {
    const table = container.querySelector('#detailsModalContent .detailstable')!;
    const matchRow = document.createElement('tr');
    matchRow.innerHTML = '<td>Match ID</td><td>none</td>';
    table.append(matchRow);

    render(<LiveReviewChrome review={review} locale="ru" format="modern" />);
    const details = container.querySelector('.vacnet-clip-details')!;
    expect(details.textContent).not.toContain('Match ID');
    expect(details.textContent).not.toContain('ID матча');
    expect(details.textContent).not.toContain('none');
    expect(readHistoryMetadata(document).matchId).toBeUndefined();

    matchRow.cells[1]!.textContent = 'MATCH-42';
    expect(details.textContent).not.toContain('Match ID');
    expect(details.textContent).not.toContain('ID матча');
    expect(details.textContent).not.toContain('MATCH-42');
    expect(readHistoryMetadata(document).matchId).toBe('MATCH-42');
  } finally {
    container.remove();
  }
});

it('reactively displays eventTime from 4-choice trigger markers and WebM metadata without confusing modern positive ticks', async () => {
  const { container, review } = createReviewDom(true);
  try {
    // Remove published Event time so derived sources are exercised.
    for (const row of Array.from(container.querySelectorAll<HTMLTableRowElement>('#detailsModalContent tr'))) {
      if (row.cells[0]?.textContent?.trim().toLowerCase() === 'event time') row.remove();
    }
    const video = review.video;
    Object.defineProperty(video, 'duration', { value: 8, configurable: true });
    const marker = document.createElement('span');
    marker.className = 'vjs-cheating-marker vjs-hidden';
    review.videoColumn.querySelector('.videocontainer')!.append(marker);

    // 4-choice (legacy) trigger marker updated dynamically after render.
    const view = render(<LiveReviewChrome review={review} locale="ru" format="legacy" />);
    const details = container.querySelector('.vacnet-clip-details')!;
    const eventCell = details.querySelector<HTMLElement>('[data-field="eventTime"]')!;
    expect(eventCell.hidden).toBe(true);

    marker.classList.remove('vjs-hidden');
    marker.style.left = '50%';
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(eventCell.hidden).toBe(false);
    expect(eventCell.textContent).toBe('4.000 с');

    // WebM eventTime takes effect when no DOM trigger marker is visible.
    marker.classList.add('vjs-hidden');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(eventCell.hidden).toBe(true);

    view.rerender(<LiveReviewChrome review={review} locale="ru" format="legacy" eventTime={4.32} />);
    expect(eventCell.hidden).toBe(false);
    expect(eventCell.textContent).toBe('4.320 с');

    // On 1-choice (modern) reviews, selecting positive ("Читер") hides the reviewer's verdict tick from Clip details.
    review.verdictColumn.innerHTML = `<div class="verdictbuttons">
      <input type="radio" name="cheating" value="positive" checked>
      <input type="radio" name="cheating" value="skip">
      <input type="radio" name="cheating" value="negative">
    </div><div class="submitbuttons"></div>`;
    marker.classList.remove('vjs-hidden');
    marker.style.left = '25%';
    view.rerender(<LiveReviewChrome review={review} locale="ru" format="modern" />);
    expect(container.querySelector<HTMLElement>('.vacnet-clip-details [data-field="eventTime"]')!.hidden).toBe(true);

    view.rerender(<LiveReviewChrome review={review} locale="ru" format="modern" eventTime={4.32} />);
    expect(container.querySelector<HTMLElement>('.vacnet-clip-details [data-field="eventTime"]')!.textContent).toBe('4.320 с');
  } finally {
    container.remove();
  }
});

it('falls back to Video.js script startTime/endTime for clip range when Segment is absent, keeping published Segment primary', async () => {
  const { container, review } = createReviewDom(true);
  const script = document.createElement('script');
  script.textContent = 'const startTime = 14.5; const endTime = startTime + 12; if (typeof videojs === "function") videojs("video");';
  document.body.append(script);
  try {
    // Published Segment remains primary when present.
    expect(readHistoryMetadata(document).range).toEqual({ start: 1.5, end: 9.5 });
    render(<LiveReviewChrome review={review} locale="ru" format="modern" />);
    const rangeCell = container.querySelector<HTMLElement>('.vacnet-clip-details [data-field="clipRange"]')!;
    expect(rangeCell.textContent).toBe('1.500 → 9.500');

    for (const row of Array.from(container.querySelectorAll<HTMLTableRowElement>('#detailsModalContent tr'))) {
      if (row.cells[0]?.textContent?.trim().toLowerCase() === 'segment') row.remove();
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(readHistoryMetadata(document).range).toEqual({ start: 14.5, end: 26.5 });
    expect(rangeCell.textContent).toBe('14.500 → 26.500');
  } finally {
    script.remove();
    container.remove();
  }
});
