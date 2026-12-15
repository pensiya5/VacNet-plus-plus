export const LIVE_REVIEW_URL = 'https://www.counter-strike.net/vacnet/clips';
export const SHARED_VIEW_PREFIX = 'https://www.counter-strike.net/vacnet/view?s=';
export const PORTAL_WELCOME_URL = 'https://www.counter-strike.net/vacnet';
export const PORTAL_INVITE_URL = 'https://www.counter-strike.net/vacnet/createinvite';

export function isSharedViewUrl(value: string | undefined): boolean {
  return !!value && value.startsWith(SHARED_VIEW_PREFIX) && /^[a-fA-F0-9]{48}$/.test(value.slice(SHARED_VIEW_PREFIX.length));
}

export function isLiveReviewUrl(value: string | undefined): boolean {
  if (!value) return false;
  if (isSharedViewUrl(value)) return true;
  try {
    const url = new URL(value);
    return url.origin + url.pathname === LIVE_REVIEW_URL && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function isPortalPageUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    if (url.origin !== 'https://www.counter-strike.net' || url.username || url.password) return false;
    const pathname = url.pathname.replace(/\/+$/, '');
    return pathname === '/vacnet' || pathname === '/vacnet/createinvite';
  } catch {
    return false;
  }
}
