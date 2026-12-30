import React, {useId, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {History, Pencil, Play, Upload, X} from '../../shared/icons';
import {PromptField} from '../../shared/PromptField';
import {useTranslation} from 'react-i18next';
import i18n, {formatDate, formatNumber, interfaceError} from '../../i18n/i18n';
import {generationSeries, generationVersions} from './versions';
import {type RevisionSelection, useRevisionReview} from './RevisionReview';
import {ModelContext} from '../../shared/modelChoices';
import {CardDestination, useCardTarget} from './CardDestination';
import type {Card} from '../../workspace/workspaceTypes';
import {GenerationDetails} from './GenerationDetails';
import '../../styles/generation-controls.css';

type Run = {
  id: string;
  card_id: string;
  status: string;
  outputs: string[];
  series_id?: string | null;
  message: string;
  created?: string;
  snapshot?: unknown;
  origin?: 'upload';
};
type Asset = {id: string; role: string; run_id?: string};
type Props = {
  cardId: string;
  title: string;
  runs: Run[];
  assets: Asset[];
  imageId?: string;
  busy: boolean;
  onMainImage: (id: string) => Promise<void>;
  onGenerate: () => Promise<void>;
  onEdit: (
    runId: string,
    assetId: string,
    feedback: string,
    selection?: RevisionSelection,
  ) => Promise<void>;
};

function Thumbnail({id, title, onMissing}: {id: string; title: string; onMissing: () => void}) {
  return <img src={'/api/assets/' + id + '/file'} alt={title} onError={onMissing} />;
}

export function RunTimestamp({created}: {created?: string}) {
  const {t} = useTranslation(undefined, {i18n});
  if (!created)
    return (
      <span className="run-timestamp muted">{t('components.generation.dateUnavailable')}</span>
    );
  const timestamp = /(?:Z|[+-]\d{2}:\d{2})$/i.test(created) ? created : created + 'Z';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime()))
    return (
      <span className="run-timestamp muted">{t('components.generation.dateUnavailable')}</span>
    );
  return (
    <time
      className="run-timestamp muted"
      dateTime={date.toISOString()}
      title={formatDate(date, {
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
        timeZoneName: 'short',
      })}
    >
      {formatDate(date, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })}
    </time>
  );
}

export function VersionHistory({
  cardId,
  title,
  runs,
  assets,
  imageId,
  mainImageId = imageId,
  busy,
  onMainImage,
}: Pick<Props, 'cardId' | 'title' | 'runs' | 'assets' | 'imageId' | 'busy' | 'onMainImage'> & {
  mainImageId?: string | null;
}) {
  const {t} = useTranslation(undefined, {i18n});
  const [open, setOpen] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState<{value: unknown} | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const trigger = useRef<HTMLButtonElement>(null),
    heading = useId();
  const versions = generationVersions(assets, runs),
    series = generationSeries(runs);
  const cardRuns = runs
    .filter((run) => run.card_id === cardId)
    .slice()
    .reverse();
  const hiddenStatuses = new Set(['failed', 'cancelled']);
  const attempts = cardRuns.filter((run) => hiddenStatuses.has(run.status));
  const visibleRuns = cardRuns.filter((run) => !hiddenStatuses.has(run.status));
  const displayed = runs.find((run) => run.outputs.includes(imageId || ''));
  async function choose(id: string) {
    setError(null);
    setPending(true);
    try {
      await onMainImage(id);
    } catch (e) {
      setError({value: e});
    } finally {
      setPending(false);
    }
  }
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  function renderRun(run: Run) {
    const images = assets.filter(
      (asset) => asset.run_id === run.id && ['output', 'archived', 'deleted'].includes(asset.role),
    );
    const version = versions.get(run.id);
    const seriesNumber = formatNumber(series.get(run.id) || 1),
      versionNumber = version ? formatNumber(version) : undefined;
    const seriesLabel = t(
      version ? 'components.generation.seriesVersion' : 'components.generation.series',
      {series: seriesNumber, version: versionNumber},
    );
    const knownStatuses = [
      'queued',
      'waiting',
      'running',
      'completed',
      'failed',
      'cancelled',
      'blocked',
      'interrupted',
    ];
    const status =
      run.origin === 'upload'
        ? t('components.generation.uploaded')
        : knownStatuses.includes(run.status)
          ? t('components.generation.status.' + run.status)
          : run.status;
    return (
      <section className="version-history-run" key={run.id}>
        <div className="version-history-heading">
          <h3>{t('components.generation.runHeading', {series: seriesLabel, status})}</h3>
          <GenerationDetails
            title={t('components.generation.runDetails', {series: seriesLabel, status})}
            run={run}
          />
        </div>
        <RunTimestamp created={run.created} />
        {!images.length && (
          <p className="muted">{run.message || t('components.generation.noImages')}</p>
        )}
        <div className="version-thumbnails">
          {images.map((asset) => {
            const available =
              asset.role === 'output' &&
              run.outputs.includes(asset.id) &&
              !missing.includes(asset.id);
            return (
              <article key={asset.id}>
                {available ? (
                  <Thumbnail
                    id={asset.id}
                    title={t('components.generation.thumbnail', {
                      series: seriesNumber,
                      version: versionNumber || formatNumber(1),
                    })}
                    onMissing={() => setMissing((ids) => [...ids, asset.id])}
                  />
                ) : (
                  <span className="missing-thumbnail">
                    {t('components.generation.imageUnavailable')}
                  </span>
                )}
                <button
                  type="button"
                  disabled={busy || pending || !available || asset.id === mainImageId}
                  onClick={() => void choose(asset.id)}
                >
                  {t(
                    asset.id === mainImageId
                      ? 'components.generation.mainImage'
                      : 'components.generation.useMain',
                  )}
                </button>
              </article>
            );
          })}
        </div>
      </section>
    );
  }
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="generation-version"
        aria-label={t('components.generation.historyFor', {title})}
        title={t('components.generation.historyTitle')}
        onClick={() => setOpen(true)}
      >
        <History size={12} />
        {displayed
          ? t(
              (series.get(displayed.id) || 1) > 1
                ? 'components.generation.shortSeriesVersion'
                : 'components.generation.shortVersion',
              {
                series: formatNumber(series.get(displayed.id) || 1),
                version: formatNumber(versions.get(displayed.id) || 1),
              },
            )
          : t('components.generation.history')}
      </button>
      {open &&
        createPortal(
          <div className="overlay generation-dialog-overlay">
            <section
              className="modal wide version-history"
              role="dialog"
              aria-modal="true"
              aria-labelledby={heading}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !pending) close();
              }}
            >
              <div className="modal-heading">
                <h2 id={heading}>{t('components.generation.historyHeading', {title})}</h2>
                <button
                  autoFocus
                  type="button"
                  className="icon"
                  aria-label={t('components.generation.closeHistory')}
                  disabled={pending}
                  onClick={close}
                >
                  <X />
                </button>
              </div>
              <p className="muted">{t('components.generation.historyExplanation')}</p>
              {error && (
                <div role="alert" className="alert">
                  {interfaceError(error.value, 'components.generation.selectFailed')}
                </div>
              )}
              <div className="version-history-list">
                {visibleRuns.map(renderRun)}
                {attempts.length > 0 && (
                  <details className="version-history-attempts">
                    <summary>
                      {t('components.generation.attempts', {
                        count: attempts.length,
                        formattedCount: formatNumber(attempts.length),
                      })}
                    </summary>
                    <div className="version-history-attempt-list">{attempts.map(renderRun)}</div>
                  </details>
                )}
              </div>
            </section>
          </div>,
          document.body,
        )}
    </>
  );
}

function ExpandedImage({
  src,
  title,
  onDismiss,
  trigger,
}: {
  src: string;
  title: string;
  onDismiss: () => void;
  trigger: HTMLButtonElement;
}) {
  const {t} = useTranslation(undefined, {i18n});
  const lightbox = useRef<HTMLDialogElement>(null);
  const [aspectRatio, setAspectRatio] = useState<number>();
  useLayoutEffect(() => {
    const element = lightbox.current!;
    element.showModal();
    return () => {
      element.close();
      if (trigger.isConnected) trigger.focus({preventScroll: true});
    };
  }, [trigger]);

  return (
    <dialog
      ref={lightbox}
      className="generation-lightbox"
      aria-label={t('components.generation.expandImage', {title})}
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.stopPropagation();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onDismiss();
      }}
    >
      <img
        src={src}
        alt={t('components.generation.currentImage', {title})}
        style={
          aspectRatio
            ? {width: `min(100%, calc(var(--preview-height) * ${aspectRatio}))`}
            : undefined
        }
        onLoad={({currentTarget: image}) =>
          setAspectRatio(image.naturalWidth / image.naturalHeight)
        }
      />
      <button
        type="button"
        className="icon generation-lightbox-close"
        aria-label={t('components.generation.closePreview')}
        onClick={onDismiss}
      >
        <X size={20} aria-hidden="true" />
      </button>
    </dialog>
  );
}

export function GenerationControls({
  title,
  runs,
  imageId,
  busy,
  onGenerate,
  imageUpload,
  onEdit,
  availability,
  card,
  menuItem,
}: Pick<Props, 'title' | 'runs' | 'imageId' | 'busy' | 'onEdit'> & {
  card?: Card;
  menuItem?: boolean;
  onGenerate?: Props['onGenerate'];
  imageUpload?: {save: (file: File) => Promise<string>; refresh: () => Promise<void>};
  availability?: {
    models: {id: string; label: string; alias?: string; active?: boolean; catalogued?: boolean}[];
    openaiConfigured?: boolean;
    modelsLoaded?: boolean;
  };
}) {
  const {t} = useTranslation(undefined, {i18n});
  const [dialog, setDialog] = useState<'generate' | 'edit' | null>(null),
    [feedback, setFeedback] = useState(''),
    [pending, setPending] = useState(false),
    [error, setError] = useState<{value: unknown} | null>(null);
  const [uploadStatus, setUploadStatus] = useState<
      'pending' | 'failed' | 'refreshFailed' | 'saved' | null
    >(null),
    [uploadedImageId, setUploadedImageId] = useState<string>();
  const [expandedImage, setExpandedImage] = useState<{
    src: string;
    trigger: HTMLButtonElement;
  }>();
  const currentImage = uploadedImageId || imageId;
  const currentImageUrl = currentImage ? '/api/assets/' + currentImage + '/file' : undefined;
  const uploadLabel = t('components.generation.uploadImage');
  const uploading = uploadStatus === 'pending';
  const heading = useId(),
    fileInput = useRef<HTMLInputElement>(null),
    dialogTrigger = useRef<HTMLElement | null>(null);
  function close() {
    setDialog(null);
    dialogTrigger.current?.focus();
  }
  const source = runs.find((run) => run.outputs.includes(imageId || ''));
  const snapshot = source?.snapshot as {model?: unknown; card?: {provider?: unknown}} | undefined;
  const {editCard} = React.useContext(ModelContext);
  const target = useCardTarget(card);
  const revision = useRevisionReview(dialog === 'edit' ? source?.id : undefined, true);
  const sourceModelId = typeof snapshot?.model === 'string' ? snapshot.model : '';
  const sourceModel = availability?.models.find((model) => model.id === sourceModelId);
  const generateLabel = t(
    imageId ? 'components.generation.regenerate' : 'components.generation.generate',
  );
  async function submit() {
    if (revision.blocked || (dialog === 'generate' && target?.conflict)) return;
    setError(null);
    setPending(true);
    try {
      if (dialog === 'generate' && onGenerate) await onGenerate();
      else if (source && imageId) {
        if (revision.selection)
          await onEdit(source.id, imageId, feedback.trim(), revision.selection);
        else await onEdit(source.id, imageId, feedback.trim());
      }
      close();
      setFeedback('');
    } catch (e) {
      if (revision.selection) revision.refreshReview();
      setError({value: e});
    } finally {
      setPending(false);
    }
  }
  async function upload(file?: File) {
    if (!imageUpload || uploading) return;
    setUploadStatus('pending');
    if (file) {
      try {
        setUploadedImageId(await imageUpload.save(file));
      } catch {
        setUploadStatus('failed');
        return;
      }
    }
    try {
      await imageUpload.refresh();
      setUploadStatus('saved');
    } catch {
      setUploadStatus('refreshFailed');
    }
  }
  function open(next: 'generate' | 'edit') {
    dialogTrigger.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setError(null);
    setFeedback('');
    setUploadStatus(null);
    setUploadedImageId(undefined);
    revision.reset();
    setDialog(next);
  }
  return (
    <>
      <div className="generation-actions">
        {onGenerate && (
          <button type="button" disabled={busy} onClick={() => open('generate')}>
            <Play size={14} />
            {generateLabel}
          </button>
        )}
        <button
          type="button"
          role={menuItem ? 'menuitem' : undefined}
          disabled={busy || !source}
          onClick={() => open('edit')}
        >
          <Pencil size={14} />
          {t('components.generation.edit')}
        </button>
      </div>
      {dialog &&
        createPortal(
          <div className="overlay generation-dialog-overlay">
            <section
              className="modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby={heading}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !pending && !uploading) close();
              }}
            >
              <div className="modal-heading">
                <h2 id={heading}>
                  {t(
                    dialog === 'edit'
                      ? 'components.generation.editHeading'
                      : imageId || uploadedImageId
                        ? 'components.generation.regenerateHeading'
                        : 'components.generation.generateHeading',
                    {title},
                  )}
                </h2>
                <button
                  type="button"
                  className="icon"
                  aria-label={t('components.generation.closeDialog')}
                  disabled={pending || uploading}
                  onClick={close}
                >
                  <X />
                </button>
              </div>
              {dialog === 'generate' ? (
                <>
                  <p>{t('components.generation.generateExplanation')}</p>
                  {card && (
                    <CardDestination
                      card={card}
                      change={
                        editCard
                          ? () => {
                              close();
                              editCard(card);
                            }
                          : undefined
                      }
                    />
                  )}
                  {imageUpload && (
                    <div className="generation-image-upload">
                      <div className={currentImageUrl ? 'generation-preview' : undefined}>
                        {currentImageUrl ? (
                          <button
                            type="button"
                            className="generation-preview-image"
                            aria-label={t('components.generation.expandImage', {title})}
                            onClick={(event) =>
                              setExpandedImage({src: currentImageUrl, trigger: event.currentTarget})
                            }
                          >
                            <img
                              className="edit-source"
                              src={currentImageUrl}
                              alt={t('components.generation.currentImage', {title})}
                            />
                          </button>
                        ) : (
                          <p>{t('components.generation.noCurrentImage')}</p>
                        )}
                        <input
                          ref={fileInput}
                          type="file"
                          accept="image/*"
                          aria-label={uploadLabel}
                          hidden
                          disabled={
                            pending || busy || uploading || uploadStatus === 'refreshFailed'
                          }
                          onChange={(event) => {
                            const file = event.currentTarget.files?.[0];
                            event.currentTarget.value = '';
                            if (file) void upload(file);
                          }}
                        />
                        <button
                          type="button"
                          className={currentImageUrl ? 'generation-preview-upload' : undefined}
                          aria-label={uploadLabel}
                          title={currentImageUrl ? uploadLabel : undefined}
                          disabled={
                            pending || busy || uploading || uploadStatus === 'refreshFailed'
                          }
                          onClick={() => fileInput.current?.click()}
                        >
                          {currentImageUrl ? <Upload size={19} aria-hidden="true" /> : uploadLabel}
                        </button>
                      </div>
                      {expandedImage && (
                        <ExpandedImage
                          src={expandedImage.src}
                          trigger={expandedImage.trigger}
                          title={title}
                          onDismiss={() => setExpandedImage(undefined)}
                        />
                      )}
                      {uploadStatus === 'refreshFailed' && (
                        <button type="button" onClick={() => void upload()}>
                          {t('components.generation.retryImageRefresh')}
                        </button>
                      )}
                      {(uploading || uploadStatus === 'saved') && (
                        <p role="status">
                          {t(
                            uploading
                              ? 'components.generation.uploading'
                              : 'components.generation.uploadSaved',
                          )}
                        </p>
                      )}
                      {(uploadStatus === 'failed' || uploadStatus === 'refreshFailed') && (
                        <p role="alert" className="alert">
                          {t(
                            uploadStatus === 'failed'
                              ? 'components.generation.uploadFailed'
                              : 'components.generation.uploadRefreshFailed',
                          )}
                        </p>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <img
                    className="edit-source"
                    src={'/api/assets/' + imageId + '/file'}
                    alt={t('components.generation.editSource', {title})}
                  />
                  {!revision.review && (
                    <p>
                      {t(
                        source?.origin === 'upload'
                          ? 'components.generation.uploadedEditExplanation'
                          : 'components.generation.editExplanation',
                      )}
                    </p>
                  )}
                </>
              )}
              {dialog === 'edit' && revision.review}
              {dialog === 'edit' &&
                !revision.review &&
                snapshot?.card?.provider === 'openai' &&
                sourceModelId &&
                sourceModel?.active === false && (
                  <p className="card-availability-warning">
                    {t('workspace.inactiveImageModel', {
                      model: sourceModel.alias || sourceModel.label,
                    })}
                  </p>
                )}
              {dialog === 'edit' &&
                !revision.review &&
                snapshot?.card?.provider === 'openai' &&
                sourceModelId &&
                availability?.modelsLoaded &&
                (!sourceModel || sourceModel.catalogued === false) && (
                  <p className="card-availability-warning">
                    {t('workspace.unknownImageModel', {model: sourceModelId})}
                  </p>
                )}
              {dialog === 'edit' &&
                !revision.review &&
                snapshot?.card?.provider === 'openai' &&
                availability?.openaiConfigured === false && (
                  <p className="card-availability-warning">
                    {t('workspace.imageOpenaiNotConfigured')}
                  </p>
                )}
              {error && (
                <div role="alert" className="alert">
                  {interfaceError(error.value, 'components.generation.startFailed')}
                </div>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit();
                }}
              >
                {dialog === 'edit' && (
                  <PromptField
                    key={imageId}
                    kind="edit"
                    label={t('components.generation.instructions')}
                    autoFocus
                    required
                    rows={4}
                    value={feedback}
                    onChange={setFeedback}
                    placeholder={t('components.generation.instructionsPlaceholder')}
                  />
                )}
                <div className="form-actions">
                  <button
                    type="button"
                    autoFocus={dialog === 'generate'}
                    disabled={pending || uploading}
                    onClick={close}
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    className="primary"
                    disabled={
                      pending ||
                      busy ||
                      uploading ||
                      uploadStatus === 'refreshFailed' ||
                      (dialog === 'generate' && !!target?.conflict) ||
                      (dialog === 'edit' && (revision.blocked || !source || !feedback.trim()))
                    }
                  >
                    {t(
                      dialog === 'generate'
                        ? 'components.generation.startSeries'
                        : 'components.generation.applyEdit',
                    )}
                  </button>
                </div>
              </form>
            </section>
          </div>,
          document.body,
        )}
    </>
  );
}

export function PromptPreview({prompt}: {prompt: string}) {
  const {t} = useTranslation(undefined, {i18n});
  const [expanded, setExpanded] = useState(false);
  const [position, setPosition] = useState({left: 0, top: 0});
  const trigger = useRef<HTMLButtonElement>(null),
    tooltip = useRef<HTMLDivElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    if (!expanded) return;
    function place() {
      if (!trigger.current || !tooltip.current) return;
      const anchor = trigger.current.getBoundingClientRect(),
        popup = tooltip.current.getBoundingClientRect();
      const left = Math.max(8, Math.min(anchor.left, window.innerWidth - popup.width - 8));
      const top =
        anchor.bottom + popup.height <= window.innerHeight - 8
          ? anchor.bottom
          : Math.max(8, anchor.top - popup.height);
      setPosition({left, top});
    }
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [expanded, prompt]);
  return (
    <div
      className="prompt-disclosure"
      onMouseEnter={() => setExpanded(true)}
      onMouseLeave={() => setExpanded(false)}
      onFocus={() => setExpanded(true)}
      onBlur={(e) => {
        if (
          !e.currentTarget.contains(e.relatedTarget) &&
          !tooltip.current?.contains(e.relatedTarget)
        )
          setExpanded(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setExpanded(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="prompt-preview"
        aria-label={t('components.generation.readPrompt')}
        aria-expanded={expanded}
        aria-controls={expanded ? id : undefined}
        aria-describedby={expanded ? id : undefined}
        onClick={() => setExpanded(true)}
      >
        {prompt || t('components.generation.emptyPrompt')}
      </button>
      {expanded &&
        createPortal(
          <div
            ref={tooltip}
            id={id}
            className="prompt-full"
            role="tooltip"
            tabIndex={0}
            style={position}
          >
            {prompt || t('components.generation.emptyPrompt')}
          </div>,
          document.body,
        )}
    </div>
  );
}
