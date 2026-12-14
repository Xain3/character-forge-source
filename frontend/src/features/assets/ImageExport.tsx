import React, {useEffect, useId, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {ChevronDown, Download, X} from '../../shared/icons';
import {useTranslation} from 'react-i18next';
import i18n, {InterfaceError, interfaceError} from '../../i18n/i18n';
import {defaultExportOptions, downloadImageExport, type ImageExportOptions} from './imageExport';
import '../../styles/image-export.css';

export function ImageExport({
  id,
  downloadLabel,
  options = defaultExportOptions,
  onConfigureExport,
}: {
  id: string;
  downloadLabel?: string;
  options?: ImageExportOptions;
  onConfigureExport?: () => void;
}) {
  const {t} = useTranslation(undefined, {i18n});
  const [open, setOpen] = useState(false),
    [menuOpen, setMenuOpen] = useState(false);
  const [pending, setPending] = useState(false),
    [error, setError] = useState<unknown>(null);
  const trigger = useRef<HTMLButtonElement>(null),
    firstMenuItem = useRef<HTMLButtonElement>(null);
  const request = useRef<AbortController | null>(null);
  const label = downloadLabel || t('imageViewer.download');
  const original = '/api/assets/' + encodeURIComponent(id) + '/file?download=true';
  const unchanged =
    options.format === 'original' &&
    options.max_width === null &&
    options.max_height === null &&
    options.quality === 90 &&
    !options.lossless &&
    options.background === '#ffffff';
  useEffect(() => {
    if (menuOpen) firstMenuItem.current?.focus();
  }, [menuOpen]);
  useEffect(() => () => request.current?.abort(), []);
  function showDownloadAs() {
    setMenuOpen(false);
    trigger.current?.focus();
    setOpen(true);
  }
  async function download() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError(null);
    try {
      await downloadImageExport(id, options, controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) setError(e);
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setPending(false);
      }
    }
  }
  return (
    <>
      <div
        className="image-download"
        onKeyDown={(e) => {
          if (!menuOpen) return;
          const items = Array.from(
            e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'),
          );
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setMenuOpen(false);
            trigger.current?.focus();
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const current = items.indexOf(document.activeElement as HTMLElement);
            const direction = e.key === 'ArrowDown' ? 1 : -1;
            const next =
              current < 0
                ? direction > 0
                  ? 0
                  : items.length - 1
                : (current + direction + items.length) % items.length;
            items[next]?.focus();
          } else if (e.key === 'Home' || e.key === 'End') {
            e.preventDefault();
            items[e.key === 'Home' ? 0 : items.length - 1]?.focus();
          }
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setMenuOpen(false);
        }}
      >
        {unchanged ? (
          <a
            className="button image-download-primary"
            href={original}
            aria-label={label}
            title={label}
          >
            <Download size={16} />
            <span>{label}</span>
          </a>
        ) : (
          <button
            type="button"
            className="button image-download-primary"
            disabled={pending}
            aria-label={label}
            title={label}
            onClick={() => void download()}
          >
            <Download size={16} />
            <span>{label}</span>
          </button>
        )}
        <button
          ref={trigger}
          type="button"
          className="image-download-options"
          aria-label={t('imageExport.options')}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <ChevronDown size={16} />
        </button>
        {menuOpen && (
          <div className="image-download-menu" role="menu">
            <button ref={firstMenuItem} type="button" role="menuitem" onClick={showDownloadAs}>
              {t('imageExport.downloadAs')}
            </button>
            <a className="button" role="menuitem" href={original}>
              {t('imageExport.downloadOriginal')}
            </a>
            {onConfigureExport && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  trigger.current?.focus();
                  onConfigureExport();
                }}
              >
                {t('imageExport.options')}
              </button>
            )}
          </div>
        )}
      </div>
      {error !== null && <span role="alert">{interfaceError(error, 'imageExport.failed')}</span>}
      {open && <ExportDialog id={id} options={options} onClose={() => setOpen(false)} />}
    </>
  );
}

export function CardExportOptionsDialog({
  title,
  titleIsComplete = false,
  options,
  resetOptions,
  onSave,
  onClose,
  onRestoreFocus,
}: {
  title: string;
  titleIsComplete?: boolean;
  options: ImageExportOptions;
  resetOptions: ImageExportOptions;
  onSave: (options: ImageExportOptions) => Promise<void>;
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  return (
    <ExportDialog
      mode="card"
      title={title}
      titleIsComplete={titleIsComplete}
      options={options}
      resetOptions={resetOptions}
      onSave={onSave}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
    />
  );
}

export function BatchImageExportDialog({
  onDownload,
  onClose,
}: {
  onDownload: (options: ImageExportOptions) => Promise<void>;
  onClose: () => void;
}) {
  return <ExportDialog mode="batch" onSave={onDownload} onClose={onClose} />;
}

function backgroundChoice(color: string): 'white' | 'black' | 'custom' {
  const normalized = color.toLowerCase();
  return normalized === '#ffffff' ? 'white' : normalized === '#000000' ? 'black' : 'custom';
}

function ExportDialog({
  id,
  mode = 'download',
  title,
  titleIsComplete = false,
  options = defaultExportOptions,
  resetOptions,
  onSave,
  onClose,
  onRestoreFocus,
}: {
  id?: string;
  mode?: 'download' | 'card' | 'batch';
  title?: string;
  titleIsComplete?: boolean;
  options?: ImageExportOptions;
  resetOptions?: ImageExportOptions;
  onSave?: (options: ImageExportOptions) => Promise<void>;
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  const {t} = useTranslation(undefined, {i18n});
  const labelId = useId(),
    helpId = useId();
  const dialog = useRef<HTMLElement>(null),
    request = useRef<AbortController | null>(null);
  const [format, setFormat] = useState<ImageExportOptions['format']>(options.format);
  const [width, setWidth] = useState(options.max_width === null ? '' : String(options.max_width)),
    [height, setHeight] = useState(options.max_height === null ? '' : String(options.max_height));
  const [quality, setQuality] = useState(options.quality),
    [lossless, setLossless] = useState(options.lossless),
    [background, setBackground] = useState(options.background);
  const [backgroundMode, setBackgroundMode] = useState(() => backgroundChoice(options.background));
  const [customBackground, setCustomBackground] = useState(() =>
    backgroundChoice(options.background) === 'custom' ? options.background : '#ffffff',
  );
  const [pending, setPending] = useState(false),
    [error, setError] = useState<unknown>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const backgroundElements = Array.from(document.body.children).filter(
      (element): element is HTMLElement =>
        element instanceof HTMLElement && element !== dialog.current?.parentElement,
    );
    const inertStates = backgroundElements.map((element) => element.inert);
    backgroundElements.forEach((element) => {
      element.inert = true;
    });
    dialog.current?.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.focus();
    return () => {
      request.current?.abort();
      backgroundElements.forEach((element, index) => {
        element.inert = inertStates[index];
      });
      if (onRestoreFocus) onRestoreFocus();
      else previous?.focus();
    };
  }, [onRestoreFocus]);
  function close() {
    if (mode !== 'download' && pending) return;
    request.current?.abort();
    onClose();
  }
  function reset(toOptions = options) {
    setFormat(toOptions.format);
    setWidth(toOptions.max_width === null ? '' : String(toOptions.max_width));
    setHeight(toOptions.max_height === null ? '' : String(toOptions.max_height));
    setQuality(toOptions.quality);
    setLossless(toOptions.lossless);
    setBackground(toOptions.background);
    setError(null);
    setBackgroundMode(backgroundChoice(toOptions.background));
    setCustomBackground(
      backgroundChoice(toOptions.background) === 'custom' ? toOptions.background : '#ffffff',
    );
  }
  function chooseBackground(choice: 'white' | 'black' | 'custom') {
    setBackgroundMode(choice);
    setBackground(
      choice === 'white' ? '#ffffff' : choice === 'black' ? '#000000' : customBackground,
    );
  }
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (request.current) return;
    setError(null);
    const bound = (value: string) => (value === '' ? null : Number(value));
    const max_width = bound(width),
      max_height = bound(height);
    if (
      [max_width, max_height].some(
        (value) => value !== null && (!Number.isInteger(value) || value < 1 || value > 8192),
      )
    ) {
      setError(new InterfaceError('imageExport.invalidDimensions'));
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    try {
      const exportOptions = {
        format,
        max_width,
        max_height,
        quality,
        lossless:
          mode !== 'card' ? (format === 'webp' || format === 'original') && lossless : lossless,
        background,
      };
      if (mode === 'download') {
        if (!id) throw new Error('Missing asset for image export.');
        await downloadImageExport(id, exportOptions, controller.signal);
      } else {
        if (!onSave) throw new Error('Missing card export settings handler.');
        await onSave(exportOptions);
      }
      if (!controller.signal.aborted) onClose();
    } catch (e) {
      if (!controller.signal.aborted) setError(e);
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setPending(false);
      }
    }
  }
  return createPortal(
    <div
      className="overlay image-export-overlay"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          if (mode === 'download' || !pending) close();
        }
        if (e.key === 'Tab') {
          const controls = Array.from(
            dialog.current?.querySelectorAll<HTMLElement>('button, select, input') || [],
          ).filter((control) => !control.matches(':disabled'));
          const first = controls[0],
            last = controls[controls.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last?.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first?.focus();
          }
        }
      }}
    >
      <section
        className="modal image-export"
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelId}
        aria-describedby={mode === 'card' ? `${helpId} ${helpId}-notice` : helpId}
      >
        <div className="modal-heading">
          <h2 id={labelId}>
            {mode !== 'card'
              ? t('imageExport.downloadAs')
              : titleIsComplete
                ? title
                : t('workspace.exportOptionsForCard', {title})}
          </h2>
          <button
            type="button"
            className="icon"
            aria-label={t('common.closeDialog')}
            disabled={pending && mode !== 'download'}
            onClick={close}
          >
            <X size={20} />
          </button>
        </div>
        <p id={helpId} className="muted">
          {t(mode !== 'card' ? 'imageExport.dimensionsHelp' : 'workspace.cardExportOptionsHelp')}
        </p>
        {mode === 'card' && (
          <p id={`${helpId}-notice`} className="muted">
            {t('workspace.cardExportOptionsNotice')}
          </p>
        )}
        <form onSubmit={(e) => void submit(e)}>
          <fieldset disabled={pending}>
            <fieldset className="image-export-format">
              <legend>{t('imageExport.format')}</legend>
              <div className="image-export-format-options">
                {(
                  [
                    ['original', 'imageExport.original'],
                    ['png', 'imageExport.png'],
                    ['jpeg', 'imageExport.jpeg'],
                    ['webp', 'imageExport.webp'],
                  ] as const
                ).map(([value, label]) => (
                  <label key={value}>
                    <input
                      type="radio"
                      name={`${labelId}-format`}
                      value={value}
                      checked={format === value}
                      onChange={() => setFormat(value)}
                    />
                    {t(label)}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="two-col">
              <label>
                {t('imageExport.width')}
                <input
                  type="number"
                  min="1"
                  max="8192"
                  step="1"
                  value={width}
                  onChange={(e) => setWidth(e.target.value)}
                />
              </label>
              <label>
                {t('imageExport.height')}
                <input
                  type="number"
                  min="1"
                  max="8192"
                  step="1"
                  value={height}
                  onChange={(e) => setHeight(e.target.value)}
                />
              </label>
            </div>
            {format !== 'png' && (
              <label>
                {t('imageExport.quality', {quality})}
                <input
                  type="range"
                  min="1"
                  max="100"
                  step="1"
                  disabled={format === 'webp' && lossless}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                />
              </label>
            )}
            {(format === 'webp' || format === 'original') && (
              <label className="inline">
                <input
                  type="checkbox"
                  checked={lossless}
                  onChange={(e) => setLossless(e.target.checked)}
                />
                {t('imageExport.lossless')}
              </label>
            )}
            {(format === 'jpeg' || format === 'original') && (
              <fieldset className="image-export-background">
                <legend>{t('imageExport.background')}</legend>
                <div className="image-export-background-options">
                  <label>
                    <input
                      type="radio"
                      name={`${labelId}-background`}
                      checked={backgroundMode === 'white'}
                      onChange={() => chooseBackground('white')}
                    />
                    {t('imageExport.backgroundWhite')}
                  </label>
                  <label>
                    <input
                      type="radio"
                      name={`${labelId}-background`}
                      checked={backgroundMode === 'black'}
                      onChange={() => chooseBackground('black')}
                    />
                    {t('imageExport.backgroundBlack')}
                  </label>
                  <div className="image-export-background-custom">
                    <label>
                      <input
                        type="radio"
                        name={`${labelId}-background`}
                        checked={backgroundMode === 'custom'}
                        onChange={() => chooseBackground('custom')}
                      />
                      {t('imageExport.backgroundCustom')}
                    </label>
                    {backgroundMode === 'custom' && (
                      <input
                        type="color"
                        aria-label={t('imageExport.customBackground')}
                        value={customBackground}
                        onChange={(e) => {
                          setCustomBackground(e.target.value);
                          setBackground(e.target.value);
                        }}
                      />
                    )}
                  </div>
                </div>
              </fieldset>
            )}
          </fieldset>
          {mode !== 'card' && <p className="muted">{t('imageExport.processingHelp')}</p>}
          {error !== null && (
            <div role="alert" className="alert">
              {interfaceError(
                error,
                mode !== 'card' ? 'imageExport.failed' : 'workspace.exportOptionsSaveFailed',
              )}
            </div>
          )}
          {pending && (
            <p role="status">
              {t(mode !== 'card' ? 'imageExport.pending' : 'workspace.savingExportOptions')}
            </p>
          )}
          <div className="form-actions">
            <button
              type="button"
              className="image-export-reset"
              aria-label={mode === 'card' ? t('workspace.resetToStudioDefault') : undefined}
              title={mode === 'card' ? t('workspace.resetToStudioDefault') : undefined}
              disabled={pending}
              onClick={() => reset(mode === 'card' ? resetOptions || options : options)}
            >
              {t('imageExport.reset')}
            </button>
            <button type="button" disabled={pending && mode !== 'download'} onClick={close}>
              {t('common.cancel')}
            </button>
            <button type="submit" className="primary" disabled={pending}>
              {t(
                mode === 'batch'
                  ? 'imageTags.exportSelected'
                  : mode === 'download'
                    ? 'imageExport.download'
                    : 'workspace.saveExportOptions',
              )}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  );
}
