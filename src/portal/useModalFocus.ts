import { useLayoutEffect, useRef } from 'preact/hooks';

const focusable = 'button, input, select, textarea, a[href], summary, [tabindex]';

export function useModalFocus(initial?: { current: HTMLElement | null }) {
  const ref = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const modal = dialog;
    const document = dialog.ownerDocument;
    const root = dialog.getRootNode() as Document | ShadowRoot;
    let opener = document.activeElement;
    while (opener?.shadowRoot?.activeElement) opener = opener.shadowRoot.activeElement;
    const focusInitial = () => {
      const target = initial?.current;
      (target && !target.matches(':disabled') ? target : modal).focus({ preventScroll: true });
    };
    focusInitial();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Tab' || event.defaultPrevented) return;
      const active = root.activeElement;
      const controls = Array.from(modal.querySelectorAll<HTMLElement>(focusable))
        .filter((element) => element.tabIndex >= 0 && !element.matches(':disabled')
          && element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible');
      const first = controls[0];
      const last = controls.at(-1);
      if (first && last && active && modal.contains(active) && active !== dialog
        && (event.shiftKey ? active !== first : active !== last)) return;
      event.preventDefault();
      (event.shiftKey ? last ?? modal : first ?? modal).focus();
    }

    function keepFocus(event: FocusEvent) {
      if (!event.composedPath().includes(modal)) focusInitial();
    }

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('focusin', keepFocus, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('focusin', keepFocus, true);
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [initial]);

  return ref;
}
