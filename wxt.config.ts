import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { resolve } from 'node:path';
import preact from '@preact/preset-vite';
import { defineConfig } from 'wxt';

export default defineConfig({
  manifestVersion: 3,
  manifest: ({ browser }) => ({
    name: '__MSG_extensionName__',
    description: '__MSG_extensionDescription__',
    default_locale: 'en',
    permissions: ['storage'],
    host_permissions: ['https://replay-video.valve.net/*'],
    action: {
      default_title: 'VacNet++',
      default_icon: { 16: 'icons/16.png', 24: 'icons/24.png', 32: 'icons/32.png' },
    },
    ...(browser !== 'firefox' ? {
      // Only local plugin source needs evaluation, inside the opaque-origin sandbox.
      content_security_policy: {
        sandbox: "sandbox allow-scripts; default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src 'none'; base-uri 'none'; form-action 'none'; worker-src 'none';",
      },
      web_accessible_resources: [
        {
          resources: ['plugin-sandbox.html', 'chunks/plugin-sandbox-*.js'],
          matches: ['https://www.counter-strike.net/*'],
        },
      ],
    } : {
      content_security_policy: { extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" },
    }),
    browser_specific_settings: {
      gecko: {
        id: '@vacnet-rewrite.pensiya5',
        data_collection_permissions: { required: ['none'] },
      },
    },
  }),
  vite: ({ browser }) => ({
    // Compile the same port protocol for the Firefox guest without exposing extension globals.
    define: browser === 'firefox' ? {
      __VACNET_GUEST__: JSON.stringify(stripTypeScriptTypes(
        readFileSync(resolve('src/portal/plugins/sandboxRuntime.ts'), 'utf8'),
      ).replace('export function connectSandbox', 'function connectSandbox')),
    } : {},
    plugins: [
      preact(),
      {
        name: 'vacnet-omit-manual-content-css',
        enforce: 'post' as const,
        generateBundle(_options, bundle) {
          // Content scripts inject styles via ?inline into Shadow DOM and document.head.
          delete bundle['content-scripts/live-review.css'];
          delete bundle['content-scripts/portal-pages.css'];
        },
      },
    ],
  }),
  hooks: {
    'build:publicAssets': (wxt, files) => {
      files.push(
        { absoluteSrc: resolve(wxt.config.root, 'LICENSE'), relativeDest: 'LICENSE' },
        { absoluteSrc: resolve(wxt.config.root, 'NOTICE.md'), relativeDest: 'NOTICE.md' },
      );
    },
  },
});
