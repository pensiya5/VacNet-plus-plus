export const EBML_EPOCH_UNIX_MS = Date.UTC(2001, 0, 1, 0, 0, 0, 0);
export const MIN_VALID_CLIP_TIMESTAMP = 1262304000; // 2010-01-01T00:00:00Z
export const MAX_VALID_CLIP_TIMESTAMP = 4102444800; // 2100-01-01T00:00:00Z

const EBML_EPOCH_UNIX_SEC = 978307200;
const MIN_EBML_NANOS = BigInt(MIN_VALID_CLIP_TIMESTAMP - EBML_EPOCH_UNIX_SEC) * 1_000_000_000n;
const MAX_EBML_NANOS = BigInt(MAX_VALID_CLIP_TIMESTAMP - EBML_EPOCH_UNIX_SEC) * 1_000_000_000n;
const MIN_UNIX_SEC = BigInt(MIN_VALID_CLIP_TIMESTAMP);
const MAX_UNIX_SEC = BigInt(MAX_VALID_CLIP_TIMESTAMP);
export const WEBM_HEADER_PROBE_BYTES = 65_536;
export const WEBM_SEEK_PROBE_BYTES = 32_768;
export const MAX_WEBM_SEEK_OFFSET = 512 * 1024 * 1024;

const ID_EBML = 0x1a45dfa3;
const ID_DOC_TYPE = 0x4282;
const ID_SEGMENT = 0x18538067;
const ID_SEEK_HEAD = 0x114d9b74;
const ID_SEEK = 0x4dbb;
const ID_SEEK_ID = 0x53ab;
const ID_SEEK_POSITION = 0x53ac;
const ID_INFO = 0x1549a966;
const ID_TIMESTAMP_SCALE = 0x2ad7b1;
const ID_DURATION = 0x4489;
const ID_DATE_UTC = 0x4461;
const ID_TITLE = 0x7ba9;
const ID_CHAPTERS = 0x1043a770;
const ID_EDITION_ENTRY = 0x45b9;
const ID_CHAPTER_ATOM = 0xb6;
const ID_CHAPTER_TIME_START = 0x91;
const ID_CHAPTER_DISPLAY = 0x80;
const ID_CHAP_STRING = 0x85;
const ID_TAGS = 0x1254c367;
const ID_TAG = 0x7373;
const ID_SIMPLE_TAG = 0x67c8;
const ID_TAG_NAME = 0x45a3;
const ID_TAG_STRING = 0x4487;
const ID_CLUSTER = 0x1f43b675;

export const MAX_VALID_EVENT_TIME_SECONDS = 3600;

const TAG_DATE_PRIORITY = ['DATE_RECORDED', 'CREATION_TIME', 'DATE_ENCODED', 'DATE_RELEASED', 'DATE'] as const;
const TAG_EVENT_PRIORITY = [
  'VACNET_TRIGGER', 'VACNET_EVENT', 'EVENT_TIME', 'EVENTTIME', 'TRIGGER_TIME', 'TRIGGERTIME',
  'CHEATING_TIME', 'CHEAT_TIME', 'EVENT_OFFSET', 'TRIGGER_OFFSET', 'EVENT_TIMESTAMP',
  'TRIGGER_TIMESTAMP', 'MARKER_TIME', 'MARKERTIME', 'HIGHLIGHT_TIME', 'EVENT', 'TRIGGER', 'MARKER',
] as const;
const STRUCTURED_EVENT_TAGS = new Set(['COMMENT', 'DESCRIPTION', 'VACNET', 'METADATA']);
const EVENT_LABEL_HINT = /event|trigger|vacnet|cheat|suspect|mark|flag/i;
const STRUCTURED_EVENT_PATTERN = /(?:["']?(?:event[_-]?time|trigger[_-]?time|vacnet[_-]?trigger|cheating[_-]?time)["']?\s*[:=]\s*)(-?\d+(?:\.\d+)?)/i;
const MAX_SIMPLE_TAG_DEPTH = 4;
const PROBE_TIMEOUT_MS = 10_000;

const utf8Decoder = new TextDecoder('utf-8');

export interface WebmHeaderInspection {
  ok: boolean;
  timestamp: number | null;
  eventTime?: number;
  infoOffset?: number;
  chaptersOffset?: number;
  tagsOffset?: number;
}

export function isValidClipTimestamp(value: unknown): value is number {
  return typeof value === 'number'
    && Number.isFinite(value)
    && value >= MIN_VALID_CLIP_TIMESTAMP
    && value <= MAX_VALID_CLIP_TIMESTAMP;
}

export function isValidClipEventTime(value: unknown, maxDurationSeconds?: number): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_VALID_EVENT_TIME_SECONDS) {
    return false;
  }
  if (maxDurationSeconds !== undefined && Number.isFinite(maxDurationSeconds) && maxDurationSeconds > 0) {
    return value <= maxDurationSeconds + 0.5;
  }
  return true;
}

export function parseEventTimeString(raw: string, maxDurationSeconds?: number): number | null {
  const trimmed = raw.replace(/\0+$/, '').trim();
  if (!trimmed) return null;

  let seconds: number | undefined;
  const msMatch = /^\+?(\d+(?:[.,]\d+)?)\s*ms$/i.exec(trimmed);
  if (msMatch) {
    seconds = Number(msMatch[1]!.replace(',', '.')) / 1000;
  } else {
    const secMatch = /^(-?\d+(?:[.,]\d+)?)\s*s?$/i.exec(trimmed);
    if (secMatch) {
      seconds = Number(secMatch[1]!.replace(',', '.'));
      if (seconds < 0) return null;
    } else {
      const hmsMatch = /^(\d{1,2}):(\d{2}):(\d{2}(?:[.,]\d+)?)$/.exec(trimmed);
      const msTimeMatch = hmsMatch ? null : /^(\d{1,3}):(\d{2}(?:[.,]\d+)?)$/.exec(trimmed);
      if (hmsMatch) {
        const h = Number(hmsMatch[1]);
        const m = Number(hmsMatch[2]);
        const s = Number(hmsMatch[3]!.replace(',', '.'));
        if (m < 60 && s < 60) seconds = h * 3600 + m * 60 + s;
      } else if (msTimeMatch) {
        const m = Number(msTimeMatch[1]);
        const s = Number(msTimeMatch[2]!.replace(',', '.'));
        if (s < 60) seconds = m * 60 + s;
      }
    }
  }

  return isValidClipEventTime(seconds, maxDurationSeconds) ? seconds : null;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatClipTimestamp(unixSeconds: number | undefined): string | undefined {
  if (!isValidClipTimestamp(unixSeconds)) return undefined;
  const date = new Date(Math.floor(unixSeconds) * 1000);
  if (!Number.isFinite(date.getTime())) return undefined;
  const day = pad2(date.getDate());
  const month = pad2(date.getMonth() + 1);
  const year = pad2(((date.getFullYear() % 100) + 100) % 100);
  const hours = pad2(date.getHours());
  const minutes = pad2(date.getMinutes());
  const seconds = pad2(date.getSeconds());
  return `${day}.${month}.${year} | ${hours}:${minutes}:${seconds}`;
}

export function readElementId(bytes: Uint8Array, offset: number): { id: number; width: number } | null {
  if (offset < 0 || offset >= bytes.length) return null;
  const first = bytes[offset]!;
  if (first === 0) return null;
  let width = 1;
  let mask = 0x80;
  while (width <= 4 && (first & mask) === 0) {
    width++;
    mask >>= 1;
  }
  if (width > 4 || offset + width > bytes.length) return null;
  let id = 0;
  for (let i = 0; i < width; i++) {
    id = id * 256 + bytes[offset + i]!;
  }
  return { id, width };
}

export function readDataSize(bytes: Uint8Array, offset: number): { size: number; width: number; unknown: boolean } | null {
  if (offset < 0 || offset >= bytes.length) return null;
  const first = bytes[offset]!;
  if (first === 0) return null;
  let width = 1;
  let mask = 0x80;
  while (width <= 8 && (first & mask) === 0) {
    width++;
    mask >>= 1;
  }
  if (width > 8 || offset + width > bytes.length) return null;
  let raw = BigInt(first & (mask - 1));
  for (let i = 1; i < width; i++) {
    raw = (raw << 8n) | BigInt(bytes[offset + i]!);
  }
  const unknown = raw === (1n << BigInt(7 * width)) - 1n;
  if (unknown) return { size: 0, width, unknown: true };
  if (raw > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return { size: Number(raw), width, unknown: false };
}

function readElementHeader(
  bytes: Uint8Array,
  offset: number,
  limit: number,
): { id: number; dataStart: number; dataEnd: number; unknown: boolean; complete: boolean } | null {
  if (offset >= limit) return null;
  const idInfo = readElementId(bytes, offset);
  if (!idInfo) return null;
  const sizeOffset = offset + idInfo.width;
  if (sizeOffset >= limit) return null;
  const sizeInfo = readDataSize(bytes, sizeOffset);
  if (!sizeInfo) return null;
  const dataStart = sizeOffset + sizeInfo.width;
  if (dataStart > limit) return null;
  if (sizeInfo.unknown) {
    return { id: idInfo.id, dataStart, dataEnd: limit, unknown: true, complete: false };
  }
  const exactEnd = dataStart + sizeInfo.size;
  return {
    id: idInfo.id,
    dataStart,
    dataEnd: Math.min(limit, exactEnd),
    unknown: false,
    complete: exactEnd <= limit,
  };
}

function readUnsignedInt(bytes: Uint8Array, start: number, end: number): number | null {
  const len = end - start;
  if (len <= 0 || len > 8 || end > bytes.length) return null;
  let value = 0n;
  for (let i = start; i < end; i++) {
    value = (value << 8n) | BigInt(bytes[i]!);
  }
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(value);
}

function readUtf8Clean(bytes: Uint8Array, start: number, end: number): string {
  return utf8Decoder.decode(bytes.subarray(start, end)).replace(/\0+$/, '').trim();
}

function parseMatroskaTagTimestamp(raw: string): number | null {
  const trimmed = raw.replace(/\0+$/, '').trim();
  if (!trimmed) return null;
  if (/^\d{10}$/.test(trimmed)) {
    const ts = Number(trimmed);
    return isValidClipTimestamp(ts) ? ts : null;
  }
  if (/^\d{13}$/.test(trimmed)) {
    const ts = Math.floor(Number(trimmed) / 1000);
    return isValidClipTimestamp(ts) ? ts : null;
  }
  // Matroska Tags spec: dates without an explicit timezone suffix are UTC.
  const utcMatch = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/.exec(trimmed);
  if (utcMatch) {
    const year = Number(utcMatch[1]);
    const month = Number(utcMatch[2]);
    const day = Number(utcMatch[3]);
    const hour = Number(utcMatch[4] ?? 0);
    const minute = Number(utcMatch[5] ?? 0);
    const second = Number(utcMatch[6] ?? 0);
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
      return null;
    }
    const utcDate = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    if (
      utcDate.getUTCFullYear() !== year
      || utcDate.getUTCMonth() !== month - 1
      || utcDate.getUTCDate() !== day
    ) {
      return null;
    }
    const ts = Math.floor(utcDate.getTime() / 1000);
    return isValidClipTimestamp(ts) ? ts : null;
  }
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const parsed = Date.parse(trimmed);
    if (!Number.isFinite(parsed)) return null;
    const ts = Math.floor(parsed / 1000);
    return isValidClipTimestamp(ts) ? ts : null;
  }
  return null;
}

export function decodeDateUtcValue(raw: bigint): number | null {
  if (raw >= MIN_EBML_NANOS && raw <= MAX_EBML_NANOS) {
    const unixMs = Number(BigInt(EBML_EPOCH_UNIX_MS) + raw / 1_000_000n);
    const unixSeconds = Math.floor(unixMs / 1000);
    return isValidClipTimestamp(unixSeconds) ? unixSeconds : null;
  }
  if (raw >= MIN_UNIX_SEC && raw <= MAX_UNIX_SEC) {
    return Number(raw);
  }
  if (raw >= MIN_UNIX_SEC * 1_000n && raw <= MAX_UNIX_SEC * 1_000n) {
    return Number(raw / 1_000n);
  }
  if (raw >= MIN_UNIX_SEC * 1_000_000n && raw <= MAX_UNIX_SEC * 1_000_000n) {
    return Number(raw / 1_000_000n);
  }
  return null;
}

function readFloat(bytes: Uint8Array, start: number, end: number): number | null {
  const len = end - start;
  if (end > bytes.length || (len !== 4 && len !== 8)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, len);
  const val = len === 4 ? view.getFloat32(0, false) : view.getFloat64(0, false);
  return Number.isFinite(val) ? val : null;
}

function parseStructuredEventTime(raw: string, maxDurationSeconds?: number): number | null {
  const match = STRUCTURED_EVENT_PATTERN.exec(raw);
  if (!match) return null;
  const parsed = Number(match[1]);
  return isValidClipEventTime(parsed, maxDurationSeconds) ? parsed : null;
}

interface InfoSectionResult {
  dateUtc: number | null;
  durationSeconds?: number;
  titleEventTime?: number;
}

function parseInfoSection(bytes: Uint8Array, start: number, end: number): InfoSectionResult {
  let dateUtc: number | null = null;
  let timestampScale = 1_000_000;
  let rawDuration: number | null = null;
  let title: string | undefined;

  let cursor = start;
  while (cursor < end) {
    const child = readElementHeader(bytes, cursor, end);
    if (!child) break;
    if (child.complete) {
      if (child.id === ID_DATE_UTC && child.dataEnd - child.dataStart === 8) {
        const view = new DataView(bytes.buffer, bytes.byteOffset + child.dataStart, 8);
        const decoded = decodeDateUtcValue(view.getBigInt64(0, false));
        if (decoded !== null) dateUtc = decoded;
      } else if (child.id === ID_TIMESTAMP_SCALE) {
        const scale = readUnsignedInt(bytes, child.dataStart, child.dataEnd);
        if (scale !== null && scale > 0) timestampScale = scale;
      } else if (child.id === ID_DURATION) {
        rawDuration = readFloat(bytes, child.dataStart, child.dataEnd);
      } else if (child.id === ID_TITLE) {
        title = readUtf8Clean(bytes, child.dataStart, child.dataEnd);
      }
    }
    if (child.dataEnd <= cursor) break;
    cursor = child.dataEnd;
  }

  const durationSeconds = rawDuration !== null && rawDuration > 0
    ? (rawDuration * timestampScale) / 1_000_000_000
    : undefined;
  const titleEventTime = title ? (parseStructuredEventTime(title, durationSeconds) ?? undefined) : undefined;
  return { dateUtc, durationSeconds, titleEventTime };
}

interface ChapterCandidate {
  timeSeconds: number;
  label?: string;
}

function parseChapterAtom(bytes: Uint8Array, start: number, end: number): ChapterCandidate | null {
  let timeSeconds: number | undefined;
  let label: string | undefined;
  let cursor = start;
  while (cursor < end) {
    const child = readElementHeader(bytes, cursor, end);
    if (!child) break;
    if (child.id === ID_CHAPTER_TIME_START && child.complete) {
      const ns = readUnsignedInt(bytes, child.dataStart, child.dataEnd);
      if (ns !== null) timeSeconds = ns / 1_000_000_000;
    } else if (child.id === ID_CHAPTER_DISPLAY) {
      let dispCursor = child.dataStart;
      while (dispCursor < child.dataEnd) {
        const field = readElementHeader(bytes, dispCursor, child.dataEnd);
        if (!field) break;
        if (field.id === ID_CHAP_STRING && field.complete) {
          label = readUtf8Clean(bytes, field.dataStart, field.dataEnd);
        }
        if (field.dataEnd <= dispCursor) break;
        dispCursor = field.dataEnd;
      }
    }
    if (child.dataEnd <= cursor) break;
    cursor = child.dataEnd;
  }
  return timeSeconds !== undefined ? { timeSeconds, label } : null;
}

function parseChaptersEventTime(
  bytes: Uint8Array,
  start: number,
  end: number,
  maxDurationSeconds?: number,
): number | null {
  const candidates: ChapterCandidate[] = [];
  let cursor = start;
  while (cursor < end) {
    const entry = readElementHeader(bytes, cursor, end);
    if (!entry) break;
    if (entry.id === ID_EDITION_ENTRY) {
      let edCursor = entry.dataStart;
      while (edCursor < entry.dataEnd) {
        const child = readElementHeader(bytes, edCursor, entry.dataEnd);
        if (!child) break;
        if (child.id === ID_CHAPTER_ATOM) {
          const atom = parseChapterAtom(bytes, child.dataStart, child.dataEnd);
          if (atom && isValidClipEventTime(atom.timeSeconds, maxDurationSeconds)) {
            candidates.push(atom);
          }
        }
        if (child.dataEnd <= edCursor) break;
        edCursor = child.dataEnd;
      }
    } else if (entry.id === ID_CHAPTER_ATOM) {
      const atom = parseChapterAtom(bytes, entry.dataStart, entry.dataEnd);
      if (atom && isValidClipEventTime(atom.timeSeconds, maxDurationSeconds)) {
        candidates.push(atom);
      }
    }
    if (entry.dataEnd <= cursor) break;
    cursor = entry.dataEnd;
  }
  if (candidates.length === 0) return null;
  const hinted = candidates.find((c) => c.label !== undefined && EVENT_LABEL_HINT.test(c.label));
  if (hinted) return hinted.timeSeconds;
  const nonZero = candidates.find((c) => c.timeSeconds > 0);
  return nonZero ? nonZero.timeSeconds : null;
}

interface TagCandidate {
  priority: number;
  timestamp: number;
}

interface EventTagCandidate {
  priority: number;
  eventTime: number;
}

function collectSimpleTagCandidates(
  bytes: Uint8Array,
  start: number,
  end: number,
  depth: number,
  bestDate: TagCandidate | null,
  bestEvent: EventTagCandidate | null,
  maxDurationSeconds?: number,
): { bestDate: TagCandidate | null; bestEvent: EventTagCandidate | null } {
  if (depth > MAX_SIMPLE_TAG_DEPTH) return { bestDate, bestEvent };
  let tagName: string | undefined;
  let tagString: string | undefined;
  let cursor = start;
  let currentDate = bestDate;
  let currentEvent = bestEvent;

  while (cursor < end) {
    const child = readElementHeader(bytes, cursor, end);
    if (!child) break;
    if (child.id === ID_TAG_NAME && child.complete) {
      tagName = readUtf8Clean(bytes, child.dataStart, child.dataEnd).toUpperCase().replace(/[-\s]+/g, '_');
    } else if (child.id === ID_TAG_STRING && child.complete) {
      tagString = readUtf8Clean(bytes, child.dataStart, child.dataEnd);
    } else if (child.id === ID_SIMPLE_TAG) {
      const nested = collectSimpleTagCandidates(
        bytes, child.dataStart, child.dataEnd, depth + 1, currentDate, currentEvent, maxDurationSeconds,
      );
      currentDate = nested.bestDate;
      currentEvent = nested.bestEvent;
    }
    if (child.dataEnd <= cursor) break;
    cursor = child.dataEnd;
  }

  if (tagName && tagString) {
    const datePriority = (TAG_DATE_PRIORITY as readonly string[]).indexOf(tagName);
    if (datePriority !== -1 && (currentDate === null || datePriority < currentDate.priority)) {
      const ts = parseMatroskaTagTimestamp(tagString);
      if (ts !== null) currentDate = { priority: datePriority, timestamp: ts };
    }
    const eventPriority = (TAG_EVENT_PRIORITY as readonly string[]).indexOf(tagName);
    if (eventPriority !== -1 && (currentEvent === null || eventPriority < currentEvent.priority)) {
      const ev = parseEventTimeString(tagString, maxDurationSeconds);
      if (ev !== null) currentEvent = { priority: eventPriority, eventTime: ev };
    } else if (STRUCTURED_EVENT_TAGS.has(tagName) && currentEvent === null) {
      const ev = parseStructuredEventTime(tagString, maxDurationSeconds);
      if (ev !== null) currentEvent = { priority: TAG_EVENT_PRIORITY.length, eventTime: ev };
    }
  }
  return { bestDate: currentDate, bestEvent: currentEvent };
}

function parseTagsMetadata(
  bytes: Uint8Array,
  start: number,
  end: number,
  maxDurationSeconds?: number,
): { timestamp: number | null; eventTime: number | null } {
  let bestDate: TagCandidate | null = null;
  let bestEvent: EventTagCandidate | null = null;
  let cursor = start;
  while (cursor < end) {
    const tag = readElementHeader(bytes, cursor, end);
    if (!tag) break;
    if (tag.id === ID_TAG) {
      let tagCursor = tag.dataStart;
      while (tagCursor < tag.dataEnd) {
        const child = readElementHeader(bytes, tagCursor, tag.dataEnd);
        if (!child) break;
        if (child.id === ID_SIMPLE_TAG) {
          const next = collectSimpleTagCandidates(
            bytes, child.dataStart, child.dataEnd, 1, bestDate, bestEvent, maxDurationSeconds,
          );
          bestDate = next.bestDate;
          bestEvent = next.bestEvent;
        }
        if (child.dataEnd <= tagCursor) break;
        tagCursor = child.dataEnd;
      }
    }
    if (tag.dataEnd <= cursor) break;
    cursor = tag.dataEnd;
  }
  return { timestamp: bestDate?.timestamp ?? null, eventTime: bestEvent?.eventTime ?? null };
}

function parseSeekHeadOffsets(
  bytes: Uint8Array,
  start: number,
  end: number,
  segmentDataStart: number,
): { infoOffset?: number; chaptersOffset?: number; tagsOffset?: number } {
  let infoOffset: number | undefined;
  let chaptersOffset: number | undefined;
  let tagsOffset: number | undefined;
  let cursor = start;
  while (cursor < end) {
    const seek = readElementHeader(bytes, cursor, end);
    if (!seek) break;
    if (seek.id === ID_SEEK && seek.complete) {
      let seekId: number | null = null;
      let seekPos: number | null = null;
      let inner = seek.dataStart;
      while (inner < seek.dataEnd) {
        const field = readElementHeader(bytes, inner, seek.dataEnd);
        if (!field) break;
        if (field.id === ID_SEEK_ID && field.complete) {
          seekId = readUnsignedInt(bytes, field.dataStart, field.dataEnd);
        } else if (field.id === ID_SEEK_POSITION && field.complete) {
          seekPos = readUnsignedInt(bytes, field.dataStart, field.dataEnd);
        }
        if (field.dataEnd <= inner) break;
        inner = field.dataEnd;
      }
      if (seekId !== null && seekPos !== null && seekPos >= 0) {
        const absoluteOffset = segmentDataStart + seekPos;
        if (absoluteOffset < MAX_WEBM_SEEK_OFFSET) {
          if (seekId === ID_INFO && infoOffset === undefined) infoOffset = absoluteOffset;
          if (seekId === ID_CHAPTERS && chaptersOffset === undefined) chaptersOffset = absoluteOffset;
          if (seekId === ID_TAGS && tagsOffset === undefined) tagsOffset = absoluteOffset;
        }
      }
    }
    if (seek.dataEnd <= cursor) break;
    cursor = seek.dataEnd;
  }
  return { infoOffset, chaptersOffset, tagsOffset };
}

export function inspectWebmHeader(bytes: Uint8Array): WebmHeaderInspection {
  const ebmlHeader = readElementHeader(bytes, 0, bytes.length);
  if (!ebmlHeader || ebmlHeader.id !== ID_EBML) {
    return { ok: false, timestamp: null };
  }

  let docType = 'matroska';
  let ebmlCursor = ebmlHeader.dataStart;
  while (ebmlCursor < ebmlHeader.dataEnd) {
    const field = readElementHeader(bytes, ebmlCursor, ebmlHeader.dataEnd);
    if (!field) break;
    if (field.id === ID_DOC_TYPE && field.complete) {
      docType = readUtf8Clean(bytes, field.dataStart, field.dataEnd).toLowerCase();
    }
    if (field.dataEnd <= ebmlCursor) break;
    ebmlCursor = field.dataEnd;
  }
  if (docType !== 'webm' && docType !== 'matroska') {
    return { ok: false, timestamp: null };
  }

  let segment: ReturnType<typeof readElementHeader> = null;
  let topCursor = ebmlHeader.dataEnd;
  while (topCursor < bytes.length) {
    const el = readElementHeader(bytes, topCursor, bytes.length);
    if (!el) break;
    if (el.id === ID_SEGMENT) {
      segment = el;
      break;
    }
    if (el.dataEnd <= topCursor) break;
    topCursor = el.dataEnd;
  }
  if (!segment) {
    return { ok: false, timestamp: null };
  }

  let infoComplete = false;
  let chaptersComplete = false;
  let tagsComplete = false;
  let infoDateUtc: number | null = null;
  let durationSeconds: number | undefined;
  let titleEventTime: number | undefined;
  let chapterEventTime: number | null = null;
  let tagTimestamp: number | null = null;
  let tagEventTime: number | null = null;
  let infoOffset: number | undefined;
  let chaptersOffset: number | undefined;
  let tagsOffset: number | undefined;

  let cursor = segment.dataStart;
  while (cursor < segment.dataEnd) {
    const child = readElementHeader(bytes, cursor, segment.dataEnd);
    if (!child) break;
    if (child.id === ID_CLUSTER) {
      if (child.unknown || !child.complete) break;
    } else if (child.id === ID_INFO) {
      const info = parseInfoSection(bytes, child.dataStart, child.dataEnd);
      if (info.dateUtc !== null && infoDateUtc === null) infoDateUtc = info.dateUtc;
      if (info.durationSeconds !== undefined && durationSeconds === undefined) durationSeconds = info.durationSeconds;
      if (info.titleEventTime !== undefined && titleEventTime === undefined) titleEventTime = info.titleEventTime;
      if (child.complete) infoComplete = true;
    } else if (child.id === ID_CHAPTERS) {
      const chEvent = parseChaptersEventTime(bytes, child.dataStart, child.dataEnd, durationSeconds);
      if (chEvent !== null && chapterEventTime === null) chapterEventTime = chEvent;
      if (child.complete) chaptersComplete = true;
    } else if (child.id === ID_TAGS) {
      const tags = parseTagsMetadata(bytes, child.dataStart, child.dataEnd, durationSeconds);
      if (tags.timestamp !== null && tagTimestamp === null) tagTimestamp = tags.timestamp;
      if (tags.eventTime !== null && tagEventTime === null) tagEventTime = tags.eventTime;
      if (child.complete) tagsComplete = true;
    } else if (child.id === ID_SEEK_HEAD) {
      const offsets = parseSeekHeadOffsets(bytes, child.dataStart, child.dataEnd, segment.dataStart);
      if (offsets.infoOffset !== undefined && infoOffset === undefined) infoOffset = offsets.infoOffset;
      if (offsets.chaptersOffset !== undefined && chaptersOffset === undefined) chaptersOffset = offsets.chaptersOffset;
      if (offsets.tagsOffset !== undefined && tagsOffset === undefined) tagsOffset = offsets.tagsOffset;
    }
    if (child.dataEnd <= cursor) break;
    cursor = child.dataEnd;
  }

  const rawEventTime = chapterEventTime ?? tagEventTime ?? titleEventTime ?? null;
  const resolvedEventTime = isValidClipEventTime(rawEventTime, durationSeconds) ? rawEventTime : null;

  return {
    ok: true,
    timestamp: infoDateUtc ?? tagTimestamp,
    ...(resolvedEventTime !== null ? { eventTime: resolvedEventTime } : {}),
    ...(!infoComplete && infoOffset !== undefined ? { infoOffset } : {}),
    ...(!chaptersComplete && chaptersOffset !== undefined ? { chaptersOffset } : {}),
    ...(!tagsComplete && tagsOffset !== undefined ? { tagsOffset } : {}),
  };
}

export function parseWebmSectionMetadata(bytes: Uint8Array): { timestamp: number | null; eventTime: number | null } {
  const section = readElementHeader(bytes, 0, bytes.length);
  if (!section) return { timestamp: null, eventTime: null };
  if (section.id === ID_INFO) {
    const info = parseInfoSection(bytes, section.dataStart, section.dataEnd);
    return { timestamp: info.dateUtc, eventTime: info.titleEventTime ?? null };
  }
  if (section.id === ID_CHAPTERS) {
    return { timestamp: null, eventTime: parseChaptersEventTime(bytes, section.dataStart, section.dataEnd) };
  }
  if (section.id === ID_TAGS) {
    return parseTagsMetadata(bytes, section.dataStart, section.dataEnd);
  }
  return { timestamp: null, eventTime: null };
}

export function parseWebmSectionChunk(bytes: Uint8Array): number | null {
  return parseWebmSectionMetadata(bytes).timestamp;
}

async function readBoundedBytes(response: Response, maxBytes: number, controller: AbortController): Promise<Uint8Array> {
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    const view = new Uint8Array(buffer);
    return view.length > maxBytes ? view.subarray(0, maxBytes) : view;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const remaining = maxBytes - total;
      const chunk = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(chunk);
      total += chunk.byteLength;
      if (total >= maxBytes) {
        await reader.cancel().catch(() => {});
        controller.abort();
        break;
      }
    }
  } catch (error) {
    if (total === 0) throw error;
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

function parseHttpLastModified(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return null;
  const ts = Math.floor(parsed / 1000);
  return isValidClipTimestamp(ts) ? ts : null;
}

async function fetchRangeBytes(
  url: string,
  start: number,
  maxBytes: number,
  fetchImpl: typeof fetch,
): Promise<{ bytes: Uint8Array; lastModified: number | null } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { Range: `bytes=${start}-${start + maxBytes - 1}` },
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    if (!response.ok) return null;
    if (start > 0) {
      if (response.status !== 206) {
        await response.body?.cancel().catch(() => {});
        return null;
      }
      const contentRange = response.headers.get('Content-Range');
      if (contentRange !== null && !contentRange.startsWith(`bytes ${start}-`)) {
        await response.body?.cancel().catch(() => {});
        return null;
      }
    }
    const lastModified = start === 0 ? parseHttpLastModified(response.headers.get('Last-Modified')) : null;
    const bytes = await readBoundedBytes(response, maxBytes, controller);
    return { bytes, lastModified };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchWebmTimestamp(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; timestamp: number | null; eventTime?: number } | { ok: false }> {
  const head = await fetchRangeBytes(url, 0, WEBM_HEADER_PROBE_BYTES, fetchImpl);
  if (!head) return { ok: false };
  const inspection = inspectWebmHeader(head.bytes);
  if (!inspection.ok) return { ok: false };

  let timestamp = inspection.timestamp;
  let eventTime = inspection.eventTime;

  const probeTargets: number[] = [];
  if (timestamp === null && inspection.infoOffset !== undefined && inspection.infoOffset > 0) {
    probeTargets.push(inspection.infoOffset);
  }
  if (eventTime === undefined && inspection.chaptersOffset !== undefined && inspection.chaptersOffset > 0) {
    if (!probeTargets.includes(inspection.chaptersOffset)) probeTargets.push(inspection.chaptersOffset);
  }
  if ((timestamp === null || eventTime === undefined) && inspection.tagsOffset !== undefined && inspection.tagsOffset > 0) {
    if (!probeTargets.includes(inspection.tagsOffset)) probeTargets.push(inspection.tagsOffset);
  }

  for (const offset of probeTargets) {
    const chunk = await fetchRangeBytes(url, offset, WEBM_SEEK_PROBE_BYTES, fetchImpl);
    if (!chunk) continue;
    const found = parseWebmSectionMetadata(chunk.bytes);
    if (timestamp === null && found.timestamp !== null) timestamp = found.timestamp;
    if (eventTime === undefined && found.eventTime !== null) eventTime = found.eventTime;
  }

  return {
    ok: true,
    timestamp: timestamp ?? head.lastModified ?? null,
    ...(eventTime !== undefined ? { eventTime } : {}),
  };
}
