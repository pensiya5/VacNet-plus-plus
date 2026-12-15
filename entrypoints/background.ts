import { browser } from 'wxt/browser';
import { createWelcomeService } from '../src/domain/welcomeTrigger';
import { createBackgroundRouter } from '../src/portal/backgroundRouter';
import { readExtensionVersion } from '../src/portal/browserReview';
import { createPluginDraftWriter } from '../src/portal/plugins/pluginDrafts';
import { createPluginRuntimeHandler } from '../src/portal/plugins/pluginRuntimeProtocol';
import { createReviewService } from '../src/portal/reviewService';
import { createUpdateChecker } from '../src/portal/updateChecker';
import { createWebmMetadataHandler } from '../src/portal/webmMetadataProtocol';
import { liveStorageRepository } from '../src/storage/browserRepository';

export default defineBackground(() => {
  const live = createReviewService(liveStorageRepository);
  const welcome = createWelcomeService(browser.storage.local);
  const checkUpdates = createUpdateChecker(browser.storage.local, readExtensionVersion);
  const writePluginDraft = !import.meta.env.FIREFOX ? createPluginDraftWriter(browser.storage.local) : undefined;
  const handlePluginRuntime = !import.meta.env.FIREFOX ? createPluginRuntimeHandler(browser.storage.local) : undefined;
  const probeWebmMetadata = createWebmMetadataHandler(fetch);

  browser.runtime.onInstalled?.addListener((details) => {
    void welcome.handleInstalled({
      reason: details.reason,
      previousVersion: details.previousVersion,
    });
  });

  const route = createBackgroundRouter({
    runtimeId: browser.runtime.id,
    live,
    checkUpdates,
    handleWelcome: (command) => (command.type === 'dismiss' ? welcome.dismiss() : welcome.getStatus())
      .catch(() => ({ ok: false, error: 'storage' })),
    writePluginDraft,
    handlePluginRuntime,
    probeWebmMetadata,
  });

  browser.runtime.onMessage.addListener((message, sender) => route(message, sender));
});
