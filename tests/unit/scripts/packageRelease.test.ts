// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { afterEach, expect, it } from 'vitest';
import { chromeStore, firefoxStore } from '../../../src/storeLinks';
import {
  crc32,
  createZipBuffer,
  formatSha256Sums,
  packageReleaseTargets,
  REQUIRED_ICONS,
  REQUIRED_LICENSES,
  REQUIRED_LOCALES,
  sha256Hex,
  verifyBuildDir,
  type ReleaseTarget,
} from '../../../scripts/release-lib.mjs';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

async function makeTempDir() {
  const dir = await mkdtemp(path.join(tmpdir(), 'vacnet-release-test-'));
  tempDirs.push(dir);
  return dir;
}

function parseZip(buffer: Buffer) {
  const eocdOffset = buffer.length - 22;
  expect(buffer.readUInt32LE(eocdOffset)).toBe(0x06054b50);
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  expect(cdOffset + cdSize).toBe(eocdOffset);

  const parsed: Array<{
    name: string;
    method: number;
    flags: number;
    externalAttr: number;
    crc: number;
    data: Buffer;
  }> = [];

  let cursor = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    expect(buffer.readUInt32LE(cursor)).toBe(0x02014b50);
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const crc = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const externalAttr = buffer.readUInt32LE(cursor + 38);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');

    expect(buffer.readUInt32LE(localOffset)).toBe(0x04034b50);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const payload = buffer.subarray(dataStart, dataStart + compressedSize);
    const data = method === 8 ? inflateRawSync(payload) : payload;
    expect(data.length).toBe(uncompressedSize);
    expect(crc32(data)).toBe(crc);

    parsed.push({ name, method, flags, externalAttr, crc, data });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  expect(cursor).toBe(eocdOffset);
  return parsed;
}

function makeManifest(target: ReleaseTarget): Record<string, unknown> {
  const base: Record<string, unknown> = {
    manifest_version: 3,
    name: '__MSG_extensionName__',
    description: '__MSG_extensionDescription__',
    default_locale: 'en',
    version: '5.0.0.2',
    permissions: ['storage'],
    host_permissions: ['https://replay-video.valve.net/*'],
    content_scripts: [
      {
        matches: ['https://www.counter-strike.net/vacnet/clips*'],
        js: ['content-scripts/clip-loop.js'],
        world: 'MAIN',
        run_at: 'document_start',
      },
      {
        matches: ['https://www.counter-strike.net/vacnet/clips*', 'https://www.counter-strike.net/vacnet/view?s=*'],
        js: ['content-scripts/live-review.js'],
      },
      {
        matches: [
          'https://www.counter-strike.net/vacnet',
          'https://www.counter-strike.net/vacnet/',
          'https://www.counter-strike.net/vacnet/createinvite*',
        ],
        js: ['content-scripts/portal-pages.js'],
      },
    ],
  };
  if (target === 'chrome') {
    return {
      ...base,
      background: { service_worker: 'background.js' },
      content_security_policy: { sandbox: "sandbox allow-scripts; default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src 'none'; base-uri 'none'; form-action 'none'; worker-src 'none';" },
      sandbox: { pages: ['plugin-sandbox.html'] },
      web_accessible_resources: [
        {
          resources: ['plugin-sandbox.html', 'chunks/plugin-sandbox-*.js'],
          matches: ['https://www.counter-strike.net/*'],
        },
      ],
    };
  }
  return {
    ...base,
    background: { scripts: ['background.js'] },
    content_security_policy: { extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" },
    browser_specific_settings: {
      gecko: {
        id: '@vacnet-rewrite.pensiya5',
        strict_min_version: '142.0',
        data_collection_permissions: { required: ['none'] },
      },
    },
  };
}

async function createSyntheticBuild(target: ReleaseTarget, dir: string) {
  await mkdir(dir, { recursive: true });
  const write = async (rel: string, content: string | Uint8Array) => {
    const dest = path.join(dir, rel);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, content);
  };

  await write('manifest.json', JSON.stringify(makeManifest(target)));
  if (target === 'firefox') await write('licenses/quickjs.txt', 'MIT');
  await write('background.js', 'console.log("bg");\n');
  await write('content-scripts/clip-loop.js', 'console.log("loop");\n');
  await write('content-scripts/live-review.js', 'console.log("content");\n');
  await write('content-scripts/portal-pages.js', 'console.log("portal");\n');
  await write('LICENSE', '                    GNU GENERAL PUBLIC LICENSE\n                       Version 3, 29 June 2007\n');
  await write('NOTICE.md', '# Notices\n\nSPDX-License-Identifier: GPL-3.0-only\n');
  for (const license of REQUIRED_LICENSES) await write(license, 'License fixture\n');
  for (const icon of REQUIRED_ICONS) {
    await write(icon, Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]));
  }
  for (const locale of REQUIRED_LOCALES) {
    await write(
      `_locales/${locale}/messages.json`,
      JSON.stringify({
        extensionName: { message: `VacNet++ (${locale})` },
        extensionDescription: { message: `Description (${locale})` },
      }),
    );
  }
  if (target === 'chrome') {
    await write('plugin-sandbox.html', '<!doctype html><script type="module" src="/chunks/plugin-sandbox-test.js"></script>');
    await write('chunks/plugin-sandbox-test.js', 'console.log("sandbox");\n');
  }
}

it('creates deterministic UTF-8 PKZIP buffers with valid headers and rejects unsafe names', () => {
  const repeated = Buffer.from('VacNet++ reproducible archive payload\n'.repeat(20), 'utf8');
  const tiny = Buffer.from([1, 2, 3]);
  const a = createZipBuffer([
    { name: 'z/второй-файл.txt', data: repeated },
    { name: 'a/tiny.bin', data: tiny },
  ]);
  const b = createZipBuffer([
    { name: 'a/tiny.bin', data: tiny },
    { name: 'z/второй-файл.txt', data: repeated },
  ]);

  expect(a.equals(b)).toBe(true);
  const parsed = parseZip(a);
  expect(parsed.map((entry) => entry.name)).toEqual(['a/tiny.bin', 'z/второй-файл.txt']);
  expect(parsed[0]!.method).toBe(0);
  expect(parsed[0]!.data.equals(tiny)).toBe(true);
  expect(parsed[1]!.method).toBe(8);
  expect(parsed[1]!.data.equals(repeated)).toBe(true);
  for (const entry of parsed) {
    expect(entry.flags & 0x0800).toBe(0x0800);
    expect(entry.externalAttr).toBe((0o100644 << 16) >>> 0);
  }

  expect(() => createZipBuffer([{ name: '../escape.txt', data: tiny }])).toThrow();
  expect(() => createZipBuffer([{ name: 'bad\\slash.txt', data: tiny }])).toThrow();
  expect(() => createZipBuffer([{ name: 'dup.txt', data: tiny }, { name: 'dup.txt', data: tiny }])).toThrow();
});

it('validates Chrome and Firefox MV3 builds and catches manifest/asset violations', async () => {
  const base = await makeTempDir();
  const chromeDir = path.join(base, 'chrome');
  const firefoxDir = path.join(base, 'firefox');
  await createSyntheticBuild('chrome', chromeDir);
  await createSyntheticBuild('firefox', firefoxDir);

  expect((await verifyBuildDir('chrome', chromeDir)).ok).toBe(true);
  expect((await verifyBuildDir('firefox', firefoxDir)).ok).toBe(true);

  const cases: Array<{ target: ReleaseTarget; mutate: (dir: string) => Promise<void>; expected: RegExp }> = [
    {
      target: 'chrome',
      mutate: (dir) => rm(path.join(dir, 'LICENSE')),
      expected: /Missing required file: LICENSE/,
    },
    {
      target: 'chrome',
      mutate: (dir) => rm(path.join(dir, 'NOTICE.md')),
      expected: /Missing required file: NOTICE\.md/,
    },
    {
      target: 'chrome',
      mutate: (dir) => writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ ...makeManifest('chrome'), permissions: ['storage', 'tabs'] })),
      expected: /manifest\.permissions/,
    },
    {
      target: 'chrome',
      mutate: (dir) => writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ ...makeManifest('chrome'), host_permissions: ['https://*/*'] })),
      expected: /manifest\.host_permissions/,
    },
    {
      target: 'chrome',
      mutate: (dir) => writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ ...makeManifest('chrome'), host_permissions: [] })),
      expected: /manifest\.host_permissions/,
    },
    {
      target: 'chrome',
      mutate: (dir) => writeFile(path.join(dir, 'content-scripts', 'live-review.css'), 'body {}'),
      expected: /content-scripts\/live-review\.css/,
    },
    {
      target: 'chrome',
      mutate: (dir) => writeFile(path.join(dir, 'content-scripts', 'portal-pages.css'), 'body {}'),
      expected: /content-scripts\/portal-pages\.css/,
    },
    {
      target: 'chrome',
      mutate: (dir) => writeFile(path.join(dir, 'manifest.json'), JSON.stringify({
        ...makeManifest('chrome'), content_security_policy: {},
      })),
      expected: /sandbox CSP/,
    },
    {
      target: 'chrome',
      mutate: (dir) => writeFile(path.join(dir, 'licenses', 'quickjs.txt'), 'MIT'),
      expected: /Chrome build must exclude licenses\/quickjs\.txt/,
    },
    {
      target: 'firefox',
      mutate: (dir) => rm(path.join(dir, 'licenses/preact.txt')),
      expected: /preact\.txt/,
    },
    {
      target: 'chrome',
      mutate: (dir) => rm(path.join(dir, 'plugin-sandbox.html')),
      expected: /plugin-sandbox\.html/,
    },
    {
      target: 'chrome',
      mutate: (dir) => rm(path.join(dir, '_locales', 'ru', 'messages.json')),
      expected: /_locales\/ru\/messages\.json/,
    },
    {
      target: 'chrome',
      mutate: (dir) => writeFile(path.join(dir, 'content-scripts', 'live-review.js.map'), '{}'),
      expected: /source map/i,
    },
    {
      target: 'chrome',
      mutate: async (dir) => {
        await writeFile(path.join(dir, 'chunks', 'shared-unexposed.js'), 'export const x = 1;\n');
        await writeFile(path.join(dir, 'chunks', 'plugin-sandbox-test.js'), 'import "./shared-unexposed.js";\n');
      },
      expected: /non-exposed chunk: chunks\/shared-unexposed\.js/,
    },
    {
      target: 'firefox',
      mutate: dir => writeFile(path.join(dir, 'manifest.json'), JSON.stringify({
        ...makeManifest('firefox'), content_security_policy: { extension_pages: "script-src 'self' 'unsafe-eval'" },
      })),
      expected: /Firefox extension CSP/,
    },
    {
      target: 'firefox',
      mutate: (dir) => writeFile(path.join(dir, 'plugin-sandbox.html'), '<html></html>'),
      expected: /Firefox build must exclude plugin-sandbox\.html/,
    },
    {
      target: 'firefox',
      mutate: (dir) => writeFile(
        path.join(dir, 'manifest.json'),
        JSON.stringify({
          ...makeManifest('firefox'),
          web_accessible_resources: [{ resources: ['plugin-sandbox.html'], matches: ['https://www.counter-strike.net/*'] }],
        }),
      ),
      expected: /web_accessible_resources/,
    },
    {
      target: 'chrome',
      mutate: (dir) => writeFile(
        path.join(dir, 'manifest.json'),
        JSON.stringify({
          ...makeManifest('chrome'),
          browser_specific_settings: { gecko: { id: '@vacnet-rewrite.pensiya5' } },
        }),
      ),
      expected: /browser_specific_settings/,
    },
    {
      target: 'firefox',
      mutate: (dir) => writeFile(
        path.join(dir, 'manifest.json'),
        JSON.stringify({
          ...makeManifest('firefox'),
          browser_specific_settings: { gecko: { id: '@vacnet-rewrite.pensiya5' } },
        }),
      ),
      expected: /data_collection_permissions/,
    },
    {
      target: 'firefox',
      mutate: (dir) => writeFile(
        path.join(dir, 'manifest.json'),
        JSON.stringify({
          ...makeManifest('firefox'),
          browser_specific_settings: {
            gecko: {
              id: '@vacnet-rewrite.pensiya5',
              data_collection_permissions: { required: ['none'] },
            },
          },
        }),
      ),
      expected: /strict_min_version/,
    },
  ];

  for (const testCase of cases) {
    const dir = await makeTempDir();
    await createSyntheticBuild(testCase.target, dir);
    await testCase.mutate(dir);
    const result = await verifyBuildDir(testCase.target, dir);
    expect(result.ok).toBe(false);
    expect(result.errors.some((err) => testCase.expected.test(err))).toBe(true);
  }
});

it('packages verified targets, writes SHA256SUMS.txt, and preserves unrelated release files', async () => {
  const root = await makeTempDir();
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'vacnet-rewrite', version: '5.0.0-alpha.2' }));
  await createSyntheticBuild('chrome', path.join(root, '.output', 'chrome-mv3'));
  await createSyntheticBuild('firefox', path.join(root, '.output', 'firefox-mv3'));

  const outDir = path.join(root, '.output', 'releases');
  await mkdir(outDir, { recursive: true });
  const unrelatedPath = path.join(outDir, 'vacnet-plus-plus-older.zip');
  await writeFile(unrelatedPath, 'preserve-me');

  // Verify-only checks builds without creating release artifacts.
  const verifyResult = await packageReleaseTargets({ rootDir: root, verifyOnly: true });
  expect(verifyResult.archives).toEqual([]);
  await expect(packageReleaseTargets({ rootDir: root, version: '5.0.1', verifyOnly: true }))
    .rejects.toThrow(/manifest version 5\.0\.0\.2 does not match package version 5\.0\.1/);
  await expect(stat(path.join(outDir, 'SHA256SUMS.txt'))).rejects.toThrow();
  const notesFile = 'release-5.0.0-alpha.2.md';
  const notesPath = path.join(outDir, notesFile);
  await expect(stat(notesPath)).rejects.toThrow();

  // Package both targets together.
  const packed = await packageReleaseTargets({ rootDir: root });
  expect(packed.archives.map((a) => a.filename)).toEqual([
    'vacnet-plus-plus-5.0.0-alpha.2-chrome.zip',
    'vacnet-plus-plus-5.0.0-alpha.2-firefox.zip',
  ]);
  expect(await readFile(unrelatedPath, 'utf8')).toBe('preserve-me');
  const notes = await readFile(notesPath, 'utf8');
  expect(notes).toContain(`[Chrome Web Store](${chromeStore.url})`);
  expect(notes).toContain(`[Firefox Add-ons](${firefoxStore.url})`);

  const chromeZipBytes = await readFile(path.join(outDir, 'vacnet-plus-plus-5.0.0-alpha.2-chrome.zip'));
  const firefoxZipBytes = await readFile(path.join(outDir, 'vacnet-plus-plus-5.0.0-alpha.2-firefox.zip'));
  expect(parseZip(chromeZipBytes).some((e) => e.name === 'plugin-sandbox.html')).toBe(true);
  expect(parseZip(firefoxZipBytes).some((e) => e.name === 'plugin-sandbox.html')).toBe(false);

  const expectedSums = formatSha256Sums([
    { filename: 'vacnet-plus-plus-5.0.0-alpha.2-firefox.zip', sha256: sha256Hex(firefoxZipBytes) },
    { filename: 'vacnet-plus-plus-5.0.0-alpha.2-chrome.zip', sha256: sha256Hex(chromeZipBytes) },
  ]);
  expect(await readFile(path.join(outDir, 'SHA256SUMS.txt'), 'utf8')).toBe(expectedSums);

  // Re-packaging a single target keeps both checksums for the current version in SHA256SUMS.txt.
  await mkdir(path.join(root, 'docs'));
  const draft = `Release details\n\n[Chrome Web Store](${chromeStore.url})`;
  await writeFile(path.join(root, 'docs', notesFile), draft);
  const chromeOnly = await packageReleaseTargets({ rootDir: root, targets: ['chrome'] });
  expect(chromeOnly.archives).toHaveLength(1);
  expect(await readFile(notesPath, 'utf8')).toBe(`${draft}\n\n[Firefox Add-ons](${firefoxStore.url})\n`);
  expect(await readFile(path.join(outDir, 'SHA256SUMS.txt'), 'utf8')).toBe(expectedSums);

  // Failing verification leaves no partial archives behind when targeting a broken build.
  await rm(path.join(root, '.output', 'firefox-mv3', 'NOTICE.md'));
  await expect(packageReleaseTargets({ rootDir: root, outDir: path.join(root, '.output', 'clean-releases') })).rejects.toThrow(/NOTICE\.md/);
  await expect(stat(path.join(root, '.output', 'clean-releases'))).rejects.toThrow();
});
