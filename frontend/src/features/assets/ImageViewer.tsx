import React, {useEffect, useRef, useState} from 'react';
import {Eraser, Grid2X2, Trash2, X} from '../../shared/icons';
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
}: Props) {
  const {t} = useTranslation(undefined, {i18n});
  const [confirm, setConfirm] = useState<'clear' | 'delete' | null>(null);
  const [checkered, setCheckered] = useState(false);
  const [transparency, setTransparency] = useState<{id: string; visible: boolean} | null>(null);
  const [pending, setPending] = useState(false),
    [error, setError] = useState<{value: unknown} | null>(null);
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    setCheckered(false);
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
            if (confirm) {
              setConfirm(null);
              setError(null);
            } else onClose();
          }
          if (e.key === 'Tab') {
            const buttons = Array.from(
              dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') || [],
            );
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
            {transparency?.id === id && transparency.visible && (
              <button
                type="button"
                aria-label={t('imageViewer.background')}
                aria-pressed={checkered}
                title={t(
                  checkered ? 'imageViewer.darkBackground' : 'imageViewer.checkeredBackground',
                )}
                onClick={() => setCheckered(!checkered)}
              >
                <Grid2X2 size={16} />
                {t('imageViewer.background')}
              </button>
            )}
            {toolbarActions}
            <ImageExport id={id} options={exportOptions} onConfigureExport={onConfigureExport} />
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setError(null);
                setConfirm('clear');
              }}
            >
              <Eraser size={16} />
              {t('imageViewer.clear')}
            </button>
            <button
              type="button"
              className="danger"
              disabled={pending}
              onClick={() => {
                setError(null);
                setConfirm('delete');
              }}
            >
              <Trash2 size={16} />
              {t('imageViewer.delete')}
            </button>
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
        <div className={'image-viewer-image' + (checkered ? ' checkered' : '')}>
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
