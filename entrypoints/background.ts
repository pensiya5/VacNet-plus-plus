import { browser } from 'wxt/browser';
import { GOAL_PROGRESS_KEY } from '../src/domain/dailyGoal';
import { createWelcomeService } from '../src/domain/welcomeTrigger';
import { createBackgroundRouter } from '../src/portal/backgroundRouter';
import { readExtensionVersion } from '../src/portal/browserReview';
import {
  createPluginDraftWriter, createPluginStorageQueue, listStorageKeys, PLUGIN_ASSET_PREFIX, PLUGIN_DATA_PREFIX,
  PLUGIN_DRAFT_PREFIX, PLUGIN_SETTINGS_PREFIX,
} from '../src/portal/plugins/pluginDrafts';
import { createPluginRuntimeHandler } from '../src/portal/plugins/pluginRuntimeProtocol';
import { createReviewService } from '../src/portal/reviewService';
import { createUpdateChecker } from '../src/portal/updateChecker';
import { createWebmMetadataHandler } from '../src/portal/webmMetadataProtocol';
import { liveStorageRepository } from '../src/storage/browserRepository';
import { parseImport, type BackupPluginEntry } from '../src/storage/transfer';

async function replaceBackedUpPlugins(
  plugins: readonly BackupPluginEntry[],
  enqueue: ReturnType<typeof createPluginStorageQueue>,
) {
  const local = browser.storage.local as typeof browser.storage.local & { getKeys?: () => Promise<string[]> };
  const allKeys = await listStorageKeys(local);
  const managedIds = new Set<string>();
  for (const key of allKeys) {
    if (key.startsWith(PLUGIN_DRAFT_PREFIX)) managedIds.add(key.slice(PLUGIN_DRAFT_PREFIX.length));
    else if (key.startsWith(PLUGIN_SETTINGS_PREFIX)) managedIds.add(key.slice(PLUGIN_SETTINGS_PREFIX.length));
    else if (key.startsWith(PLUGIN_DATA_PREFIX)) managedIds.add(key.slice(PLUGIN_DATA_PREFIX.length));
    else if (key.startsWith(PLUGIN_ASSET_PREFIX)) {
      const rest = key.slice(PLUGIN_ASSET_PREFIX.length);
      managedIds.add(rest.split('.')[0]!);
    }
  }
  const incomingIds = new Set(plugins.map((entry) => entry.draft.id));
  const allIds = new Set([...managedIds, ...incomingIds]);

  await Promise.all([...allIds].map((id) => enqueue(id, async () => {
    const entry = plugins.find((item) => item.draft.id === id);
    const currentKeys = await listStorageKeys(local);
    const keysToRemove = currentKeys.filter((key) =>
      key === PLUGIN_DRAFT_PREFIX + id
      || key === PLUGIN_SETTINGS_PREFIX + id
      || key === PLUGIN_DATA_PREFIX + id
      || key === PLUGIN_ASSET_PREFIX + id
      || key.startsWith(PLUGIN_ASSET_PREFIX + id + '.'));
    if (keysToRemove.length) await local.remove(keysToRemove);
    if (id === 'daily-goal' && !entry) await local.remove(GOAL_PROGRESS_KEY);
    if (entry) {
      await local.set({
        [PLUGIN_DRAFT_PREFIX + id]: {
          ...entry.draft,
          ...(entry.reviewPermissions ? { reviewPermissions: true as const } : {}),
          revision: crypto.randomUUID(),
        },
        ...(entry.settings ? { [PLUGIN_SETTINGS_PREFIX + id]: entry.settings } : {}),
      });
    }
  })));
}

export default defineBackground(() => {
  const live = createReviewService(liveStorageRepository);
  const welcome = createWelcomeService(browser.storage.local);
  const checkUpdates = createUpdateChecker(browser.storage.local, readExtensionVersion);
  const pluginQueue = createPluginStorageQueue();
  const writePluginDraft = createPluginDraftWriter(browser.storage.local, pluginQueue);
  const handlePluginRuntime = createPluginRuntimeHandler(browser.storage.local, fetch, { enqueue: pluginQueue, verifyDraftExists: true });
  const probeWebmMetadata = createWebmMetadataHandler(fetch);

  browser.runtime.onInstalled?.addListener((details) => {
    void welcome.handleInstalled({
      reason: details.reason,
      previousVersion: details.previousVersion,
    });
  });

  const route = createBackgroundRouter({
    runtimeId: browser.runtime.id,
    live: {
      ...live,
      async importBackup(text: string) {
        const parsed = parseImport(text);
        const result = await live.importBackup(text);
        if (result.ok && parsed.ok && !parsed.value.historyOnly && parsed.value.plugins !== undefined) {
          await replaceBackedUpPlugins(parsed.value.plugins, pluginQueue);
        }
        return result;
      },
      async clearHistory() {
        const result = await live.clearHistory();
        if (result.ok) await browser.storage.local.remove(GOAL_PROGRESS_KEY);
        return result;
      },
    },
    checkUpdates,
    handleWelcome: (command) => (command.type === 'dismiss' ? welcome.dismiss() : welcome.getStatus())
      .catch(() => ({ ok: false, error: 'storage' })),
    writePluginDraft,
    handlePluginRuntime,
    probeWebmMetadata,
  });

  browser.runtime.onMessage.addListener((message, sender) => route(message, sender));
});
