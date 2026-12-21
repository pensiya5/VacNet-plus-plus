import { DEFAULT_GOAL } from '../../domain/dailyGoal';
import { messages, type Locale } from '../../i18n/messages';
import { legacyGoalDescription, storeCopy } from '../../i18n/storeCopy';
import { exportPackage, parsePackage, sha256Hex, type PluginDraft } from './pluginDrafts';
import type { PluginSettingField } from './pluginTypes';
import { pluginLibrary } from './pluginLibrary';
import { previousPackages } from './previousPackages';
import { toolIds, type ToolId } from './pluginPermissions';

export type CatalogCategory = 'player' | 'look' | 'stats';

export interface CatalogEntry {
  id: string;
  name: string;
  version: string;
  author?: string;
  description?: string;
  category?: CatalogCategory;
  icon?: string;
  sha256?: string;
  external?: boolean;
}

export function goalPlacementField(locale: Locale): Extract<PluginSettingField, { type: 'toggle' }> {
  return { key: 'below-verdict', type: 'toggle', label: storeCopy(locale).belowVerdict, default: true };
}

function tool(id: ToolId, name: string, description: string, fields: PluginSettingField[] = []): PluginDraft {
  return {
    id, name, description, author: 'VacNet++', version: previousPackages.has(id) ? '1.1.0' : '1.0.0', enabled: true, apiVersion: 2,
    permissions: [`tool.${id}`],
    source: (fields.length ? 'await vacnet.settings.define(' + JSON.stringify(fields, null, 2) + ');\n' : '')
      + 'await vacnet.tools.activate(' + JSON.stringify(id) + ');',
  };
}

export function parseBuiltinToolScript(draft: PluginDraft): { id: ToolId; fields: PluginSettingField[] } | null {
  if (draft.apiVersion !== 2 || draft.permissions?.length !== 1) return null;
  const id = toolIds.find(item => item === draft.id);
  if (!id || draft.permissions[0] !== 'tool.' + id) return null;
  const trimmed = draft.source.replace(/\r\n/g, '\n').trim();
  const activateStmt = 'await vacnet.tools.activate(' + JSON.stringify(id) + ');';
  if (trimmed === activateStmt) return { id, fields: [] };
  const prefix = 'await vacnet.settings.define(';
  const separator = ');\n' + activateStmt;
  if (!trimmed.startsWith(prefix) || !trimmed.endsWith(separator)) return null;
  const jsonText = trimmed.slice(prefix.length, trimmed.length - separator.length);
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    if (!Array.isArray(parsed)) return null;
    return { id, fields: parsed as PluginSettingField[] };
  } catch {
    return null;
  }
}

// Exact exports of the six localized timers before installs recorded their source.
const originalTimers = new Set([
  '43630d9dbf6326ef0413b0b82b655491162a33a8abcf956046738294895aeaa4',
  '273002825880965a4fcddc7c2edc85673855488504824e68b720953cd60b70d1',
  'bc7e2673e4152fa4b2d2f96e52af3c6b7ff21071e3c1fe4821f4806f11782d45',
  'd334a4aca8695ac03bf2b42e30326019b58df05a99e011c2ac85deb27de4eeca',
  '4ea4ad329cd8e1c0a64dea809b3306a93072f64a66a4316cb2c05744be5bb359',
  '90d0c500b28f44fc11119d4b7383976fce30475b79c266ed02f908a74629c1dd',
]);

export async function isOriginalTimer(draft: PluginDraft) {
  return draft.id === 'review-timer' && draft.version === '2.1.0'
    && originalTimers.has(await sha256Hex(exportPackage(draft)));
}

export async function isPreviousPackage(draft: PluginDraft) {
  const hashes = draft.version === '1.0.0' && previousPackages.get(draft.id);
  return !!hashes && hashes.has(await sha256Hex(exportPackage(draft)));
}

function goalTargetField(label: string): PluginSettingField {
  return { key: 'target', label, type: 'number', default: DEFAULT_GOAL, min: 1, max: 500 };
}

export function isOriginalGoal(draft: PluginDraft, locales = Object.keys(messages) as Locale[]) {
  if (draft.id !== 'daily-goal' || draft.version !== '1.0.0') return false;
  const candidate = exportPackage(draft);
  return locales.some(locale => {
    const ui = storeCopy(locale);
    if (draft.name !== ui.goal) return false;
    const target = goalTargetField(ui.clips);
    const original = tool('daily-goal', ui.goal, legacyGoalDescription(locale), [target]);
    if (candidate === exportPackage(original)) return true;
    return [true, false].some(value => candidate === exportPackage(tool('daily-goal', ui.goal, ui.goalInfo,
      [target, { ...goalPlacementField(locale), default: value }])));
  });
}

export function storePackages(locale: Locale): PluginDraft[] {
  const ui = storeCopy(locale);
  const range = (key: string, label: string, value: number, min: number, max: number, step?: number, unit?: string): PluginSettingField =>
    ({ key, label, type: 'range', default: value, min, max, ...(step !== undefined ? { step } : {}), ...(unit ? { unit } : {}) });
  const hotkey = (key: string, label: string, value: string): PluginSettingField =>
    ({ key, label, type: 'hotkey', default: value });
  const asset = (key: string, label: string, accept: 'image' | 'audio'): PluginSettingField =>
    ({ key, label, type: 'asset', accept });
  return [
    tool('magnifier', ui.magnifier, ui.magInfo, [range('zoom', ui.zoom, 3, 2, 8, 1, '×'), range('size', ui.size, 180, 90, 360, 10, 'px')]),
    tool('hold-slow-motion', ui.slow, ui.slowInfo, [range('rate', ui.rate, 0.25, 0.1, 0.9, 0.05, '×')]),
    tool('mouse-control', ui.mouse, ui.mouseInfo, [
      { key: 'wheel', type: 'choice', label: ui.wheel, options: ['seek', 'speed', 'stepFrame', 'off'], default: 'seek' },
      { key: 'shift-wheel', type: 'choice', label: ui.shiftWheel, options: ['speed', 'seek', 'stepFrame', 'off'], default: 'speed' },
      { key: 'middle', type: 'choice', label: ui.middle, options: ['zoom', 'play', 'event', 'off'], default: 'zoom' },
      { key: 'invert', type: 'toggle', label: ui.invert, default: false },
      range('step', ui.step, 2, 0.1, 30, 0.1, 's'),
    ]),
    tool('custom-hotkeys', ui.hotkeys, ui.hotInfo, [hotkey('play', ui.play, 'P'), hotkey('back', ui.back, 'A'),
      hotkey('forward', ui.forward, 'D'), hotkey('event', ui.event, 'G'), hotkey('zoom', ui.zoom, 'X')]),
    tool('streamer-mode', ui.stream, ui.streamInfo),
    tool('custom-background', ui.background, ui.bgInfo, [
      asset('asset', ui.background, 'image'),
      { key: 'fit', type: 'choice', label: ui.fit, options: ['cover', 'contain'], default: 'cover' },
      range('position', ui.position, 50, 0, 100, 1, '%'),
      range('dim', ui.dim, 45, 0, 95, 5, '%'),
    ]),
    { ...tool('daily-goal', ui.goal, ui.goalInfo, [goalTargetField(ui.clips), goalPlacementField(locale)]), version: '1.1.0' },
    ...pluginLibrary(locale),
  ];
}

const HEX64_RE = /^[a-f0-9]{64}$/;
const VALID_CATEGORIES = new Set<CatalogCategory>(['player', 'look', 'stats']);

export function verifiedCatalog(text: string, known: PluginDraft[]): CatalogEntry[] {
  const data = JSON.parse(text);
  if (data?.version !== 1 || !Array.isArray(data.packages) || !data.packages.length || data.packages.length > 50) throw Error();
  const ids = new Set<string>();
  const entries: CatalogEntry[] = [];
  for (const entry of data.packages) {
    if (!entry || typeof entry.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.id) || entry.id.length > 36) throw Error();
    if (typeof entry.version !== 'string' || !entry.version.trim() || entry.version.length > 20) throw Error();
    if (ids.has(entry.id)) throw Error();
    const sha256 = typeof entry.sha256 === 'string' ? entry.sha256.toLowerCase() : undefined;
    if (entry.sha256 !== undefined && (!sha256 || !HEX64_RE.test(sha256))) throw Error();
    const version = entry.version.trim();
    const item = known.find(p => p.id === entry.id && (p.version === version || legacyRelease(entry.id, version)));
    if (!item && !sha256) throw Error();
    ids.add(entry.id);
    const category = typeof entry.category === 'string' && VALID_CATEGORIES.has(entry.category as CatalogCategory)
      ? entry.category as CatalogCategory : undefined;
    entries.push({
      id: entry.id,
      name: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim().slice(0, 60) : (item?.name ?? entry.id),
      version: item?.version ?? version,
      author: typeof entry.author === 'string' && entry.author.trim() ? entry.author.trim().slice(0, 60) : item?.author,
      description: typeof entry.description === 'string' ? entry.description.slice(0, 300) : item?.description,
      ...(category ? { category } : {}),
      ...(typeof entry.icon === 'string' && entry.icon.trim() ? { icon: entry.icon.trim().slice(0, 4) } : {}),
      ...(sha256 ? { sha256 } : {}),
      external: !item,
    });
  }
  return entries;
}

function legacyRelease(id: string, version: string) {
  return ((id === 'daily-goal' || previousPackages.has(id)) && version === '1.0.0')
    || (id === 'review-timer' && version === '2.1.0');
}

export async function verifiedPackage(text: string, id: string, expectedSha256?: string, locale: Locale = 'en'): Promise<PluginDraft> {
  const expected = storePackages('en').find(p => p.id === id);
  const pkg = parsePackage(text);
  if (!pkg || pkg.settings || pkg.draft.id !== id) throw Error();
  if (expectedSha256 && (await sha256Hex(text)) !== expectedSha256.toLowerCase()) throw Error();
  if (expected && (exportPackage(pkg.draft) === exportPackage(expected)
    || isOriginalGoal(pkg.draft, ['en']) || await isOriginalTimer(pkg.draft) || await isPreviousPackage(pkg.draft))) {
    return locale === 'en' ? expected : storePackages(locale).find(item => item.id === id)!;
  }
  // These releases are displayed under the bundled name and description in every locale.
  if (expected?.version === pkg.draft.version.trim() || legacyRelease(id, pkg.draft.version.trim())) throw Error();
  if (pkg.draft.permissions?.some(grant => grant.startsWith('tool.'))) throw Error();
  if (!expectedSha256 || !HEX64_RE.test(expectedSha256.toLowerCase())) throw Error();
  return pkg.draft;
}
