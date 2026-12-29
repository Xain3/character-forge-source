import {useEffect, useRef, type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import {X} from '../../shared/icons';
import {trapDialogTab} from '../../shared/dialogFocus';

export function ImageSearchDialog({children, onClose}: {children: ReactNode; onClose: () => void}) {
  const {t} = useTranslation();
  const dialog = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = dialog.current;
    node?.querySelector<HTMLElement>('button')?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (document.querySelector('.image-tag-dialog-overlay')) return;
        event.preventDefault();
        close.current();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      if (document.querySelector('.image-tag-dialog-overlay')) return;
      trapDialogTab(event, node);
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <div
      className="overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={t('imageTags.open')}
        className="modal wide image-search-modal"
        ref={dialog}
        tabIndex={-1}
      >
        <div className="modal-heading">
          <h2>{t('imageTags.title')}</h2>
          <button
            type="button"
            className="icon"
            aria-label={t('imageTags.close')}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}
