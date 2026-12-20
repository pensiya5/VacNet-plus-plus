import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const CATEGORIES = {
  magnifier: 'player',
  'hold-slow-motion': 'player',
  'mouse-control': 'player',
  'custom-hotkeys': 'player',
  'auto-slow-mo': 'player',
  'review-timer': 'player',
  'sound-booster': 'audio',
  'sound-pack': 'audio',
  'custom-background': 'look',
  'streamer-mode': 'look',
  'video-filters': 'look',
  'daily-goal': 'stats',
  'session-insights': 'stats',
};

const ICONS = {
  magnifier: '🔍',
  'hold-slow-motion': '🐢',
  'mouse-control': '🖱️',
  'sound-booster': '🔊',
  'custom-hotkeys': '🎹',
  'streamer-mode': '🎥',
  'custom-background': '🖼️',
  'sound-pack': '🎵',
  'daily-goal': '🔥',
  'review-timer': '⏱️',
  'video-filters': '🎨',
  'auto-slow-mo': '🎬',
  'session-insights': '📈',
};

if (!process.argv[2]) throw Error('Provide the separate plugin repository directory.');
const root = resolve(process.argv[2]);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});
const { storePackages } = await import('../src/portal/plugins/storePackages.ts');
const { exportPackage } = await import('../src/portal/plugins/pluginDrafts.ts');
const packages = storePackages('en');
await mkdir(join(root, 'packages'), { recursive: true });
const catalogEntries = [];
for (const item of packages) {
  const payload = exportPackage(item) + '\n';
  await writeFile(join(root, 'packages', item.id + '.vacplugin'), payload);
  const sha256 = createHash('sha256').update(payload, 'utf8').digest('hex');
  catalogEntries.push({
    id: item.id,
    name: item.name,
    version: item.version,
    author: item.author,
    description: item.description,
    category: CATEGORIES[item.id] ?? 'player',
    icon: ICONS[item.id] ?? '🧩',
    sha256,
  });
}
await writeFile(join(root, 'catalog.json'), JSON.stringify({
  version: 1,
  packages: catalogEntries,
}, null, 2) + '\n');
console.log('Exported', packages.length, 'plugins.');
