import { expect, it, vi } from 'vitest';
import {
  applyNativePreset, displayMediaUrl, findNativeReview, formatDecisionTime, isPlaybackLocked, keepNativeVerdictsUnlocked,
  keepNativeWatchedFull, localizeNativeReview, markerTime, mediaIdentity, nativeVerdictFields, observeWatchTime,
  readClipShareUrl, readPublishedDetails, readScriptClipRange, selectedNativeVerdict,
} from '../../../src/portal/nativeReview';
import { parseLiveRequest } from '../../../src/portal/reviewProtocol';
import { isLiveReviewUrl, isPortalPageUrl } from '../../../src/portal/liveScope';

it('applies a four-category preset through enabled native radios', () => {
  const parent = document.createElement('section');
  parent.innerHTML = ['aim_assist', 'wall_hack', 'auto_bhop', 'bot'].map((group) =>
    '<div class="verdictbuttons">' + ['positive', 'skip', 'negative'].map((value) =>
      `<input type="radio" name="${group}" value="${value}">`).join('') + '</div>').join('');
  document.body.append(parent);
  try {
    expect(nativeVerdictFields(parent)?.format).toBe('legacy');
    const choices = [
      { groupId: 'aim', verdictId: 'positive' }, { groupId: 'wall', verdictId: 'unclear' },
      { groupId: 'movement', verdictId: 'negative' }, { groupId: 'bot', verdictId: 'negative' },
    ] as const;
    const locked = parent.querySelector<HTMLInputElement>('[name=bot][value=negative]')!;
    locked.disabled = true;
    expect(applyNativePreset(parent, 'legacy', choices)).toBe(false);
    expect(parent.querySelector(':checked')).toBeNull();
    locked.disabled = false;
    expect(applyNativePreset(parent, 'legacy', choices)).toBe(true);
    expect(selectedNativeVerdict(parent)).toEqual({ format: 'legacy', answers: choices });
  } finally { parent.remove(); }
});

it('limits live storage messages to the exact review page and local operations', () => {
  expect(isLiveReviewUrl('https://www.counter-strike.net/vacnet/clips?access=example')).toBe(true);
  expect(isLiveReviewUrl('https://www.counter-strike.net/vacnet/clips-other')).toBe(false);
  expect(isLiveReviewUrl('https://counter-strike.net/vacnet/clips')).toBe(false);
  expect(isPortalPageUrl('https://www.counter-strike.net/vacnet')).toBe(true);
  expect(isPortalPageUrl('https://www.counter-strike.net/vacnet/')).toBe(true);
  expect(isPortalPageUrl('https://www.counter-strike.net/vacnet/createinvite')).toBe(true);
  expect(isPortalPageUrl('https://www.counter-strike.net/vacnet/createinvite?lang=russian')).toBe(true);
  expect(isPortalPageUrl('https://www.counter-strike.net/vacnet/clips')).toBe(false);
  expect(isPortalPageUrl('https://www.counter-strike.net/vacnet/other')).toBe(false);
  expect(isPortalPageUrl('https://user@www.counter-strike.net/vacnet')).toBe(false);
  expect(isPortalPageUrl('https://counter-strike.net/vacnet')).toBe(false);
  expect(parseLiveRequest({ channel: 'vacnet-live', type: 'submit-verdict' })).toBeNull();
  expect(parseLiveRequest({ channel: 'vacnet-live', type: 'record-observed', observation: {
    taskId: 'raw-task-value', format: 'modern', answers: [{ groupId: 'verdict', verdictId: 'positive' }],
    activeWatchSeconds: 0, taskSeconds: 1,
  } })).toBeNull();
});

it('allows only canonical shared views with a single 48-digit hex code', () => {
  const prefix = 'https://www.counter-strike.net/vacnet/view?s=';
  const code = 'aB09'.repeat(12);
  const href = prefix + code;
  expect(isLiveReviewUrl(href)).toBe(true);
  expect(isPortalPageUrl(href)).toBe(false);
  for (const invalid of [
    prefix, prefix.slice(0, -3), href.slice(0, -1), href + '0', prefix + 'g'.repeat(48),
    href.replace('https:', 'http:'), href.replace('www.', 'user@www.'), href.replace('www.', 'other.'),
    href.replace('view', 'viewer'), href + '&s=' + code, href + '&token=private', href + '#private',
  ]) expect(isLiveReviewUrl(invalid), invalid).toBe(false);
});

it('excludes pauses and loading from watch time and stops counting on cleanup', () => {
  const video = document.createElement('video');
  Object.defineProperty(video, 'paused', { value: false });
  const controller = new AbortController();
  let now = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  try {
    const watched = observeWatchTime(video, controller.signal);
    now = 40_000;
    video.dispatchEvent(new Event('playing'));
    now += 12_500;
    video.dispatchEvent(new Event('pause'));
    now += 9_000;
    expect(watched()).toBe(12.5);
    controller.abort();
    video.dispatchEvent(new Event('playing'));
    now += 1_000;
    expect(watched()).toBe(12.5);
  } finally {
    controller.abort();
    clock.mockRestore();
  }
});

it('counts buffered playback through a network stall and pauses watch time while waiting', () => {
  const video = document.createElement('video');
  let readiness: number = HTMLMediaElement.HAVE_ENOUGH_DATA;
  Object.defineProperties(video, { paused: { value: false }, readyState: { get: () => readiness } });
  const controller = new AbortController();
  let now = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  try {
    const watched = observeWatchTime(video, controller.signal);
    now = 1000;
    video.dispatchEvent(new Event('stalled'));
    now = 2000;
    expect(watched()).toBe(2);

    readiness = HTMLMediaElement.HAVE_CURRENT_DATA;
    video.dispatchEvent(new Event('waiting'));
    now = 3000;
    expect(watched()).toBe(2);

    readiness = HTMLMediaElement.HAVE_FUTURE_DATA;
    video.dispatchEvent(new Event('playing'));
    now = 4000;
    expect(watched()).toBe(3);
  } finally {
    controller.abort();
    clock.mockRestore();
  }
});

it('translates straight-apostrophe decisions and ignores hidden event markers', () => {
  const container = document.createElement('div');
  container.className = 'page-container';
  container.innerHTML = `<div class="review-layout">
    <div class="video-column"><div class="videocontainer"><video></video><span class="vjs-cheating-marker vjs-hidden" style="left: 50%"></span></div></div>
    <div class="verdict-column"><p id="submithint">I'm sure the subject is cheating at 12.30</p></div>
  </div>`;
  document.body.append(container);
  try {
    localizeNativeReview(document, 'ru');
    expect(container.querySelector('#submithint')?.textContent).toBe('Я уверен(а), что субъект использует читы на отметке 12.30');
    const review = findNativeReview(document)!;
    Object.defineProperty(review.video, 'duration', { value: 10 });
    expect(markerTime(review)).toBeUndefined();
    const marker = container.querySelector<HTMLElement>('.vjs-cheating-marker')!;
    marker.classList.remove('vjs-hidden');
    expect(markerTime(review)).toBe(5);
    marker.style.display = 'none';
    expect(markerTime(review)).toBeUndefined();
  } finally {
    container.remove();
  }
});

it('only shares the current task’s VACNet view link, keeping it out of published metadata', () => {
  const doc = document.implementation.createHTMLDocument();
  const code = 'a1'.repeat(24);
  const href = 'https://www.counter-strike.net/vacnet/view?s=' + code;
  doc.body.innerHTML = `<div id="detailsModalContent"><table class="detailstable">
    <tr><td>Match ID</td><td><a href="${href}">999</a></td></tr>
    <tr><td>ID задания:</td><td><a href="${href}">12345</a></td></tr>
    <tr><td>Viewing link</td><td>${href}</td></tr>
  </table></div>`;
  expect(readClipShareUrl(doc, '12345')).toBe(href);
  expect(readClipShareUrl(doc, '54321')).toBeUndefined();
  expect(JSON.stringify(readPublishedDetails(doc))).not.toContain(code);
  const link = doc.querySelectorAll('a')[1]!;
  for (const invalid of [
    href.replace('https:', 'http:'), href.replace('www.', 'other.'), href.replace('www.', 'user@www.'),
    href.replace('view', 'clips'), href.replace('view', 'test.webm'), href.slice(0, -1), href + 'z',
    href + '&token=private', href + '&s=' + code, href + '#private', 'javascript:void(0)',
  ]) {
    link.href = invalid;
    expect(readClipShareUrl(doc), invalid).toBeUndefined();
  }
  link.remove();
  expect(readClipShareUrl(doc)).toBeUndefined();
});

it('reads rich published clip details while filtering secret-like entries', () => {
  const details = document.createElement('div');
  details.id = 'detailsModalContent';
  details.innerHTML = `<table class="detailstable">
    <tr><td>Task ID:</td><td>2071339</td></tr>
    <tr><td>Application:</td><td>Counter-Strike 2</td></tr>
    <tr><td>Access Token:</td><td>secret-value</td></tr>
    <tr><td>Empty:</td><td>—</td></tr>
  </table>`;
  document.body.append(details);
  try {
    const parsed = readPublishedDetails(document);
    expect(parsed.map.get('task id')).toBe('2071339');
    expect(parsed.map.get('application')).toBe('Counter-Strike 2');
    expect(parsed.map.has('access token')).toBe(false);
    expect(parsed.map.has('empty')).toBe(false);
    expect(parsed.rows).toHaveLength(2);
  } finally {
    details.remove();
  }
});

it('preserves safe clip identity parameters while stripping secrets and formatting decision time', () => {
  const first = document.createElement('video');
  Object.defineProperty(first, 'currentSrc', {
    value: 'https://cdn.example.net/clips/clip.webm?v=1&token=secret-a&auth=xyz',
  });
  const second = document.createElement('video');
  Object.defineProperty(second, 'currentSrc', {
    value: 'https://cdn.example.net/clips/clip.webm?v=2&token=secret-b',
  });

  expect(displayMediaUrl(first)).toBe('https://cdn.example.net/clips/clip.webm');
  expect(mediaIdentity(first)).toBe('https://cdn.example.net/clips/clip.webm?v=1');
  expect(mediaIdentity(second)).toBe('https://cdn.example.net/clips/clip.webm?v=2');
  expect(mediaIdentity(first)).not.toBe(mediaIdentity(second));
  expect(formatDecisionTime(205.4)).toBe('3:25.40');
});

it('unlocks .vjs-play-locked once a verdict choice is selected', () => {
  const container = document.createElement('div');
  container.className = 'page-container';
  container.innerHTML = `<div class="review-layout">
    <div class="video-column"><div class="videocontainer"><video></video><div class="vjs-control-bar vjs-play-locked"></div></div></div>
    <div class="verdict-column"><div class="verdictbuttons">
      <input type="radio" name="cheating" value="positive">
      <input type="radio" name="cheating" value="skip">
      <input type="radio" name="cheating" value="negative">
    </div></div>
  </div>`;
  document.body.append(container);
  try {
    const review = findNativeReview(document)!;
    expect(isPlaybackLocked(review)).toBe(true);
    container.querySelector<HTMLInputElement>('input[name=cheating][value=negative]')!.checked = true;
    expect(isPlaybackLocked(review)).toBe(false);
    container.querySelector<HTMLInputElement>('input[name=cheating][value=negative]')!.checked = false;
    expect(isPlaybackLocked(review)).toBe(true);
  } finally {
    container.remove();
  }
});

it('compacts four-category legacy questions and multi-span labels and restores originals', () => {
  const container = document.createElement('div');
  container.className = 'review-layout';
  const legacyDefs = [
    ['aim', 'Использует ли субъект читы для аима?', 'Да, это <span class="highlight-text">помощь</span> в прицеливании', 'Неясно', 'Нет, это <span class="highlight-text-negative">не</span> помощь в прицеливании'],
    ['wall', 'Видит ли субъект сквозь стены?', 'Да, это <span class="highlight-text">ВХ</span>', 'Неясно', 'Нет, это <span class="highlight-text-negative">не</span> ВХ'],
    ['bhop', 'Использует ли автораспрыжку?', 'Да, это бхоп', 'Неясно', 'Нет, это не бхоп'],
    ['bot', 'Выглядит ли автоматизированным?', 'Да, это бот', 'Неясно', 'Нет, это не бот'],
  ] as const;
  container.innerHTML = `<div class="video-column"><video></video></div><div class="verdict-column"><div class="verdicts-container">${legacyDefs.map(([group, desc, pos, skip, neg]) => `
    <div class="verdict-block">
      <p class="verdict-desc">${desc}</p>
      <div class="verdictbuttons">
        <div class="verdictbutton positive"><input type="radio" id="${group}_p" name="${group}" value="positive"><label for="${group}_p">${pos}</label></div>
        <div class="verdictbutton skip"><input type="radio" id="${group}_s" name="${group}" value="skip"><label for="${group}_s">${skip}</label></div>
        <div class="verdictbutton negative"><input type="radio" id="${group}_n" name="${group}" value="negative"><label for="${group}_n">${neg}</label></div>
      </div>
    </div>`).join('')}</div></div>`;
  document.body.append(container);
  try {
    const restore = localizeNativeReview(document, 'ru');
    const descs = Array.from(container.querySelectorAll('.verdict-block > .verdict-desc')).map((el) => el.textContent?.trim());
    expect(descs).toEqual(['Помощь в прицеливании', 'Видит сквозь стены', 'Автопрыжок', 'Бот-игрок']);
    const firstLabels = Array.from(container.querySelectorAll('.verdict-block:first-child .verdictbutton label')).map((el) => el.textContent?.trim());
    expect(firstLabels).toEqual(['Да', 'Неясно', 'Нет']);

    restore();
    const restoredFirstDesc = container.querySelector('.verdict-block:first-child > .verdict-desc')?.textContent?.trim();
    const restoredNegLabel = container.querySelector('label[for="aim_n"]')?.textContent?.replace(/\s+/g, ' ').trim();
    expect(restoredFirstDesc).toBe('Использует ли субъект читы для аима?');
    expect(restoredNegLabel).toBe('Нет, это не помощь в прицеливании');

    const restoreOriginalTheme = localizeNativeReview(document, 'ru', new Map(), false);
    expect(container.querySelector('label[for="aim_p"]')?.textContent?.trim()).toBe('Помощь с прицелом');
    expect(container.querySelector('label[for="aim_n"]')?.textContent?.trim()).toBe('Без помощи с прицелом');
    expect(container.querySelector('label[for="wall_p"]')?.textContent?.trim()).toBe('Воллхак');
    expect(nativeVerdictFields(container.querySelector<HTMLElement>('.verdict-column')!)?.format).toBe('legacy');
    restoreOriginalTheme();
    expect(container.querySelector('label[for="aim_n"]')?.textContent?.trim()).toBe('Нет, это не помощь в прицеливании');
  } finally {
    container.remove();
  }
});

it('keeps the same clip identity across changes to signed query parameters', () => {
  const video = document.createElement('video');
  for (const key of ['s', 'access_token', 'AUTH_TOKEN', 'authToken', 'refresh_token', 'api_key',
    'session_id', 'X-Amz-Signature', 'X-Goog-Credential', 'jwt', 'authorization', 'hdnts']) {
    Object.defineProperty(video, 'currentSrc', {
      configurable: true, value: `https://cdn.example/clip.webm?segment=3&${key}=sample&v=2`,
    });
    expect(mediaIdentity(video), key).toBe('https://cdn.example/clip.webm?segment=3&v=2');
  }
});

const flushMutations = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

it('keeps native verdict radios available from load and re-enables portal locks', async () => {
  const column = document.createElement('div');
  column.className = 'verdict-column';
  column.innerHTML = '<div class="verdictbuttons">' + ['positive', 'skip', 'negative']
    .map((value) => `<input type="radio" name="cheating" value="${value}" disabled>`).join('') + '</div>';
  document.body.append(column);
  const controller = new AbortController();
  try {
    keepNativeVerdictsUnlocked({ verdictColumn: column }, controller.signal);
    const radios = Array.from(column.querySelectorAll<HTMLInputElement>('.verdictbuttons input'));
    expect(radios.map((radio) => radio.disabled)).toEqual([false, false, false]);

    // The site re-locks answers on playback and time updates; those locks are undone.
    for (const radio of radios) radio.disabled = true;
    await flushMutations();
    expect(radios.map((radio) => radio.disabled)).toEqual([false, false, false]);

    // Newly rendered answers (ShowLabelingButtons) are handled too.
    column.querySelector('.verdictbuttons')!.insertAdjacentHTML('beforeend',
      '<input type="radio" name="cheating" value="extra" disabled>');
    await flushMutations();
    expect(column.querySelector<HTMLInputElement>('[value=extra]')!.disabled).toBe(false);

    // The native confirmation step is preserved: answers stay locked while confirming.
    column.classList.add('confirming');
    for (const radio of radios) radio.disabled = true;
    await flushMutations();
    expect(radios.map((radio) => radio.disabled)).toEqual([true, true, true]);
    column.classList.remove('confirming');
    await flushMutations();
    expect(radios.map((radio) => radio.disabled)).toEqual([false, false, false]);

    controller.abort();
    radios[0]!.disabled = true;
    await flushMutations();
    expect(radios[0]!.disabled).toBe(true);
  } finally {
    controller.abort();
    column.remove();
  }
});

it('keeps the native watched bar full until the review is torn down', async () => {
  const frame = document.createElement('div');
  frame.className = 'videocontainer';
  const bar = document.createElement('span');
  bar.className = 'vjs-watched-progress';
  bar.style.width = '20%';
  frame.append(bar);
  document.body.append(frame);
  const controller = new AbortController();
  try {
    keepNativeWatchedFull({ frame }, controller.signal);
    expect(bar.style.width).toBe('100%');
    bar.style.width = '35%';
    await flushMutations();
    expect(bar.style.width).toBe('100%');

    controller.abort();
    bar.style.width = '35%';
    await flushMutations();
    expect(bar.style.width).toBe('35%');
  } finally {
    controller.abort();
    frame.remove();
  }
});

it('reads clip segment ranges from data attributes and Video.js inline scripts while ignoring non-videojs scripts', () => {
  const doc = document.implementation.createHTMLDocument();
  const script = doc.createElement('script');
  script.textContent = 'const startTime = 12.5; // clip start\nconst endTime = startTime + 15; /* duration */\nvideojs("video");';
  doc.body.append(script);
  expect(readScriptClipRange(doc)).toEqual({ start: 12.5, end: 27.5 });

  script.textContent = 'var startTime = 4, endTime = 19.25;\nvideojs(\'video\');';
  expect(readScriptClipRange(doc)).toEqual({ start: 4, end: 19.25 });

  script.textContent = 'let startTime = 3; let endTime = startTime + 2;';
  expect(readScriptClipRange(doc)).toBeUndefined();

  script.textContent = 'const startTime = 10; const endTime = 10; videojs("video");';
  expect(readScriptClipRange(doc)).toBeUndefined();

  script.textContent = 'const startTime = -2; const endTime = 8; videojs("video");';
  expect(readScriptClipRange(doc)).toBeUndefined();

  script.textContent = 'const startTime = 10; const endTime = startTime - 12; videojs("video");';
  expect(readScriptClipRange(doc)).toBeUndefined();

  script.textContent = 'const startTime = 5; const endTime = 20; videojs("video");';
  const el = doc.createElement('div');
  el.dataset.startTime = '2.5';
  el.dataset.endTime = '9';
  doc.body.append(el);
  expect(readScriptClipRange(doc)).toEqual({ start: 2.5, end: 9 });

  el.dataset.endTime = '';
  expect(readScriptClipRange(doc)).toEqual({ start: 5, end: 20 });

  el.dataset.startTime = '10';
  el.dataset.endTime = '4';
  expect(readScriptClipRange(doc)).toEqual({ start: 5, end: 20 });
});
