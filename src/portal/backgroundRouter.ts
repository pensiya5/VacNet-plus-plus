import { failure, type Result } from '../domain/result';
import type { StorageState } from '../storage/schema';
import { isLiveReviewUrl, isPortalPageUrl, isSharedViewUrl } from './liveScope';
import { fetchStoreFile, storeRequest } from './plugins/storeProtocol';
import { parsePluginDraftRequest } from './plugins/pluginDrafts';
import { parsePluginRuntimeRequest } from './plugins/pluginRuntimeProtocol';
import { parseLiveRequest } from './reviewProtocol';
import type { createReviewService } from './reviewService';
import { parseUpdateCheckRequest } from './updateChecker';
import { parseWebmMetadataRequest } from './webmMetadataProtocol';
import { parseWelcomeRequest, type WelcomeCommand } from './welcomeProtocol';

export interface BackgroundSender {
  id?: string;
  frameId?: number;
  url?: string;
}

export interface BackgroundRouterDeps {
  runtimeId: string;
  live: ReturnType<typeof createReviewService>;
  checkUpdates: (command: NonNullable<ReturnType<typeof parseUpdateCheckRequest>>) => Promise<unknown>;
  handleWelcome?: (command: WelcomeCommand) => Promise<unknown>;
  writePluginDraft?: (command: NonNullable<ReturnType<typeof parsePluginDraftRequest>>) => Promise<unknown>;
  handlePluginRuntime?: (command: NonNullable<ReturnType<typeof parsePluginRuntimeRequest>>) => Promise<unknown>;
  probeWebmMetadata?: (command: NonNullable<ReturnType<typeof parseWebmMetadataRequest>>) => Promise<unknown>;
}

export function createBackgroundRouter({
  runtimeId,
  live,
  checkUpdates,
  handleWelcome,
  writePluginDraft,
  handlePluginRuntime,
  probeWebmMetadata,
}: BackgroundRouterDeps) {
  return (message: unknown, sender: BackgroundSender): Promise<unknown> | undefined => {
    if (sender.id !== runtimeId || sender.frameId !== 0) return;

    if (isPortalPageUrl(sender.url)) {
      const request = parseLiveRequest(message);
      if (!request) return;
      if (request.type === 'load-state') {
        return live.loadState().then((state) => (state.ok ? state : failure('storage'))).catch(() => failure('storage'));
      }
      if (request.type === 'update-settings'
        && request.patch.reviewAppearance !== undefined
        && Object.keys(request.patch).every((key) => key === 'reviewAppearance')) {
        return live.updateSettings({ reviewAppearance: request.patch.reviewAppearance }).catch(() => failure('storage'));
      }
      return;
    }

    if (!isLiveReviewUrl(sender.url)) return;

    const updateCommand = parseUpdateCheckRequest(message);
    if (updateCommand) return checkUpdates(updateCommand);

    if (handleWelcome) {
      const welcomeCommand = parseWelcomeRequest(message);
      if (welcomeCommand) return handleWelcome(welcomeCommand);
    }

    if (writePluginDraft) {
      const storeUrl = storeRequest(message);
      if (storeUrl) return fetchStoreFile(storeUrl);
      const command = parsePluginDraftRequest(message);
      if (command) return writePluginDraft(command);
    }

    if (handlePluginRuntime) {
      const runtimeCommand = parsePluginRuntimeRequest(message);
      if (runtimeCommand) return handlePluginRuntime(runtimeCommand);
    }

    if (probeWebmMetadata) {
      const webmCommand = parseWebmMetadataRequest(message);
      if (webmCommand) return probeWebmMetadata(webmCommand);
    }

    const request = parseLiveRequest(message);
    if (!request) return;
    if (request.type === 'record-observed' && isSharedViewUrl(sender.url)) return;

    const dispatch = async (): Promise<Result<StorageState, string>> => {
      switch (request.type) {
        case 'load-state': {
          const state = await live.loadState();
          return state.ok ? state : failure('storage');
        }
        case 'record-observed': return live.recordObservedReview(request.observation);
        case 'save-preset': return live.savePreset(request.preset, request.expected);
        case 'delete-preset': return live.deletePreset(request.expected);
        case 'update-settings': return live.updateSettings(request.patch);
        case 'import-backup': return live.importBackup(request.text);
        case 'merge-history': return live.mergeHistory(request.text);
        case 'clear-history': return live.clearHistory();
      }
    };

    return dispatch().catch(() => failure('storage'));
  };
}
