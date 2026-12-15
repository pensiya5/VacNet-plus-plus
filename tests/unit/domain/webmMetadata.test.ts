// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import {
  EBML_EPOCH_UNIX_MS,
  fetchWebmTimestamp,
  formatClipTimestamp,
  inspectWebmHeader,
  isValidClipEventTime,
  parseEventTimeString,
  WEBM_HEADER_PROBE_BYTES,
} from '../../../src/domain/webmMetadata';
import { createBackgroundRouter } from '../../../src/portal/backgroundRouter';
import { createReviewService } from '../../../src/portal/reviewService';
import {
  createWebmMetadataHandler,
  WEBM_METADATA_CHANNEL,
} from '../../../src/portal/webmMetadataProtocol';
import { defaultStorageState } from '../../../src/storage/schema';
import { createMemoryStorage } from '../storage/memoryStorage';

function vintSize(length: number): Uint8Array {
  if (length < 127) return Uint8Array.from([0x80 | length]);
  if (length < 16383) return Uint8Array.from([0x40 | (length >> 8), length & 0xff]);
  throw new Error('Unsupported test VINT size');
}

function ebmlElement(idBytes: number[], payload: Uint8Array): Uint8Array {
  const size = vintSize(payload.length);
  const out = new Uint8Array(idBytes.length + size.length + payload.length);
  out.set(idBytes, 0);
  out.set(size, idBytes.length);
  out.set(payload, idBytes.length + size.length);
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function rawDateUtcElement(rawInt64: bigint): Uint8Array {
  const payload = new Uint8Array(8);
  new DataView(payload.buffer).setBigInt64(0, rawInt64, false);
  return ebmlElement([0x44, 0x61], payload);
}

function dateUtcElement(unixSeconds: number): Uint8Array {
  const nanos = (BigInt(unixSeconds) * 1000n - BigInt(EBML_EPOCH_UNIX_MS)) * 1_000_000n;
  return rawDateUtcElement(nanos);
}

function patchDemoWebmWithRawDateUtc(rawInt64: bigint): Uint8Array {
  const fixture = new Uint8Array(readFileSync(resolve('tests/fixtures/demo-review.webm')));
  // SeekHead Info offset at 66 (0xa1 -> 0x96), Void size at 119 (0x59 -> 0x4e), Info block 209..264 -> 198..253.
  fixture[66] = 0x96;
  fixture[119] = 0x4e;
  const info = fixture.slice(209, 264);
  fixture.set(info, 198);
  fixture[202] = 0x80 | (50 + 11);
  fixture.set(rawDateUtcElement(rawInt64), 253);
  return fixture;
}

function patchDemoWebmWithDateUtc(unixSeconds: number): Uint8Array {
  const nanos = (BigInt(unixSeconds) * 1000n - BigInt(EBML_EPOCH_UNIX_MS)) * 1_000_000n;
  return patchDemoWebmWithRawDateUtc(nanos);
}

function simpleTagElement(name: string, value: string): Uint8Array {
  const enc = new TextEncoder();
  return ebmlElement(
    [0x67, 0xc8],
    concatBytes(
      ebmlElement([0x45, 0xa3], enc.encode(name)),
      ebmlElement([0x44, 0x87], enc.encode(value)),
    ),
  );
}

function buildEbmlDocTypeHeader(docType = 'webm'): Uint8Array {
  return ebmlElement([0x1a, 0x45, 0xdf, 0xa3], ebmlElement([0x42, 0x82], new TextEncoder().encode(docType)));
}

function serveRangeResponse(bytes: Uint8Array, requestInit?: RequestInit, force200 = false): Response {
  const headers = new Headers(requestInit?.headers);
  const range = headers.get('Range');
  const match = /^bytes=(\d+)-(\d*)$/.exec(range ?? '');
  if (!force200 && match) {
    const start = Number(match[1]);
    const end = match[2] ? Math.min(Number(match[2]), bytes.length - 1) : bytes.length - 1;
    const slice = bytes.subarray(start, end + 1);
    return new Response(Buffer.from(slice), {
      status: 206,
      headers: {
        'Content-Range': `bytes ${start}-${end}/${bytes.length}`,
        'Content-Length': String(slice.length),
      },
    });
  }
  return new Response(Buffer.from(bytes), { status: 200, headers: { 'Content-Length': String(bytes.length) } });
}

it('formats local timestamps as DD.MM.YY | HH:mm:ss and rejects invalid values', () => {
  const localTs = Math.floor(new Date(2026, 10, 30, 9, 5, 2).getTime() / 1000);
  expect(formatClipTimestamp(localTs)).toBe('30.11.26 | 09:05:02');
  expect(formatClipTimestamp(0)).toBeUndefined();
  expect(formatClipTimestamp(978307200)).toBeUndefined();
  expect(formatClipTimestamp(978307201)).toBeUndefined();
  expect(formatClipTimestamp(-100)).toBeUndefined();
  expect(formatClipTimestamp(Number.NaN)).toBeUndefined();
  expect(formatClipTimestamp(undefined)).toBeUndefined();
});

it('decodes Valve raw Unix seconds/ms/us DateUTC values and falls back on dummy values', async () => {
  const expectedTs = 1796018702;
  expect(inspectWebmHeader(patchDemoWebmWithRawDateUtc(BigInt(expectedTs)))).toEqual({ ok: true, timestamp: expectedTs });
  expect(inspectWebmHeader(patchDemoWebmWithRawDateUtc(BigInt(expectedTs) * 1_000n))).toEqual({ ok: true, timestamp: expectedTs });
  expect(inspectWebmHeader(patchDemoWebmWithRawDateUtc(BigInt(expectedTs) * 1_000_000n))).toEqual({ ok: true, timestamp: expectedTs });

  // Dummy DateUTC (e.g. 1_000_000_000n) must NOT produce 2001-01-01; fall through to SimpleTag or Last-Modified.
  const withTagsFallback = concatBytes(
    buildEbmlDocTypeHeader('webm'),
    ebmlElement(
      [0x18, 0x53, 0x80, 0x67],
      concatBytes(
        ebmlElement([0x15, 0x49, 0xa9, 0x66], rawDateUtcElement(1_000_000_000n)),
        ebmlElement(
          [0x12, 0x54, 0xc3, 0x67],
          ebmlElement([0x73, 0x73], simpleTagElement('CREATION_TIME', '2026-11-30T06:05:02Z')),
        ),
      ),
    ),
  );
  expect(inspectWebmHeader(withTagsFallback)).toEqual({ ok: true, timestamp: expectedTs });

  const dummyOnly = patchDemoWebmWithRawDateUtc(1_000_000_000n);
  const lastModifiedStr = new Date(expectedTs * 1000).toUTCString();
  const fromLastModified = await fetchWebmTimestamp('https://replay-video.valve.net/cs_overwatch/cl_lm.webm', async () =>
    new Response(Buffer.from(dummyOnly), {
      status: 200,
      headers: { 'Last-Modified': lastModifiedStr },
    }));
  expect(fromLastModified).toEqual({ ok: true, timestamp: expectedTs });

  const noLastModified = await fetchWebmTimestamp('https://replay-video.valve.net/cs_overwatch/cl_none.webm', async () =>
    new Response(Buffer.from(dummyOnly), { status: 200 }));
  expect(noLastModified).toEqual({ ok: true, timestamp: null });
});

it('extracts DateUTC from patched demo-review.webm, unknown-size segments, and handles untouched fixture', async () => {
  const untouched = new Uint8Array(readFileSync(resolve('tests/fixtures/demo-review.webm')));
  expect(inspectWebmHeader(untouched)).toMatchObject({ ok: true, timestamp: null });

  const ts = Math.floor(Date.UTC(2026, 10, 30, 6, 5, 2) / 1000);
  const patched = patchDemoWebmWithDateUtc(ts);
  expect(inspectWebmHeader(patched)).toEqual({ ok: true, timestamp: ts });

  const unknownSeg = concatBytes(
    buildEbmlDocTypeHeader('webm'),
    Uint8Array.from([0x18, 0x53, 0x80, 0x67, 0xff]), // Segment unknown size
    ebmlElement([0x15, 0x49, 0xa9, 0x66], dateUtcElement(ts)),
  );
  expect(inspectWebmHeader(unknownSeg)).toEqual({ ok: true, timestamp: ts });

  const probed = await fetchWebmTimestamp('https://replay-video.valve.net/cs_overwatch/cl_a.webm', async (_url, init) =>
    serveRangeResponse(patched, init));
  expect(probed).toEqual({ ok: true, timestamp: ts });
});

it('extracts SimpleTag dates inline and via SeekHead second range request, and rejects 200 on offset probes', async () => {
  const recordedTs = Math.floor(Date.UTC(2026, 10, 29, 14, 15, 16) / 1000);
  const creationTs = Math.floor(Date.UTC(2026, 10, 30, 10, 0, 0) / 1000);
  const inlineTags = concatBytes(
    buildEbmlDocTypeHeader('webm'),
    ebmlElement(
      [0x18, 0x53, 0x80, 0x67],
      ebmlElement(
        [0x12, 0x54, 0xc3, 0x67],
        ebmlElement(
          [0x73, 0x73],
          concatBytes(
            simpleTagElement('CREATION_TIME', '2026-11-30 10:00:00\0\0'),
            simpleTagElement('DATE_RECORDED', '2026-11-29T14:15:16Z\0'),
          ),
        ),
      ),
    ),
  );
  expect(inspectWebmHeader(inlineTags)).toEqual({ ok: true, timestamp: recordedTs });

  // Build a file whose Tags section sits past 64 KiB and is referenced by SeekHead.
  const tagsSection = ebmlElement(
    [0x12, 0x54, 0xc3, 0x67],
    ebmlElement([0x73, 0x73], simpleTagElement('CREATION_TIME', '2026-11-30 10:00:00\0')),
  );
  const seekPosOffset = 70_000;
  const seekPosBytes = Uint8Array.from([
    (seekPosOffset >> 16) & 0xff,
    (seekPosOffset >> 8) & 0xff,
    seekPosOffset & 0xff,
  ]);
  const seekHead = ebmlElement(
    [0x11, 0x4d, 0x9b, 0x74],
    ebmlElement(
      [0x4d, 0xbb],
      concatBytes(
        ebmlElement([0x53, 0xab], Uint8Array.from([0x12, 0x54, 0xc3, 0x67])),
        ebmlElement([0x53, 0xac], seekPosBytes),
      ),
    ),
  );
  const clusterPad = new Uint8Array(seekPosOffset - seekHead.length);
  clusterPad[0] = 0x1f;
  clusterPad[1] = 0x43;
  clusterPad[2] = 0xb6;
  clusterPad[3] = 0x75;
  clusterPad[4] = 0x01; // 8-byte size
  const bigSize = BigInt(clusterPad.length - 12);
  new DataView(clusterPad.buffer).setBigUint64(4, (0x01n << 56n) | bigSize, false);
  const fullSegmentPayload = concatBytes(seekHead, clusterPad, tagsSection);
  const segmentHeader = Uint8Array.from([0x18, 0x53, 0x80, 0x67, 0xff]);
  const deferredFile = concatBytes(buildEbmlDocTypeHeader('webm'), segmentHeader, fullSegmentPayload);

  const fetchMock = vi.fn<typeof fetch>(async (_url, init) => serveRangeResponse(deferredFile, init));
  const result = await fetchWebmTimestamp('https://replay-video.valve.net/cs_overwatch/cl_deferred.webm', fetchMock);
  expect(result).toEqual({ ok: true, timestamp: creationTs });
  expect(fetchMock).toHaveBeenCalledTimes(2);

  // If the server ignores Range (returns 200) on the second offset request, reject it rather than misparsing byte 0.
  const ignoreRangeFetch = vi.fn<typeof fetch>(async (_url, init) => {
    const range = new Headers(init?.headers).get('Range');
    const isInitial = range === `bytes=0-${WEBM_HEADER_PROBE_BYTES - 1}`;
    return serveRangeResponse(deferredFile, init, !isInitial);
  });
  expect(await fetchWebmTimestamp('https://replay-video.valve.net/cs_overwatch/cl_deferred.webm', ignoreRangeFetch))
    .toEqual({ ok: true, timestamp: null });
});

it('cancels full-file 200 OK streams after reading 65536 bytes', async () => {
  const ts = Math.floor(Date.UTC(2026, 10, 30, 8, 0, 0) / 1000);
  const webmHead = patchDemoWebmWithDateUtc(ts);
  let pulledChunks = 0;
  let cancelled = false;
  const chunkSize = 16_384;
  const totalChunks = 16; // 256 KiB total if uncancelled

  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulledChunks >= totalChunks) {
        controller.close();
        return;
      }
      const chunk = new Uint8Array(chunkSize);
      if (pulledChunks === 0) chunk.set(webmHead.subarray(0, Math.min(chunkSize, webmHead.length)), 0);
      pulledChunks++;
      controller.enqueue(chunk);
    },
    cancel() {
      cancelled = true;
    },
  });

  const result = await fetchWebmTimestamp('https://replay-video.valve.net/cs_overwatch/cl_stream.webm', async () =>
    new Response(stream, { status: 200 }));
  expect(result).toEqual({ ok: true, timestamp: ts });
  expect(cancelled).toBe(true);
  expect(pulledChunks).toBeLessThanOrEqual(5);
  expect(pulledChunks).toBeLessThan(totalChunks);
});

it('routes WebM probe requests from live/shared pages, strips query tokens in cache, and enforces origin/frame guards', async () => {
  const ts = Math.floor(Date.UTC(2026, 10, 30, 12, 34, 56) / 1000);
  const patched = patchDemoWebmWithDateUtc(ts);
  const fetchMock = vi.fn<typeof fetch>(async (_url, init) => serveRangeResponse(patched, init));
  const probeWebmMetadata = createWebmMetadataHandler(fetchMock);
  const live = createReviewService(createMemoryStorage(defaultStorageState()).repository);
  const route = createBackgroundRouter({
    runtimeId: 'ext-id',
    live,
    checkUpdates: vi.fn(),
    probeWebmMetadata,
  });

  const clipsSender = { id: 'ext-id', frameId: 0, url: 'https://www.counter-strike.net/vacnet/clips' };
  const sharedSender = { id: 'ext-id', frameId: 0, url: 'https://www.counter-strike.net/vacnet/view?s=' + 'a'.repeat(48) };
  const welcomeSender = { id: 'ext-id', frameId: 0, url: 'https://www.counter-strike.net/vacnet' };

  const target1 = 'https://replay-video.valve.net/cs_overwatch/cl_abc123.webm?token=secret1';
  const target2 = 'https://replay-video.valve.net/cs_overwatch/cl_abc123.webm?token=rotated2';

  expect(await route({ channel: WEBM_METADATA_CHANNEL, type: 'probe-webm-date', url: target1 }, clipsSender))
    .toEqual({ ok: true, value: { timestamp: ts } });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith(target1, expect.objectContaining({
    credentials: 'omit',
    redirect: 'error',
  }));

  // Same origin+pathname with a different signed query token hits cache without a second fetch.
  expect(await route({ channel: WEBM_METADATA_CHANNEL, type: 'probe-webm-date', url: target2 }, sharedSender))
    .toEqual({ ok: true, value: { timestamp: ts } });
  expect(fetchMock).toHaveBeenCalledTimes(1);

  // Blocked origins, non-webm paths, subframes, and welcome/invite pages must be rejected.
  expect(route({ channel: WEBM_METADATA_CHANNEL, type: 'probe-webm-date', url: 'https://evil.example/a.webm' }, clipsSender)).toBeUndefined();
  expect(route({ channel: WEBM_METADATA_CHANNEL, type: 'probe-webm-date', url: 'https://replay-video.valve.net/cs_overwatch/a.mp4' }, clipsSender)).toBeUndefined();
  expect(route({ channel: WEBM_METADATA_CHANNEL, type: 'probe-webm-date', url: target1 }, { ...clipsSender, frameId: 1 })).toBeUndefined();
  expect(route({ channel: WEBM_METADATA_CHANNEL, type: 'probe-webm-date', url: target1 }, welcomeSender)).toBeUndefined();
});

function chapterAtomElement(timeNs: bigint, label?: string): Uint8Array {
  const nsBytes = new Uint8Array(8);
  new DataView(nsBytes.buffer).setBigUint64(0, timeNs, false);
  const parts = [ebmlElement([0x91], nsBytes)];
  if (label !== undefined) {
    parts.push(ebmlElement([0x80], ebmlElement([0x85], new TextEncoder().encode(label))));
  }
  return ebmlElement([0xb6], concatBytes(...parts));
}

it('parses valid eventTime strings and rejects negative/out-of-range values', () => {
  expect(parseEventTimeString('4.320')).toBe(4.32);
  expect(parseEventTimeString('4.320 s')).toBe(4.32);
  expect(parseEventTimeString('4320ms')).toBe(4.32);
  expect(parseEventTimeString('00:00:04.320')).toBe(4.32);
  expect(parseEventTimeString('01:02.500')).toBe(62.5);
  expect(parseEventTimeString('-1')).toBeNull();
  expect(parseEventTimeString('15.0', 12)).toBeNull();
  expect(isValidClipEventTime(4.32, 12)).toBe(true);
  expect(isValidClipEventTime(-1)).toBe(false);
});

it('extracts eventTime from WebM Chapters and SimpleTags alongside DateUTC and via SeekHead', async () => {
  const ts = Math.floor(Date.UTC(2026, 10, 30, 6, 5, 2) / 1000);

  // 1. Both DateUTC in Info and Chapters in the same header (verifies inspectWebmHeader does not return early on Info).
  const withChapters = concatBytes(
    buildEbmlDocTypeHeader('webm'),
    ebmlElement(
      [0x18, 0x53, 0x80, 0x67],
      concatBytes(
        ebmlElement([0x15, 0x49, 0xa9, 0x66], dateUtcElement(ts)),
        ebmlElement(
          [0x10, 0x43, 0xa7, 0x70],
          ebmlElement(
            [0x45, 0xb9],
            concatBytes(
              chapterAtomElement(0n),
              chapterAtomElement(4_320_000_000n, 'VACNet trigger'),
            ),
          ),
        ),
      ),
    ),
  );
  expect(inspectWebmHeader(withChapters)).toEqual({ ok: true, timestamp: ts, eventTime: 4.32 });

  // 2. SimpleTag event time alongside Info DateUTC, ignoring FFmpeg DURATION and -1.
  const withEventTag = concatBytes(
    buildEbmlDocTypeHeader('webm'),
    ebmlElement(
      [0x18, 0x53, 0x80, 0x67],
      concatBytes(
        ebmlElement([0x15, 0x49, 0xa9, 0x66], dateUtcElement(ts)),
        ebmlElement(
          [0x12, 0x54, 0xc3, 0x67],
          ebmlElement(
            [0x73, 0x73],
            concatBytes(
              simpleTagElement('DURATION', '00:00:12.000'),
              simpleTagElement('EVENT_TIME', '-1'),
              simpleTagElement('VACNET_TRIGGER', '00:00:05.750'),
            ),
          ),
        ),
      ),
    ),
  );
  expect(inspectWebmHeader(withEventTag)).toEqual({ ok: true, timestamp: ts, eventTime: 5.75 });

  // 3. Deferred Tags section past 64 KiB referenced by SeekHead while Info already resolved DateUTC.
  const deferredTags = ebmlElement(
    [0x12, 0x54, 0xc3, 0x67],
    ebmlElement([0x73, 0x73], simpleTagElement('EVENT_TIME', '6.250')),
  );
  const infoSection = ebmlElement([0x15, 0x49, 0xa9, 0x66], dateUtcElement(ts));
  const seekPosOffset = 70_000;
  const seekPosBytes = Uint8Array.from([
    (seekPosOffset >> 16) & 0xff,
    (seekPosOffset >> 8) & 0xff,
    seekPosOffset & 0xff,
  ]);
  const seekHead = ebmlElement(
    [0x11, 0x4d, 0x9b, 0x74],
    ebmlElement(
      [0x4d, 0xbb],
      concatBytes(
        ebmlElement([0x53, 0xab], Uint8Array.from([0x12, 0x54, 0xc3, 0x67])),
        ebmlElement([0x53, 0xac], seekPosBytes),
      ),
    ),
  );
  const clusterPad = new Uint8Array(seekPosOffset - seekHead.length - infoSection.length);
  clusterPad[0] = 0x1f;
  clusterPad[1] = 0x43;
  clusterPad[2] = 0xb6;
  clusterPad[3] = 0x75;
  clusterPad[4] = 0x01;
  const bigSize = BigInt(clusterPad.length - 12);
  new DataView(clusterPad.buffer).setBigUint64(4, (0x01n << 56n) | bigSize, false);
  const deferredFile = concatBytes(
    buildEbmlDocTypeHeader('webm'),
    Uint8Array.from([0x18, 0x53, 0x80, 0x67, 0xff]),
    seekHead,
    infoSection,
    clusterPad,
    deferredTags,
  );
  const probed = await fetchWebmTimestamp(
    'https://replay-video.valve.net/cs_overwatch/cl_event_deferred.webm',
    async (_url, init) => serveRangeResponse(deferredFile, init),
  );
  expect(probed).toEqual({ ok: true, timestamp: ts, eventTime: 6.25 });
});
