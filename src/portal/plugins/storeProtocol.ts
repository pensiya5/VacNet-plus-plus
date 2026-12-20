export const STORE_CHANNEL = 'vacnet.plugin-store.v1';
export const LOCAL_CATALOG = 'http://127.0.0.1:47815/catalog.json';
export const GITHUB_CATALOG = 'https://raw.githubusercontent.com/pensiya5/VacNet-plus-plus-plugins/main/catalog.json';
export const STORE_REPO = 'https://github.com/pensiya5/VacNet-plus-plus-plugins';

export function storeSource(value: unknown): value is string {
  if (value === GITHUB_CATALOG) return true;
  if (typeof value !== 'string' || !/^http:\/\/127\.0\.0\.1:(?:[1-9]\d{3}|[1-5]\d{4})\/catalog\.json$/.test(value)) return false;
  const port = Number(new URL(value).port);
  return port >= 1024 && port <= 59999;
}

export function storeRequest(message: unknown) {
  if (!message || typeof message !== 'object' || !('channel' in message) || message.channel !== STORE_CHANNEL
    || !('url' in message) || !storeSource(message.url)) return;
  const { url } = message;
  if (!('id' in message)) return url;
  if (typeof message.id === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(message.id) && message.id.length <= 36) {
    return new URL('packages/' + message.id + '.vacplugin', url).href;
  }
}

export async function fetchStoreFile(url: string) {
  try {
    const response = await fetch(url, {
      method: 'GET', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(6000), cache: 'no-store',
    });
    if (!response.ok || !response.body) return null;
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let text = '';
    let bytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) return text + decoder.decode();
        bytes += value.byteLength;
        if (bytes > 512 * 1024) return null;
        text += decoder.decode(value, { stream: true });
      }
    } finally { await reader.cancel().catch(() => {}); }
  } catch { return null; }
}
