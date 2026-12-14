import React, {useEffect, useRef, useState} from 'react';
import {ChevronDown, X} from '../../shared/icons';
import {useTranslation} from 'react-i18next';
import i18n, {interfaceError} from '../../i18n/i18n';
import '../../styles/image-viewer.css';
import {ImageExport} from './ImageExport';
import type {ImageExportOptions} from './imageExport';

type Props = {
  id: string;
  title: string;
  titleAccessory?: React.ReactNode;
  toolbarActions?: React.ReactNode;
  exportOptions?: ImageExportOptions;
  onConfigureExport?: () => void;
  onClose: () => void;
  onClear: () => Promise<void>;
  onDelete: () => Promise<void>;
  onUpload?: (file: File) => Promise<void>;
  onUseAsReference?: () => void;
};

export function ImageViewer({
  id,
  title,
  titleAccessory,
  toolbarActions,
  exportOptions,
  onConfigureExport,
  onClose,
  onClear,
  onDelete,
  onUpload,
  onUseAsReference,
}: Props) {
  const {t} = useTranslation(undefined, {i18n});
  const [confirm, setConfirm] = useState<'clear' | 'delete' | null>(null);
  const [background, setBackground] = useState<'checkered' | 'white' | 'black'>('black');
  const [menuOpen, setMenuOpen] = useState(false);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [transparency, setTransparency] = useState<{id: string; visible: boolean} | null>(null);
  const [pending, setPending] = useState(false),
    [error, setError] = useState<{value: unknown} | null>(null);
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    if (menuOpen) {
      const items = dialog.current?.querySelectorAll<HTMLElement>('.image-viewer-menu button');
      Array.from(items || [])
        .find((item) => !item.matches(':disabled') && item.getClientRects().length > 0)
        ?.focus();
    }
  }, [menuOpen]);
  useEffect(() => {
    setBackground('black');
  }, [id]);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => previous?.focus();
  }, []);
  async function submit() {
    setError(null);
    setPending(true);
    try {
      if (confirm === 'clear') await onClear();
      else if (confirm === 'delete') await onDelete();
      onClose();
    } catch (e) {
      setError({value: e});
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="overlay image-viewer-overlay">
      <section
        ref={dialog}
        className="modal image-viewer"
        role="dialog"
        aria-modal="true"
        aria-label={t('imageViewer.label', {title})}
        onKeyDown={(e) => {
          if (!dialog.current?.contains(e.target as Node)) return;
          if (e.key === 'Escape' && !pending) {
            e.stopPropagation();
            if (menuOpen) {
              setMenuOpen(false);
              menuTrigger.current?.focus();
            } else if (confirm) {
              setConfirm(null);
              setError(null);
            } else onClose();
          }
          if (e.key === 'Tab') {
            const buttons = Array.from(
              dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') || [],
            ).filter((button) => button.getClientRects().length > 0);
            if (!buttons.length) return;
            if (e.shiftKey && document.activeElement === buttons[0]) {
              e.preventDefault();
              buttons[buttons.length - 1].focus();
            } else if (!e.shiftKey && document.activeElement === buttons[buttons.length - 1]) {
              e.preventDefault();
              buttons[0].focus();
            }
          }
        }}
      >
        <div className="image-viewer-toolbar">
          <div className="image-viewer-title">
            <h2>{title}</h2>
            {titleAccessory}
          </div>
          <div className="actions">
            <div className="image-viewer-edit">{toolbarActions}</div>
            <ImageExport id={id} options={exportOptions} onConfigureExport={onConfigureExport} />
            <div
              className="image-viewer-more"
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setMenuOpen(false);
              }}
              onKeyDown={(e) => {
                if (!menuOpen) return;
                const items = Array.from(
                  e.currentTarget.querySelectorAll<HTMLElement>('.image-viewer-menu button'),
                ).filter((item) => !item.matches(':disabled') && item.getClientRects().length > 0);
                if (
                  e.key === 'ArrowDown' ||
                  e.key === 'ArrowUp' ||
                  e.key === 'Home' ||
                  e.key === 'End'
                ) {
                  e.preventDefault();
                  const current = items.indexOf(document.activeElement as HTMLElement);
                  const next =
                    e.key === 'Home'
                      ? 0
                      : e.key === 'End'
                        ? items.length - 1
                        : (current + (e.key === 'ArrowDown' ? 1 : -1) + items.length) %
                          items.length;
                  items[next]?.focus();
                }
              }}
            >
              <button
                ref={menuTrigger}
                type="button"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen(!menuOpen)}
              >
                {t('imageViewer.more')} <ChevronDown size={16} />
              </button>
              <div className="image-viewer-menu" role="menu" hidden={!menuOpen}>
                <div className="image-viewer-mobile-edit">
                  {React.isValidElement<{menuItem?: boolean}>(toolbarActions)
                    ? React.cloneElement(toolbarActions, {menuItem: true})
                    : toolbarActions}
                </div>
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={background === 'checkered'}
                  disabled={transparency?.id !== id || !transparency.visible}
                  onClick={() =>
                    setBackground(
                      background === 'black'
                        ? 'checkered'
                        : background === 'checkered'
                          ? 'white'
                          : 'black',
                    )
                  }
                >
                  {t('imageViewer.backgroundState', {background: t('imageViewer.' + background)})}{' '}
                  <span aria-hidden="true">{background === 'checkered' ? '✓' : ''}</span>
                </button>
                {onUseAsReference && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={pending}
                    onClick={() => {
                      setMenuOpen(false);
                      menuTrigger.current?.focus();
                      onUseAsReference();
                    }}
                  >
                    {t('generationDetails.useAsReference')}
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  disabled={pending}
                  onClick={() => {
                    setMenuOpen(false);
                    menuTrigger.current?.focus();
                    setError(null);
                    setConfirm('clear');
                  }}
                >
                  {t('imageViewer.clearPreview')}
                </button>
                {onUpload && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={pending}
                    onClick={() => {
                      setMenuOpen(false);
                      fileInput.current?.click();
                    }}
                  >
                    {t('imageViewer.uploadImage')}
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="danger"
                  disabled={pending}
                  onClick={() => {
                    setMenuOpen(false);
                    menuTrigger.current?.focus();
                    setError(null);
                    setConfirm('delete');
                  }}
                >
                  {t('imageViewer.deleteImageEllipsis')}
                </button>
              </div>
            </div>
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (file && onUpload) {
                  setPending(true);
                  setError(null);
                  void onUpload(file)
                    .then(onClose)
                    .catch((value) => setError({value}))
                    .finally(() => setPending(false));
                }
              }}
            />
            <button
              type="button"
              className="icon"
              aria-label={t('imageViewer.close')}
              disabled={pending}
              onClick={onClose}
            >
              <X />
            </button>
          </div>
        </div>
        {error && !confirm && (
          <div role="alert" className="alert">
            {interfaceError(error.value, 'imageViewer.updateFailed')}
          </div>
        )}
        {confirm && (
          <div
            className="image-viewer-confirm"
            role="group"
            aria-label={t(
              confirm === 'clear' ? 'imageViewer.confirmClear' : 'imageViewer.confirmDelete',
            )}
          >
            <p>
              {t(
                confirm === 'clear'
                  ? 'imageViewer.clearDescription'
                  : 'imageViewer.deleteDescription',
              )}
            </p>
            {error && (
              <div role="alert" className="alert">
                {interfaceError(error.value, 'imageViewer.updateFailed')}
              </div>
            )}
            <div className="actions">
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setConfirm(null);
                  setError(null);
                }}
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="danger"
                disabled={pending}
                onClick={() => void submit()}
              >
                {t(confirm === 'clear' ? 'imageViewer.clearPreview' : 'imageViewer.deleteImage')}
              </button>
            </div>
          </div>
        )}
        <div className={'image-viewer-image ' + background}>
          <img
            key={id}
            src={'/api/assets/' + id + '/file'}
            alt={title}
            onLoad={(event) => {
              const image = event.currentTarget;
              try {
                const canvas = document.createElement('canvas');
                canvas.width = image.naturalWidth;
                canvas.height = image.naturalHeight;
                const context = canvas.getContext('2d', {willReadFrequently: true});
                if (!context || !canvas.width || !canvas.height)
                  throw new Error('Image inspection unavailable');
                context.drawImage(image, 0, 0);
                let visible = false;
                for (let y = 0; y < canvas.height && !visible; y += 256) {
                  const pixels = context.getImageData(
                    0,
                    y,
                    canvas.width,
                    Math.min(256, canvas.height - y),
                  ).data;
                  for (let alpha = 3; alpha < pixels.length; alpha += 4) {
                    if (pixels[alpha] < 255) {
                      visible = true;
                      break;
                    }
                  }
                }
                setTransparency({id, visible});
              } catch {
                setTransparency({id, visible: true});
              }
            }}
          />
        </div>
      </section>
    </div>
  );
}
