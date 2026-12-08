import {useEffect, useRef, type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';

export function ImageSearchDialog({children, onClose}: {children: ReactNode; onClose: () => void}) {
  const {t} = useTranslation();
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = dialog.current;
    node?.querySelector<HTMLElement>('button')?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close.current();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      const items = Array.from(
        node.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((item) => !item.closest('details:not([open])') || item.tagName === 'SUMMARY');
      if (!items.length) {
        event.preventDefault();
        node.focus();
        return;
      }
      if (!node.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? items[items.length - 1] : items[0]).focus();
      } else if (event.shiftKey && document.activeElement === items[0]) {
        event.preventDefault();
        items[items.length - 1].focus();
      } else if (!event.shiftKey && document.activeElement === items[items.length - 1]) {
        event.preventDefault();
        items[0].focus();
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('imageTags.open')}
      className="overlay"
      ref={dialog}
      tabIndex={-1}
    >
      <div className="modal wide">
        <button type="button" onClick={onClose}>
          {t('imageTags.close')}
        </button>
        {children}
      </div>
    </div>
  );
}
