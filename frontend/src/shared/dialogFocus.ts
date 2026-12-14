import {useEffect, useRef} from 'react';

const controls =
  'input:not(:disabled), button:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex]:not([tabindex="-1"])';

export function focusableControls(dialog: HTMLElement | null) {
  if (!dialog) return [];
  return Array.from(dialog.querySelectorAll<HTMLElement>(controls))
    .filter((element) => {
      if (element.closest('[hidden], [inert]') || element.matches(':disabled, [tabindex="-1"]'))
        return false;
      const closed = element.closest('details:not([open])');
      if (closed && closed.querySelector('summary') !== element) return false;
      const style = window.getComputedStyle(element);
      return style.display !== 'none' && style.visibility !== 'hidden';
    })
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}

export function trapDialogTab(
  event: Pick<KeyboardEvent, 'shiftKey' | 'preventDefault'>,
  dialog: HTMLElement | null,
) {
  if (!dialog) return;
  const items = focusableControls(dialog);
  const first = items[0],
    last = items.at(-1);
  if (
    !dialog.contains(document.activeElement) ||
    !items.length ||
    document.activeElement === (event.shiftKey ? first : last)
  ) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}

export function useDialogFocus(initialSelector = 'input:not(:disabled),button:not(:disabled)') {
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.querySelector<HTMLElement>(initialSelector)?.focus();
    return () => previous?.focus();
  }, [initialSelector]);
  return dialog;
}
