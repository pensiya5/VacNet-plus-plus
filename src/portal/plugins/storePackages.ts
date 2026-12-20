import { DEFAULT_GOAL } from '../../domain/dailyGoal';
import type { Locale } from '../../i18n/messages';
import { storeCopy } from '../../i18n/storeCopy';
import { exportPackage, parsePackage, sha256Hex, type PluginDraft } from './pluginDrafts';
import type { PluginSettingField } from './pluginTypes';
import { pluginLibrary } from './pluginLibrary';
import type { ToolId } from './pluginPermissions';

export type CatalogCategory = 'player' | 'audio' | 'look' | 'stats';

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

export function storePackages(locale: Locale): PluginDraft[] {
  const ui = storeCopy(locale);
  const number = (key: string, label: string, value: number, min: number, max: number): PluginSettingField =>
    ({ key, label, type: 'number', default: value, min, max });
  const range = (key: string, label: string, value: number, min: number, max: number, step?: number, unit?: string): PluginSettingField =>
    ({ key, label, type: 'range', default: value, min, max, ...(step !== undefined ? { step } : {}), ...(unit ? { unit } : {}) });
  const hotkey = (key: string, label: string, value: string): PluginSettingField =>
    ({ key, label, type: 'hotkey', default: value });
  const asset = (key: string, label: string, accept: 'image' | 'audio'): PluginSettingField =>
    ({ key, label, type: 'asset', accept });
  function tool(id: ToolId, name: string, description: string, fields: PluginSettingField[] = []): PluginDraft {
    return {
      id, name, description, author: 'VacNet++', version: '1.0.0', enabled: true, apiVersion: 2,
      permissions: [`tool.${id}`],
      source: (fields.length ? 'await vacnet.settings.define(' + JSON.stringify(fields, null, 2) + ');\n' : '')
        + 'await vacnet.tools.activate(' + JSON.stringify(id) + ');',
    };
  }
  return [
    tool('magnifier', ui.magnifier, ui.magInfo, [range('zoom', ui.zoom, 3, 2, 8, 1, '×'), range('size', ui.size, 180, 90, 360, 10, 'px')]),
    tool('hold-slow-motion', ui.slow, ui.slowInfo, [range('rate', ui.rate, 0.25, 0.1, 0.9, 0.05, '×')]),
    tool('mouse-control', ui.mouse, ui.mouseInfo, [range('step', ui.step, 2, 0.1, 30, 0.5, 's')]),
    tool('sound-booster', ui.boost, ui.boostInfo, [range('gain', ui.gain, 125, 100, 250, 5, '%'),
      range('bass', ui.bass, 0, -12, 12, 1, 'dB'), range('treble', ui.treble, 0, -12, 12, 1, 'dB')]),
    tool('custom-hotkeys', ui.hotkeys, ui.hotInfo, [hotkey('play', ui.play, 'P'), hotkey('back', ui.back, 'A'),
      hotkey('forward', ui.forward, 'D'), hotkey('event', ui.event, 'G'), hotkey('zoom', ui.zoom, 'X')]),
    tool('streamer-mode', ui.stream, ui.streamInfo),
    tool('custom-background', ui.background, ui.bgInfo, [
      asset('asset', ui.background, 'image'),
      range('dim', ui.dim, 45, 0, 95, 5, '%'),
    ]),
    tool('sound-pack', ui.sounds, ui.soundsInfo, [
      range('volume', ui.gain, 20, 0, 100, 5, '%'),
      asset('play', ui.playSound, 'audio'),
      asset('pause', ui.pauseSound, 'audio'),
      asset('submit', ui.submitSound, 'audio'),
    ]),
    tool('daily-goal', ui.goal, ui.goalInfo, [number('target', ui.clips, DEFAULT_GOAL, 1, 500)]),
    ...pluginLibrary(locale),
  ];
}

const HEX64_RE = /^[a-f0-9]{64}$/;
const VALID_CATEGORIES = new Set<CatalogCategory>(['player', 'audio', 'look', 'stats']);

export function verifiedCatalog(text: string, known: PluginDraft[]): CatalogEntry[] {
  const data = JSON.parse(text);
  if (data?.version !== 1 || !Array.isArray(data.packages) || !data.packages.length || data.packages.length > 50) throw Error();
  const ids = new Set<string>();
  const entries: CatalogEntry[] = [];
  for (const entry of data.packages) {
    if (!entry || typeof entry.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.id) || entry.id.length > 36) throw Error();
    if (typeof entry.version !== 'string' || !entry.version.trim() || entry.version.length > 20) throw Error();
    if (ids.has(entry.id)) throw Error();
    const sha256 = typeof entry.sha256 === 'string' && HEX64_RE.test(entry.sha256.toLowerCase())
      ? entry.sha256.toLowerCase() : undefined;
    const item = known.find(p => p.id === entry.id && p.version === entry.version);
    if (!item && !sha256) throw Error();
    ids.add(entry.id);
    const category = typeof entry.category === 'string' && VALID_CATEGORIES.has(entry.category as CatalogCategory)
      ? entry.category as CatalogCategory : undefined;
    entries.push({
      id: entry.id,
      name: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim().slice(0, 60) : (item?.name ?? entry.id),
      version: entry.version.trim(),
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

export async function verifiedPackage(text: string, id: string, expectedSha256?: string): Promise<PluginDraft> {
  const expected = storePackages('en').find(p => p.id === id);
  const pkg = parsePackage(text);
  if (!pkg || pkg.settings || pkg.draft.id !== id) throw Error();
  const hasToolGrant = Boolean(pkg.draft.permissions?.some(grant => grant.startsWith('tool.')));
  if (hasToolGrant) {
    if (!expected || exportPackage(pkg.draft) !== exportPackage(expected)) throw Error();
    if (expectedSha256) {
      const actual = await sha256Hex(text);
      if (actual !== expectedSha256.toLowerCase()) throw Error();
    }
    return pkg.draft;
  }
  // Built-in pure-JS package with exact match: allow even without sha256.
  if (expected && exportPackage(pkg.draft) === exportPackage(expected)) {
    if (expectedSha256 && (await sha256Hex(text)) !== expectedSha256.toLowerCase()) throw Error();
    return pkg.draft;
  }
  // External / updated pure-JS package: require matching SHA-256 from catalog.json.
  if (!expectedSha256 || !HEX64_RE.test(expectedSha256.toLowerCase())) throw Error();
  const actual = await sha256Hex(text);
  if (actual !== expectedSha256.toLowerCase()) throw Error();
  return pkg.draft;
}
