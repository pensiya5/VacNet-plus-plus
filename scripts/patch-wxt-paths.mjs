import { readFile, writeFile } from 'node:fs/promises';

// WXT 0.21.4 interprets a literal entrypoint filename as a regular expression.
// Escape it so a folder named vacnet++ does not require another source checkout.
const packageUrl = new URL('../node_modules/wxt/package.json', import.meta.url);
const pluginUrl = new URL('../node_modules/wxt/dist/core/builders/vite/plugins/removeEntrypointMainFunction.mjs', import.meta.url);
const { version } = JSON.parse(await readFile(packageUrl, 'utf8'));
if (version !== '0.21.4') throw new Error(`Recheck the WXT path workaround before using version ${version}`);

const original = 'new RegExp(`^${absPath}$`)';
const replacement = 'new RegExp("^" + absPath.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&") + "$")';
const source = await readFile(pluginUrl, 'utf8');
if (source.includes(replacement)) {
  console.log('WXT literal-path fix already applied.');
} else {
  if (source.split(original).length !== 2) throw new Error('WXT plugin changed; refusing to patch an unexpected file.');
  await writeFile(pluginUrl, source.replace(original, () => replacement), 'utf8');
  console.log('Applied WXT 0.21.4 literal-path fix.');
}
