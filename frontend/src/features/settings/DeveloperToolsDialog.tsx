import {useEffect, useRef} from 'react';
import type {ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import {X} from '../../shared/icons';

export function DeveloperToolsDialog({
  children,
  onClose,
  pending,
}: {
  children: ReactNode;
  onClose: () => void;
  pending: boolean;
}) {
  const {t} = useTranslation();
  const dialog = useRef<HTMLElement>(null);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = dialog.current;
    node?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !pendingRef.current) {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      const items = Array.from(
        node.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (!items.length) {
        event.preventDefault();
        node.focus();
        return;
      }
      const first = items[0],
        last = items[items.length - 1];
      if (!node.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <div className="overlay">
      <section
        ref={dialog}
        className="modal developer-tools"
        role="dialog"
        aria-modal="true"
        aria-label={t('workspace.developerTools.heading')}
        tabIndex={-1}
      >
        <div className="modal-heading">
          <h2>{t('workspace.developerTools.heading')}</h2>
          <button
            className="icon"
            aria-label={t('workspace.closeDialog')}
            disabled={pending}
            onClick={onClose}
          >
            <X />
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}
