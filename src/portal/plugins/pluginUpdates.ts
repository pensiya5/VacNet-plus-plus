import { messages, type Locale } from '../../i18n/messages';
import { sendRuntimeMessage } from '../browserReview';
import { isNewerPackageVersion } from '../updateChecker';
import { exportPackage, PLUGIN_DRAFT_CHANNEL, type PluginDraft, type StoredPluginDraft } from './pluginDrafts';
import { SENSITIVE_PERMISSIONS } from './pluginPermissions';
import { isOriginalGoal, isOriginalTimer, isPreviousPackage, storePackages, verifiedCatalog, verifiedPackage, type CatalogEntry } from './storePackages';
import { STORE_CHANNEL, storeSource } from './storeProtocol';

async function isBundledCopy(draft: PluginDraft) {
  if (draft.author !== 'VacNet++') return false;
  if (isOriginalGoal(draft) || await isOriginalTimer(draft) || await isPreviousPackage(draft)) return true;
  return isCurrentBundledCopy(draft);
}

export function isCurrentBundledCopy(draft: PluginDraft) {
  const text = exportPackage(draft);
  return (Object.keys(messages) as Locale[]).some(locale =>
    storePackages(locale).some(item => item.id === draft.id && exportPackage(item) === text));
}

function eligible(current: PluginDraft, next: PluginDraft, allowLegacySameVersion = false) {
  return current.id === next.id && current.author === next.author && current.apiVersion === next.apiVersion
    && (isNewerPackageVersion(current.version, next.version)
      || (allowLegacySameVersion && current.version === next.version && exportPackage(current) !== exportPackage(next)))
    && !!next.permissions?.every(grant => current.permissions?.includes(grant) && !SENSITIVE_PERMISSIONS.includes(grant));
}

const getFile = (url: string, id?: string) =>
  sendRuntimeMessage<string>({ channel: STORE_CHANNEL, url, ...(id ? { id } : {}) });

async function save(expected: StoredPluginDraft, next: PluginDraft, store: string) {
  return sendRuntimeMessage({ channel: PLUGIN_DRAFT_CHANNEL, type: 'save-draft',
    expected, draft: next, store });
}

export async function updateStorePlugins(
  installed: StoredPluginDraft[],
  locale: Locale,
  read = getFile,
  write = save,
  options?: { mode?: 'all' | 'builtin' | 'remote' },
): Promise<boolean> {
  if (!installed.length) return false;
  const mode = options?.mode ?? 'all';
  const bundled = storePackages(locale);
  const catalogs = new Map<string, Promise<CatalogEntry[]>>();
  function catalog(url: string) {
    let result = catalogs.get(url);
    if (!result) {
      result = read(url).then(text => text ? verifiedCatalog(text, bundled) : []).catch(() => []);
      catalogs.set(url, result);
    }
    return result;
  }

  let updated = false;
  // Each write checks the installed revision again. A failed catalog must not block other updates.
  await Promise.allSettled(installed.map(async current => {
    if (!current.permissions) return;
    const local = bundled.find(item => item.id === current.id);
    if (!current.store && (!local || !await isBundledCopy(current))) return;
    const store = current.store ?? 'builtin';
    const isRemote = storeSource(store);
    if (mode === 'builtin' && isRemote) return;
    if (mode === 'remote' && !isRemote) return;
    const allowLegacy = isOriginalGoal(current) || await isPreviousPackage(current);
    let next: PluginDraft | undefined;
    if (store === 'builtin' && local && eligible(current, local, allowLegacy)) next = local;
    if (isRemote) {
      const entries = await catalog(store);
      const entry = entries.find(item => item.id === current.id);
      if (entry?.sha256 && isNewerPackageVersion(current.version, entry.version)) {
        const text = await read(store, current.id);
        if (text) {
          const pkg = await verifiedPackage(text, current.id, entry.sha256, locale);
          if (pkg.version === entry.version && eligible(current, pkg)) next = pkg;
        }
      } else if (!entries.length && local && eligible(current, local, allowLegacy) && await isBundledCopy(current)) {
        // Offline fallback: update an unmodified bundled copy even when its remote catalog is unreachable.
        next = local;
      }
    }
    if (next) {
      const res = await write(current, { ...next, enabled: current.enabled ?? true }, store);
      if (res === true || (typeof res === 'object' && res !== null && 'ok' in res && (res as { ok?: unknown }).ok === true)) {
        updated = true;
      }
    } else if (!current.store) {
      await write(current, current, store);
    }
  }));
  return updated;
}
