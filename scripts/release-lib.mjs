import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import zlib, { deflateRawSync } from 'node:zlib';
import { chromeStore, firefoxStore } from '../src/storeLinks.ts';

export const REQUIRED_LOCALES = ['de', 'en', 'es', 'pt_BR', 'ru', 'zh_CN'];
export const REQUIRED_LICENSES = ['liquid-glass-react', 'preact', 'preact-signals', 'videojs', 'Apache-2.0']
  .map((name) => `licenses/${name}.txt`);
export const REQUIRED_ICONS = [
  'icons/16.png',
  'icons/24.png',
  'icons/32.png',
  'icons/48.png',
  'icons/128.png',
];

const EXPECTED_CONTENT_SCRIPTS = [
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
];
const EXPECTED_GECKO_ID = '@vacnet-rewrite.pensiya5';
const EXPECTED_GECKO_MIN_VERSION = '142.0';
const EXPECTED_SANDBOX_MATCHES = ['https://www.counter-strike.net/*'];
export const EXPECTED_HOST_PERMISSIONS = ['https://replay-video.valve.net/*'];

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
    }
    table[i] = c;
  }
  return table;
})();

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sameStringArray(actual, expected) {
  return Array.isArray(actual)
    && actual.length === expected.length
    && actual.every((item, index) => item === expected[index]);
}

function compareCodepoints(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Compute unsigned IEEE 802.3 CRC-32 checksum.
 * @param {Uint8Array} data
 * @returns {number}
 */
export function crc32(data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (typeof zlib.crc32 === 'function') {
    return zlib.crc32(buf) >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = (CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function normalizeZipEntryName(name) {
  if (typeof name !== 'string' || name.length === 0) {
    throw new Error('ZIP entry name must be a non-empty string.');
  }
  if (name.includes('\\')) {
    throw new Error(`ZIP entry name must use forward slashes: ${name}`);
  }
  if (name.startsWith('/') || name.endsWith('/')) {
    throw new Error(`ZIP entry name must be relative without leading/trailing slashes: ${name}`);
  }
  const segments = name.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new Error(`ZIP entry name contains invalid path segment: ${name}`);
  }
  return name;
}

/**
 * Build a deterministic PKZIP archive buffer with normalized POSIX UTF-8 entry names.
 * @param {Array<{ name: string; data: Uint8Array }>} entries
 * @returns {Buffer}
 */
export function createZipBuffer(entries) {
  const seen = new Set();
  const normalized = entries.map((entry) => {
    const name = normalizeZipEntryName(entry.name);
    if (seen.has(name)) {
      throw new Error(`Duplicate ZIP entry name: ${name}`);
    }
    seen.add(name);
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    return { name, data };
  });
  normalized.sort((a, b) => compareCodepoints(a.name, b.name));

  // Fixed DOS timestamp (1980-01-01 00:00:00) ensures reproducible ZIP digests.
  const versionMadeBy = 0x0314;
  const versionNeeded = 20;
  const flags = 0x0800; // UTF-8 filename encoding
  const dosTime = 0x0000;
  const dosDate = 0x0021;
  const externalAttr = (0o100644 << 16) >>> 0;

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of normalized) {
    const nameBytes = Buffer.from(entry.name, 'utf8');
    const checksum = crc32(entry.data);
    const compressed = deflateRawSync(entry.data, { level: 9 });
    const useDeflate = compressed.length < entry.data.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? compressed : entry.data;

    const localHeader = Buffer.alloc(30 + nameBytes.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(versionNeeded, 4);
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum >>> 0, 14);
    localHeader.writeUInt32LE(payload.length >>> 0, 18);
    localHeader.writeUInt32LE(entry.data.length >>> 0, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBytes.copy(localHeader, 30);

    const centralHeader = Buffer.alloc(46 + nameBytes.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(versionMadeBy, 4);
    centralHeader.writeUInt16LE(versionNeeded, 6);
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum >>> 0, 16);
    centralHeader.writeUInt32LE(payload.length >>> 0, 20);
    centralHeader.writeUInt32LE(entry.data.length >>> 0, 24);
    centralHeader.writeUInt16LE(nameBytes.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(externalAttr >>> 0, 38);
    centralHeader.writeUInt32LE(offset >>> 0, 42);
    nameBytes.copy(centralHeader, 46);

    localParts.push(localHeader, payload);
    centralParts.push(centralHeader);
    offset += localHeader.length + payload.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(normalized.length, 8);
  eocd.writeUInt16LE(normalized.length, 10);
  eocd.writeUInt32LE(centralDirectory.length >>> 0, 12);
  eocd.writeUInt32LE(offset >>> 0, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirectory, eocd]);
}

/**
 * Recursively list regular files under rootDir with sorted POSIX-relative paths.
 * @param {string} rootDir
 * @returns {Promise<string[]>}
 */
export async function listFilesRecursive(rootDir) {
  const results = [];

  async function walk(currentDir, prefix) {
    const entries = await readdir(currentDir, { withFileTypes: true });
    entries.sort((a, b) => compareCodepoints(a.name, b.name));
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) {
        throw new Error(`Symbolic links are not allowed in build output: ${relPath}`);
      }
      if (entry.isDirectory()) {
        await walk(fullPath, relPath);
      } else if (entry.isFile()) {
        results.push(relPath);
      } else {
        const info = await lstat(fullPath);
        if (info.isSymbolicLink()) {
          throw new Error(`Symbolic links are not allowed in build output: ${relPath}`);
        }
        if (info.isFile()) {
          results.push(relPath);
        }
      }
    }
  }

  await walk(rootDir, '');
  results.sort(compareCodepoints);
  return results;
}

/**
 * Compute lowercase SHA-256 hex digest.
 * @param {Uint8Array | string} data
 * @returns {string}
 */
export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * Format SHA256SUMS.txt lines sorted by filename in standard GNU two-space format.
 * @param {Array<{ filename: string; sha256: string }>} entries
 * @returns {string}
 */
export function formatSha256Sums(entries) {
  return [...entries]
    .sort((a, b) => compareCodepoints(a.filename, b.filename))
    .map((entry) => `${entry.sha256}  ${entry.filename}\n`)
    .join('');
}

async function checkNonEmptyFile(buildDir, relPath, fileSet, errors) {
  if (!fileSet.has(relPath)) {
    errors.push(`Missing required file: ${relPath}`);
    return undefined;
  }
  const fullPath = path.join(buildDir, relPath);
  const info = await stat(fullPath);
  if (info.size === 0) {
    errors.push(`Required file is empty: ${relPath}`);
    return undefined;
  }
  return fullPath;
}

function validateManifestCommon(manifest, errors) {
  if (manifest.manifest_version !== 3) {
    errors.push(`manifest_version must be 3 (got ${String(manifest.manifest_version)})`);
  }
  if (typeof manifest.version !== 'string' || !/^\d+(\.\d+){0,3}$/.test(manifest.version)) {
    errors.push(`manifest.version is invalid: ${String(manifest.version)}`);
  }
  if (manifest.default_locale !== 'en') {
    errors.push(`manifest.default_locale must be "en" (got ${String(manifest.default_locale)})`);
  }
  if (manifest.name !== '__MSG_extensionName__') {
    errors.push(`manifest.name must be "__MSG_extensionName__" (got ${String(manifest.name)})`);
  }
  if (manifest.description !== '__MSG_extensionDescription__') {
    errors.push(`manifest.description must be "__MSG_extensionDescription__" (got ${String(manifest.description)})`);
  }
  if (!sameStringArray(manifest.permissions, ['storage'])) {
    errors.push(`manifest.permissions must be strictly ["storage"] (got ${JSON.stringify(manifest.permissions)})`);
  }
  if (!sameStringArray(manifest.host_permissions, EXPECTED_HOST_PERMISSIONS)) {
    errors.push(`manifest.host_permissions must be strictly ${JSON.stringify(EXPECTED_HOST_PERMISSIONS)} (got ${JSON.stringify(manifest.host_permissions)})`);
  }
  if (!Array.isArray(manifest.content_scripts) || manifest.content_scripts.length !== EXPECTED_CONTENT_SCRIPTS.length) {
    errors.push(`manifest.content_scripts must contain exactly ${EXPECTED_CONTENT_SCRIPTS.length} content script entries`);
    return;
  }
  for (const expected of EXPECTED_CONTENT_SCRIPTS) {
    const matched = manifest.content_scripts.find((entry) =>
      isRecord(entry)
      && (entry.world ?? 'ISOLATED') === (expected.world ?? 'ISOLATED')
      && (!expected.run_at || entry.run_at === expected.run_at)
      && sameStringArray(entry.js, expected.js)
      && sameStringArray(entry.matches, expected.matches));
    if (!matched) {
      errors.push(`manifest.content_scripts missing expected entry for ${expected.js[0]} (${JSON.stringify(expected.matches)})`);
    } else if (matched.css !== undefined && (!Array.isArray(matched.css) || matched.css.length > 0)) {
      errors.push(`content_scripts[${expected.js[0]}].css must be absent or empty (got ${JSON.stringify(matched.css)})`);
    }
  }
}

function validateChromeTarget(manifest, files, fileSet, errors) {
  if (!isRecord(manifest.background) || manifest.background.service_worker !== 'background.js') {
    errors.push('Chrome manifest.background.service_worker must be "background.js"');
  }
  if (manifest.content_security_policy?.sandbox !== "sandbox allow-scripts; default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src 'none'; base-uri 'none'; form-action 'none'; worker-src 'none';") {
    errors.push('Chrome sandbox CSP must restrict network access and load scripts only from the package');
  }
  if (!isRecord(manifest.sandbox) || !Array.isArray(manifest.sandbox.pages) || !manifest.sandbox.pages.includes('plugin-sandbox.html')) {
    errors.push('Chrome manifest.sandbox.pages must include "plugin-sandbox.html"');
  }
  const hasValidWebAccessible = Array.isArray(manifest.web_accessible_resources)
    && manifest.web_accessible_resources.some((entry) =>
      isRecord(entry)
      && Array.isArray(entry.resources)
      && entry.resources.includes('plugin-sandbox.html')
      && entry.resources.includes('chunks/plugin-sandbox-*.js')
      && sameStringArray(entry.matches, EXPECTED_SANDBOX_MATCHES));
  if (!hasValidWebAccessible) {
    errors.push('Chrome manifest.web_accessible_resources must expose plugin-sandbox.html and chunks/plugin-sandbox-*.js to https://www.counter-strike.net/*');
  }
  if (manifest.browser_specific_settings !== undefined) {
    errors.push('Chrome manifest must not declare browser_specific_settings');
  }
  if (fileSet.has('licenses/quickjs.txt')) {
    errors.push('Chrome build must exclude licenses/quickjs.txt');
  }
  if (!fileSet.has('plugin-sandbox.html')) {
    errors.push('Chrome build must include plugin-sandbox.html');
  }
  const sandboxChunks = files.filter((file) => /^chunks\/plugin-sandbox-[^/]+\.js$/.test(file));
  if (sandboxChunks.length === 0) {
    errors.push('Chrome build must include chunks/plugin-sandbox-*.js');
  }
}

function validateFirefoxTarget(manifest, files, fileSet, errors) {
  if (!isRecord(manifest.background) || !Array.isArray(manifest.background.scripts) || !manifest.background.scripts.includes('background.js')) {
    errors.push('Firefox manifest.background.scripts must include "background.js"');
  }
  const gecko = isRecord(manifest.browser_specific_settings) && isRecord(manifest.browser_specific_settings.gecko)
    ? manifest.browser_specific_settings.gecko
    : undefined;
  if (!gecko || gecko.id !== EXPECTED_GECKO_ID) {
    errors.push(`Firefox browser_specific_settings.gecko.id must be "${EXPECTED_GECKO_ID}"`);
  }
  if (!gecko || gecko.strict_min_version !== EXPECTED_GECKO_MIN_VERSION) {
    errors.push(`Firefox browser_specific_settings.gecko.strict_min_version must be "${EXPECTED_GECKO_MIN_VERSION}"`);
  }
  const dataCollection = gecko && isRecord(gecko.data_collection_permissions) ? gecko.data_collection_permissions.required : undefined;
  if (!sameStringArray(dataCollection, ['none'])) {
    errors.push('Firefox gecko.data_collection_permissions.required must be strictly ["none"]');
  }
  if (manifest.sandbox !== undefined) {
    errors.push('Firefox manifest must not declare sandbox');
  }
  if (manifest.content_security_policy?.extension_pages !== "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'") {
    errors.push('Firefox extension CSP must allow the bundled WebAssembly engine only alongside local scripts');
  }
  if (!fileSet.has('licenses/quickjs.txt')) errors.push('Firefox build must include licenses/quickjs.txt');
  if (manifest.web_accessible_resources !== undefined && (!Array.isArray(manifest.web_accessible_resources) || manifest.web_accessible_resources.length > 0)) {
    errors.push('Firefox manifest must not declare web_accessible_resources');
  }
  if (fileSet.has('plugin-sandbox.html')) {
    errors.push('Firefox build must exclude plugin-sandbox.html');
  }
  for (const file of files) {
    if (/^chunks\/plugin-sandbox-[^/]+\.js$/.test(file)) {
      errors.push(`Firefox build must exclude sandbox chunk: ${file}`);
    }
  }
}

/**
 * Verify a built extension directory for Chrome MV3 or Firefox MV3.
 * @param {'chrome' | 'firefox'} target
 * @param {string} buildDir
 */
export async function verifyBuildDir(target, buildDir) {
  if (target !== 'chrome' && target !== 'firefox') {
    throw new Error(`Unsupported target "${String(target)}". Expected "chrome" or "firefox".`);
  }

  const errors = [];
  let dirStat;
  try {
    dirStat = await stat(buildDir);
  } catch {
    return { ok: false, errors: [`Build directory does not exist: ${buildDir}`], files: [] };
  }
  if (!dirStat.isDirectory()) {
    return { ok: false, errors: [`Build path is not a directory: ${buildDir}`], files: [] };
  }

  let files;
  try {
    files = await listFilesRecursive(buildDir);
  } catch (error) {
    return {
      ok: false,
      errors: [error instanceof Error ? error.message : String(error)],
      files: [],
    };
  }
  const fileSet = new Set(files);

  if (!fileSet.has('manifest.json')) {
    return { ok: false, errors: ['Missing required file: manifest.json'], files };
  }

  let manifest;
  try {
    const parsed = JSON.parse(await readFile(path.join(buildDir, 'manifest.json'), 'utf8'));
    if (!isRecord(parsed)) {
      return { ok: false, errors: ['manifest.json must contain a JSON object'], files };
    }
    manifest = parsed;
  } catch (error) {
    return {
      ok: false,
      errors: [`Invalid JSON in manifest.json: ${error instanceof Error ? error.message : String(error)}`],
      files,
    };
  }

  validateManifestCommon(manifest, errors);

  for (const relPath of ['background.js', ...EXPECTED_CONTENT_SCRIPTS.flatMap(entry => entry.js), ...REQUIRED_LICENSES, ...REQUIRED_ICONS]) {
    await checkNonEmptyFile(buildDir, relPath, fileSet, errors);
  }

  const licensePath = await checkNonEmptyFile(buildDir, 'LICENSE', fileSet, errors);
  if (licensePath) {
    const licenseText = await readFile(licensePath, 'utf8');
    if (!licenseText.includes('GNU GENERAL PUBLIC LICENSE') || !licenseText.includes('Version 3')) {
      errors.push('LICENSE does not contain expected GPLv3 header');
    }
  }

  const noticePath = await checkNonEmptyFile(buildDir, 'NOTICE.md', fileSet, errors);
  if (noticePath) {
    const noticeText = await readFile(noticePath, 'utf8');
    if (!noticeText.includes('GPL-3.0-only')) {
      errors.push('NOTICE.md does not contain expected SPDX identifier GPL-3.0-only');
    }
  }

  for (const locale of REQUIRED_LOCALES) {
    const localeRel = `_locales/${locale}/messages.json`;
    const localePath = await checkNonEmptyFile(buildDir, localeRel, fileSet, errors);
    if (!localePath) continue;
    try {
      const localeJson = JSON.parse(await readFile(localePath, 'utf8'));
      const extName = isRecord(localeJson) && isRecord(localeJson.extensionName) ? localeJson.extensionName.message : undefined;
      const extDesc = isRecord(localeJson) && isRecord(localeJson.extensionDescription) ? localeJson.extensionDescription.message : undefined;
      if (typeof extName !== 'string' || extName.trim() === '') {
        errors.push(`${localeRel} missing non-empty extensionName.message`);
      }
      if (typeof extDesc !== 'string' || extDesc.trim() === '') {
        errors.push(`${localeRel} missing non-empty extensionDescription.message`);
      }
    } catch (error) {
      errors.push(`Invalid JSON in ${localeRel}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  for (const forbiddenCss of ['content-scripts/live-review.css', 'content-scripts/portal-pages.css']) {
    if (fileSet.has(forbiddenCss)) {
      errors.push(`Forbidden CSS bundle found: ${forbiddenCss}`);
    }
  }
  for (const file of files) {
    if (file.endsWith('.map')) {
      errors.push(`Forbidden source map found: ${file}`);
    }
    if (/(^|\/)demo([^/]*)\.(html|js|css)$/.test(file)) {
      errors.push(`Forbidden demo artifact found: ${file}`);
    }
  }

  if (target === 'chrome') {
    validateChromeTarget(manifest, files, fileSet, errors);
    const sandboxHtmlPath = fileSet.has('plugin-sandbox.html')
      ? await checkNonEmptyFile(buildDir, 'plugin-sandbox.html', fileSet, errors)
      : undefined;
    const isWebAccessibleSandboxChunk = (relPath) => /^chunks\/plugin-sandbox-[^/]+\.js$/.test(relPath);
    if (sandboxHtmlPath) {
      const htmlText = await readFile(sandboxHtmlPath, 'utf8');
      for (const match of htmlText.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)) {
        const ref = match[1].replace(/^\//, '');
        if (!fileSet.has(ref)) {
          errors.push(`plugin-sandbox.html references missing script: ${ref}`);
        } else if (!isWebAccessibleSandboxChunk(ref)) {
          errors.push(`plugin-sandbox.html references script not exposed in web_accessible_resources: ${ref}`);
        }
      }
    }
    for (const file of files) {
      if (isWebAccessibleSandboxChunk(file)) {
        const chunkPath = await checkNonEmptyFile(buildDir, file, fileSet, errors);
        if (chunkPath) {
          const chunkText = await readFile(chunkPath, 'utf8');
          for (const match of chunkText.matchAll(/\b(?:from|import)\s*["'](\.[^"']+)["']|\bimport\s*\(\s*["'](\.[^"']+)["']\s*\)/g)) {
            const specifier = match[1] ?? match[2];
            const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
            if (!fileSet.has(resolved)) {
              errors.push(`Sandbox chunk ${file} imports missing module: ${resolved}`);
            } else if (!isWebAccessibleSandboxChunk(resolved)) {
              errors.push(`Sandbox chunk ${file} imports non-exposed chunk: ${resolved}`);
            }
          }
        }
      }
    }
  } else {
    validateFirefoxTarget(manifest, files, fileSet, errors);
  }

  return {
    ok: errors.length === 0,
    errors,
    files,
    manifest,
  };
}

async function writeReleaseNotes(rootDir, outDir, version) {
  const filename = `release-${version}.md`;
  let notes;
  try {
    notes = await readFile(path.join(rootDir, 'docs', filename), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    notes = `# VacNet++ ${version}`;
  }
  const missing = [chromeStore, firefoxStore]
    .filter(store => !notes.includes(`](${store.url})`))
    .map(store => `[${store.name}](${store.url})`);
  if (missing.length) notes = `${notes.trimEnd()}\n\n${missing.join(' · ')}\n`;
  await writeFile(path.join(outDir, filename), notes, 'utf8');
}

/**
 * Verify and optionally package built extensions, checksums and GitHub release notes.
 * @param {{
 *   rootDir: string;
 *   targets?: Array<'chrome' | 'firefox'>;
 *   version?: string;
 *   outDir?: string;
 *   verifyOnly?: boolean;
 * }} options
 */
export async function packageReleaseTargets(options) {
  const { rootDir, verifyOnly = false } = options;
  const rawTargets = options.targets ?? ['chrome', 'firefox'];
  const targets = [];
  for (const target of rawTargets) {
    if (target !== 'chrome' && target !== 'firefox') {
      throw new Error(`Unsupported release target "${String(target)}".`);
    }
    if (!targets.includes(target)) targets.push(target);
  }
  if (targets.length === 0) {
    throw new Error('At least one release target must be specified.');
  }

  let version = options.version;
  if (!version) {
    const pkgText = await readFile(path.join(rootDir, 'package.json'), 'utf8');
    const pkg = JSON.parse(pkgText);
    if (!isRecord(pkg) || typeof pkg.version !== 'string' || pkg.version.trim() === '') {
      throw new Error('package.json is missing a valid version string.');
    }
    version = pkg.version.trim();
  }

  const outDir = options.outDir ?? path.join(rootDir, '.output', 'releases');
  const buildDirs = {
    chrome: path.join(rootDir, '.output', 'chrome-mv3'),
    firefox: path.join(rootDir, '.output', 'firefox-mv3'),
  };

  const verifications = [];
  const allErrors = [];
  for (const target of targets) {
    const buildDir = buildDirs[target];
    const result = await verifyBuildDir(target, buildDir);
    verifications.push({ target, buildDir, ...result });
    if (result.ok && /^\d+\.\d+\.\d+$/.test(version) && result.manifest.version !== version) {
      allErrors.push(`[${target}] manifest version ${result.manifest.version} does not match package version ${version}`);
    }
    if (!result.ok) {
      for (const err of result.errors) {
        allErrors.push(`[${target}] ${err}`);
      }
    }
  }

  if (allErrors.length > 0) {
    throw new Error(`Build verification failed:\n${allErrors.map((line) => ` - ${line}`).join('\n')}`);
  }

  if (verifyOnly) {
    return {
      version,
      outDir,
      verifications,
      archives: [],
      checksumsPath: null,
      checksums: '',
    };
  }

  await mkdir(outDir, { recursive: true });

  const archives = [];
  const archiveByFilename = new Map();
  for (const verification of verifications) {
    const entries = await Promise.all(
      verification.files.map(async (relPath) => ({
        name: relPath,
        data: await readFile(path.join(verification.buildDir, relPath)),
      })),
    );
    const zipBuffer = createZipBuffer(entries);
    const filename = `vacnet-plus-plus-${version}-${verification.target}.zip`;
    const archivePath = path.join(outDir, filename);
    await writeFile(archivePath, zipBuffer);

    const record = {
      target: verification.target,
      filename,
      path: archivePath,
      bytes: zipBuffer.length,
      sha256: sha256Hex(zipBuffer),
      fileCount: verification.files.length,
    };
    archives.push(record);
    archiveByFilename.set(filename, record.sha256);
  }

  const checksumEntries = [];
  for (const target of ['chrome', 'firefox']) {
    const filename = `vacnet-plus-plus-${version}-${target}.zip`;
    const existingDigest = archiveByFilename.get(filename);
    if (existingDigest) {
      checksumEntries.push({ filename, sha256: existingDigest });
      continue;
    }
    const candidatePath = path.join(outDir, filename);
    try {
      const info = await stat(candidatePath);
      if (info.isFile()) {
        checksumEntries.push({
          filename,
          sha256: sha256Hex(await readFile(candidatePath)),
        });
      }
    } catch {
      // Target archive for this version does not exist in outDir; omit it.
    }
  }

  const checksums = formatSha256Sums(checksumEntries);
  const checksumsPath = path.join(outDir, 'SHA256SUMS.txt');
  await writeFile(checksumsPath, checksums, 'utf8');
  await writeReleaseNotes(rootDir, outDir, version);

  return {
    version,
    outDir,
    verifications,
    archives,
    checksumsPath,
    checksums,
  };
}
