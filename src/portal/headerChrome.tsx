import { render } from 'preact';
import { LiveIcon } from './LiveIcon';

export const REPOSITORY_URL = 'https://github.com/pensiya5/VacNet-plus-plus';

export function mountSourceLink(header: HTMLElement, label: string) {
  const alreadyLinked = Array.from(header.querySelectorAll<HTMLAnchorElement>('a[href]'))
    .some((link) => link.origin + link.pathname.replace(/\/$/, '') === REPOSITORY_URL);
  if (alreadyLinked) return;
  const logo = header.querySelector(':scope > .CSLogo') ?? header.firstElementChild;
  if (!logo || logo.matches('.right, vacnet-live-toolbar, vacnet-portal-toolbar')) return;
  const host = header.ownerDocument.createElement('span');
  host.className = 'vacnet-source-link';
  logo.after(host);
  render(<a href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer" aria-label={label} title={label}>
    <LiveIcon name="source" />
  </a>, host);
  return () => { render(null, host); host.remove(); };
}

export function fitHeaderToolbar(header: HTMLElement, host: HTMLElement, nav: HTMLElement) {
  function update() {
    const bounds = header.getBoundingClientRect();
    const navWidth = nav.getBoundingClientRect().width;
    if (!navWidth || bounds.width <= 560) {
      header.removeAttribute('data-vacnet-toolbar-centered');
      return;
    }
    const others = Array.from(header.children)
      .filter((child) => child !== host)
      .map((child) => child.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.height > 0);
    const center = bounds.left + bounds.width / 2;
    const half = navWidth / 2 + 12;
    const first = others[0];
    const singleRow = !first || others.every((box) => box.top < first.bottom && box.bottom > first.top);
    const fits = singleRow && others.every((box) => box.right <= center - half || box.left >= center + half);
    header.toggleAttribute('data-vacnet-toolbar-centered', fits);
  }

  const observer = new ResizeObserver(update);
  // Re-evaluate the layout during viewport changes, before a deferred observer callback.
  const viewport = header.ownerDocument.defaultView;
  viewport?.addEventListener('resize', update);
  observer.observe(header);
  observer.observe(nav);
  for (const child of header.children) if (child !== host) observer.observe(child);
  const children = new MutationObserver((changes) => {
    for (const { addedNodes, removedNodes } of changes) {
      for (const node of removedNodes) if (node instanceof Element && node !== host) observer.unobserve(node);
      for (const node of addedNodes) if (node instanceof Element && node !== host) observer.observe(node);
    }
    update();
  });
  children.observe(header, { childList: true });
  update();
  return () => {
    viewport?.removeEventListener('resize', update);
    children.disconnect();
    observer.disconnect();
    header.removeAttribute('data-vacnet-toolbar-centered');
  };
}

function maskHeaderNickname(header: HTMLElement, label: string) {
  const document = header.ownerDocument;
  const logout = header.querySelector<HTMLAnchorElement>('.right a[href*="/oauth/logout"]');
  const name = logout?.previousSibling;
  if (!name || name.nodeType !== Node.TEXT_NODE || !name.textContent?.trim()) return;
  const span = document.createElement('span');
  span.className = 'vacnet-nickname';
  name.before(span);
  span.append(name);
  const placeholder = document.createElement('span');
  placeholder.className = 'vacnet-nickname-mask';
  placeholder.textContent = label;
  span.after(placeholder);
  document.documentElement.setAttribute('data-vacnet-nickname-hidden', '');
  return { logout, span, placeholder, restore() {
    placeholder.remove();
    span.replaceWith(name);
    document.documentElement.removeAttribute('data-vacnet-nickname-hidden');
  } };
}

export function observeMaskedNickname(header: HTMLElement | null | undefined, label: string) {
  if (!header) return;
  let mask = maskHeaderNickname(header, label);
  const observer = new MutationObserver(() => {
    const logout = header.querySelector('.right a[href*="/oauth/logout"]');
    if (mask && logout === mask.logout && logout.previousSibling === mask.placeholder
      && mask.placeholder.previousSibling === mask.span) return;
    mask?.restore();
    mask = maskHeaderNickname(header, label);
  });
  observer.observe(header, {
    childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['href'],
  });
  return () => {
    observer.disconnect();
    mask?.restore();
  };
}
