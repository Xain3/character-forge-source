import {RadioChoices} from '../../shared/RadioChoices';
import React, {useCallback, useEffect, useId, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {ChevronDown, Download, X} from '../../shared/icons';
import {useTranslation} from 'react-i18next';
import {formatNumber, interfaceError} from '../../i18n/i18n';
import {
  defaultExportOptions,
  downloadProjectExport,
  type ImageExportOptions,
} from '../assets/imageExport';
import {
  cardMainImage,
  cardShowsLivePreview,
  generationSeries,
  generationVersions,
} from '../generation/versions';
import {FitSelect} from '../../shared/FitSelect';
import {CardPicker} from '../../shared/CardPicker';
import {file} from '../../shared/api';
import '../../styles/project-export.css';

type ExportCard = {
  id: string;
  title: string;
  tags?: string[];
  provider?: string;
  model_override?: string | null;
  export_options?: ImageExportOptions | null;
  main_image_id?: string;
  cleared_output_ids?: string[];
};
type ExportAsset = {id: string; role: string; name?: string; run_id?: string; source_id?: string};
type ExportRun = {
  id: string;
  card_id: string;
  outputs?: string[];
  series_id?: string | null;
  source_asset_id?: string;
  status?: string;
  preview?: string;
};

function exportCardAssets(cards: ExportCard[], assets: ExportAsset[], runs: ExportRun[]) {
  const runsById = new Map(runs.map((run) => [run.id, run]));
  const assetsById = new Map(assets.map((asset) => [asset.id, asset]));
  const grouped = new Map(
    cards.map((card) => [card.id, [] as {asset: ExportAsset; run: ExportRun}[]]),
  );
  for (const asset of assets) {
    if (asset.role !== 'output' && asset.role !== 'finished') continue;
    const seen = new Set<string>();
    let current: ExportAsset | undefined = asset,
      run: ExportRun | undefined;
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      run = current.run_id ? runsById.get(current.run_id) : undefined;
      if (run) break;
      current = current.source_id ? assetsById.get(current.source_id) : undefined;
    }
    if (run) grouped.get(run.card_id)?.push({asset, run});
  }
  return grouped;
}

export function ProjectExport({
  projectId,
  cards,
  assets,
  runs,
  defaultOptions = defaultExportOptions,
}: {
  projectId: string;
  cards: ExportCard[];
  assets: ExportAsset[];
  runs: ExportRun[];
  defaultOptions?: ImageExportOptions;
}) {
  const {t} = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false),
    [dialogOpen, setDialogOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null),
    firstMenuItem = useRef<HTMLButtonElement>(null);
  const restoreFocus = useCallback(() => trigger.current?.focus(), []);
  useEffect(() => {
    if (menuOpen) firstMenuItem.current?.focus();
  }, [menuOpen]);
  return (
    <>
      <div
        className="project-export-control"
        onKeyDown={(e) => {
          if (!menuOpen) return;
          const items = Array.from(
            e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
          );
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setMenuOpen(false);
            trigger.current?.focus();
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const current = items.indexOf(document.activeElement as HTMLButtonElement);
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
        <a
          className="button secondary project-export-primary"
          href={'/api/projects/' + encodeURIComponent(projectId) + '/export'}
        >
          <Download size={16} />
          {t('workspace.exportAssets')}
        </a>
        <button
          ref={trigger}
          type="button"
          className="project-export-options"
          aria-label={t('workspace.projectExportMenu')}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <ChevronDown size={16} />
        </button>
        {menuOpen && (
          <div className="project-export-menu" role="menu">
            <button
              ref={firstMenuItem}
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setDialogOpen(true);
              }}
            >
              {t('workspace.exportAssetsAs')}
            </button>
          </div>
        )}
      </div>
      {dialogOpen && (
        <ProjectExportDialog
          projectId={projectId}
          cards={cards}
          assets={assets}
          runs={runs}
          defaultOptions={defaultOptions}
          onClose={() => setDialogOpen(false)}
          onRestoreFocus={restoreFocus}
        />
      )}
    </>
  );
}

export function ProjectExportDialog({
  projectId,
  cards: currentCards,
  assets: currentAssets,
  runs: currentRuns,
  defaultOptions,
  onClose,
  onRestoreFocus,
  selectedIds,
}: {
  projectId: string;
  cards: ExportCard[];
  assets: ExportAsset[];
  runs: ExportRun[];
  defaultOptions: ImageExportOptions;
  onClose: () => void;
  onRestoreFocus: () => void;
  selectedIds?: string[];
}) {
  const {t} = useTranslation();
  const selectedMode = selectedIds !== undefined;
  const [initial] = useState(() => ({
    cards: currentCards,
    assets: currentAssets,
    runs: currentRuns,
  }));
  const {
    cards: allCards,
    assets,
    runs,
  } = selectedMode ? initial : {cards: currentCards, assets: currentAssets, runs: currentRuns};
  const cards = selectedMode ? allCards.filter((card) => selectedIds.includes(card.id)) : allCards;
  const labelId = useId(),
    helpId = useId();
  const dialog = useRef<HTMLElement>(null),
    request = useRef<AbortController | null>(null);
  const grouped = exportCardAssets(cards, assets, runs);
  const versions = generationVersions(assets, runs),
    series = generationSeries(runs);
  const normalizedRuns = runs.map((run) => ({...run, outputs: run.outputs || []}));
  const pickerCards = cards.map((card) => {
    const image = cardMainImage(card, normalizedRuns, assets);
    return {
      id: card.id,
      title: card.title,
      tags: card.tags,
      model: [card.provider, card.model_override].filter(Boolean).join(' · ') || undefined,
      thumbnail: image ? file(image) : undefined,
    };
  });
  const shown = new Map(
    cards.map((card) => {
      const recent = normalizedRuns
        .slice()
        .reverse()
        .find((run) => run.card_id === card.id);
      const preview = cardShowsLivePreview(card, recent);
      return [
        card.id,
        selectedMode && preview ? undefined : cardMainImage(card, normalizedRuns, assets),
      ] as const;
    }),
  );
  const latest = new Map<string, string>();
  const exportableRuns = new Set(
    Array.from(grouped.values())
      .flat()
      .map((item) => item.run.id),
  );
  for (const asset of assets)
    if (
      ['output', 'archived', 'deleted'].includes(asset.role) &&
      asset.run_id &&
      exportableRuns.has(asset.run_id)
    ) {
      const run = runs.find((item) => item.id === asset.run_id);
      if (run) latest.set(run.card_id, run.id);
    }
  const [options, setOptions] = useState<Record<string, ImageExportOptions>>(() =>
    Object.fromEntries(cards.map((card) => [card.id, {...defaultOptions, ...card.export_options}])),
  );
  const [excludedCardIds, setExcludedCardIds] = useState<string[]>([]);
  const selectedCardIds = cards
    .filter((card) => !excludedCardIds.includes(card.id))
    .map((card) => card.id);
  const [includedAssetIds, setIncludedAssetIds] = useState<string[]>(() =>
    selectedMode
      ? cards.flatMap((card) => {
          const id = shown.get(card.id);
          return id && (grouped.get(card.id) || []).some((item) => item.asset.id === id)
            ? [id]
            : [];
        })
      : Array.from(grouped.values())
          .flat()
          .map((item) => item.asset.id),
  );
  const [sharedFormat, setSharedFormat] = useState<'' | ImageExportOptions['format']>('');
  const [sharedSize, setSharedSize] = useState(false),
    [sharedWidth, setSharedWidth] = useState<number | null>(null),
    [sharedHeight, setSharedHeight] = useState<number | null>(null);
  const [pending, setPending] = useState(false),
    [error, setError] = useState<unknown>(null);
  useEffect(() => {
    const backgroundElements = Array.from(document.body.children).filter(
      (element): element is HTMLElement =>
        element instanceof HTMLElement && element !== dialog.current?.parentElement,
    );
    const inertStates = backgroundElements.map((element) => element.inert);
    backgroundElements.forEach((element) => {
      element.inert = true;
    });
    const first = dialog.current?.querySelector<HTMLElement>('select, input, button');
    (first || dialog.current?.querySelector<HTMLElement>('[aria-label]'))?.focus();
    return () => {
      request.current?.abort();
      backgroundElements.forEach((element, index) => {
        element.inert = inertStates[index];
      });
      onRestoreFocus();
    };
  }, [onRestoreFocus]);
  function close() {
    if (pending) return;
    request.current?.abort();
    onClose();
  }
  function update(cardId: string, patch: Partial<ImageExportOptions>) {
    setOptions((current) => ({
      ...current,
      [cardId]: {...(current[cardId] || defaultOptions), ...patch},
    }));
  }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const includedCards = cards.filter((card) => !excludedCardIds.includes(card.id));
    const allowedAssets = new Set(
      includedCards.flatMap((card) => (grouped.get(card.id) || []).map((item) => item.asset.id)),
    );
    const selectedAssets = includedAssetIds.filter((id) => allowedAssets.has(id));
    if (
      request.current ||
      (selectedMode && !selectedAssets.length) ||
      !event.currentTarget.reportValidity()
    )
      return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError(null);
    try {
      const currentCardIds = new Set(currentCards.map((card) => card.id));
      const includedOptions = Object.fromEntries(
        Object.entries(options)
          .filter(
            ([id]) => !excludedCardIds.includes(id) && (!selectedMode || currentCardIds.has(id)),
          )
          .map(([id, value]) => [
            id,
            {
              ...value,
              ...(sharedFormat ? {format: sharedFormat} : {}),
              ...(sharedSize ? {max_width: sharedWidth, max_height: sharedHeight} : {}),
            },
          ]),
      );
      const excluded = selectedMode
        ? currentCards
            .filter((card) => !includedCards.some((included) => included.id === card.id))
            .map((card) => card.id)
        : excludedCardIds;
      await downloadProjectExport(
        projectId,
        includedOptions,
        controller.signal,
        excluded,
        selectedMode ? selectedAssets : includedAssetIds,
        ...(selectedMode ? ([false] as const) : []),
      );
      if (!controller.signal.aborted) onClose();
    } catch (exportError) {
      if (!controller.signal.aborted) setError(exportError);
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setPending(false);
      }
    }
  }
  return createPortal(
    <div
      className="overlay project-export-overlay"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          if (!pending) close();
        }
        if (e.key === 'Tab') {
          const controls = Array.from(
            dialog.current?.querySelectorAll<HTMLElement>(
              'button:not(:disabled), select:not(:disabled), input:not(:disabled), summary, [tabindex="0"]',
            ) || [],
          );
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
        className="modal project-export-dialog"
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelId}
        aria-describedby={selectedMode ? `${helpId} ${helpId}-notice` : helpId}
      >
        <div className="modal-heading">
          <h2 id={labelId}>
            {t(selectedMode ? 'workspace.selectedExportTitle' : 'workspace.projectExportTitle')}
          </h2>
          <button
            type="button"
            className="icon"
            aria-label={t('common.closeDialog')}
            disabled={pending}
            onClick={close}
          >
            <X size={20} />
          </button>
        </div>
        <p id={helpId} className="muted">
          {t(selectedMode ? 'workspace.selectedExportHelp' : 'workspace.projectExportHelp')}
        </p>
        {selectedMode && (
          <p id={`${helpId}-notice`} className="muted">
            {t('workspace.selectedExportZipNotice')}
          </p>
        )}
        <form onSubmit={(event) => void submit(event)}>
          {selectedMode && (
            <fieldset disabled={pending} className="project-export-shared">
              <RadioChoices
                legend={t('workspace.selectedExportSharedFormat')}
                value={sharedFormat}
                onChange={setSharedFormat}
                options={[
                  {value: '', label: t('workspace.selectedExportCardSettings')},
                  {
                    value: 'original',
                    label: t('imageExport.originalLabel'),
                    subtitle: t('imageExport.originalFormats'),
                  },
                  {value: 'png', label: t('imageExport.png')},
                  {value: 'jpeg', label: t('imageExport.jpeg')},
                  {value: 'webp', label: t('imageExport.webp')},
                ]}
              />
              <label className="project-export-size-toggle">
                <input
                  type="checkbox"
                  checked={sharedSize}
                  onChange={(event) => setSharedSize(event.target.checked)}
                />
                {t('workspace.selectedExportSharedSize')}
              </label>
              <label>
                {t('workspace.selectedExportWidth')}
                <input
                  type="number"
                  min="1"
                  max="8192"
                  step="1"
                  disabled={!sharedSize}
                  value={sharedWidth ?? ''}
                  onChange={(event) =>
                    setSharedWidth(event.target.value === '' ? null : Number(event.target.value))
                  }
                />
              </label>
              <label>
                {t('workspace.selectedExportHeight')}
                <input
                  type="number"
                  min="1"
                  max="8192"
                  step="1"
                  disabled={!sharedSize}
                  value={sharedHeight ?? ''}
                  onChange={(event) =>
                    setSharedHeight(event.target.value === '' ? null : Number(event.target.value))
                  }
                />
              </label>
            </fieldset>
          )}
          {cards.length ? (
            <>
              <CardPicker
                label={t('workspace.projectExportFilterCards')}
                selectionMode="multiple"
                cards={pickerCards}
                showFilters={false}
                selectedIds={selectedCardIds}
                onChange={(ids) => {
                  const selected = new Set(ids);
                  setExcludedCardIds(
                    cards.filter((card) => !selected.has(card.id)).map((card) => card.id),
                  );
                }}
                disabled={pending}
              />
              <div
                className="project-export-shortcuts"
                aria-label={t('workspace.projectExportVersionShortcuts')}
              >
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    setIncludedAssetIds(
                      Array.from(grouped.values())
                        .flat()
                        .map((item) => item.asset.id),
                    )
                  }
                >
                  {t('workspace.projectExportAllVersions')}
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    setIncludedAssetIds(
                      Array.from(grouped.values())
                        .flat()
                        .filter((item) => latest.get(item.run.card_id) === item.run.id)
                        .map((item) => item.asset.id),
                    )
                  }
                >
                  {t('workspace.projectExportLatestOnly')}
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    setIncludedAssetIds(
                      Array.from(shown.values()).filter(
                        (id): id is string =>
                          !!id &&
                          assets.some((asset) => asset.id === id && asset.role === 'output'),
                      ),
                    )
                  }
                >
                  {t('workspace.projectExportShownOnly')}
                </button>
              </div>
              <p className="project-export-scroll-hint" id={`${helpId}-scroll`}>
                {t('workspace.projectExportScrollHint')}
              </p>
              <fieldset
                disabled={pending}
                className="project-export-table-scroll"
                role="region"
                aria-label={t('workspace.projectExportTableLabel')}
                aria-describedby={`${helpId}-scroll`}
                tabIndex={0}
              >
                <table className="project-export-table">
                  <thead>
                    <tr>
                      <th scope="col">{t('workspace.cardTitle')}</th>
                      <th scope="col">{t('imageExport.format')}</th>
                      <th scope="col">{t('imageExport.width')}</th>
                      <th scope="col">{t('imageExport.height')}</th>
                      <th scope="col">{t('imageExport.moreOptions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cards
                      .filter((card) => !excludedCardIds.includes(card.id))
                      .map((card) => {
                        const current = options[card.id] || defaultOptions;
                        const effectiveFormat =
                          selectedMode && sharedFormat ? sharedFormat : current.format;
                        const cardAssets = grouped.get(card.id) || [],
                          count = cardAssets.length;
                        const included = !excludedCardIds.includes(card.id);
                        return (
                          <tr key={card.id}>
                            <th scope="row">
                              <span>{card.title}</span>
                              <small>
                                {t('workspace.projectExportImageCount', {
                                  count,
                                  number: formatNumber(count),
                                })}
                              </small>
                              {selectedMode &&
                                !cardAssets.some((item) =>
                                  includedAssetIds.includes(item.asset.id),
                                ) && <small>{t('workspace.selectedExportNoImage')}</small>}
                              {count > 0 && (
                                <details className="project-export-versions">
                                  <summary>
                                    {t('workspace.projectExportVersionsSelected', {
                                      selected: formatNumber(
                                        cardAssets.filter((item) =>
                                          includedAssetIds.includes(item.asset.id),
                                        ).length,
                                      ),
                                      total: formatNumber(count),
                                    })}
                                  </summary>
                                  <div className="project-export-version-list">
                                    {cardAssets.map(({asset, run}) => {
                                      const version = versions.get(run.id),
                                        seriesNumber = series.get(run.id) || 1;
                                      const versionLabel = version
                                        ? t(
                                            seriesNumber > 1
                                              ? 'workspace.generationSeriesVersion'
                                              : 'workspace.generationVersion',
                                            {
                                              series: formatNumber(seriesNumber),
                                              version: formatNumber(version),
                                            },
                                          )
                                        : t('workspace.projectExportUnknownVersion');
                                      const markers = [
                                        latest.get(card.id) === run.id
                                          ? t('workspace.projectExportLatest')
                                          : null,
                                        shown.get(card.id) === asset.id
                                          ? t('workspace.projectExportShown')
                                          : null,
                                      ]
                                        .filter(Boolean)
                                        .join(', ');
                                      return (
                                        <label key={asset.id}>
                                          <input
                                            type="checkbox"
                                            disabled={!included}
                                            checked={includedAssetIds.includes(asset.id)}
                                            onChange={(event) =>
                                              setIncludedAssetIds((current) =>
                                                event.target.checked
                                                  ? [...current, asset.id]
                                                  : current.filter((id) => id !== asset.id),
                                              )
                                            }
                                          />
                                          <span>
                                            {versionLabel} · {asset.name || asset.id} (
                                            {asset.role === 'finished'
                                              ? t('workspace.projectExportFinished')
                                              : t('workspace.projectExportOutput')}
                                            , {asset.id.slice(0, 8)})
                                            {markers && (
                                              <>
                                                {' '}
                                                — <strong>{markers}</strong>
                                              </>
                                            )}
                                          </span>
                                        </label>
                                      );
                                    })}
                                  </div>
                                </details>
                              )}
                            </th>
                            <td>
                              <FitSelect
                                disabled={!included}
                                aria-label={t('workspace.projectExportFormatForCard', {
                                  title: card.title,
                                })}
                                value={current.format}
                                onChange={(event) =>
                                  update(card.id, {
                                    format: event.target.value as ImageExportOptions['format'],
                                  })
                                }
                              >
                                <option value="original">{t('imageExport.original')}</option>
                                <option value="png">{t('imageExport.png')}</option>
                                <option value="jpeg">{t('imageExport.jpeg')}</option>
                                <option value="webp">{t('imageExport.webp')}</option>
                              </FitSelect>
                            </td>
                            <td>
                              <input
                                disabled={!included || (selectedMode && sharedSize)}
                                aria-label={t('workspace.projectExportWidthForCard', {
                                  title: card.title,
                                })}
                                type="number"
                                min="1"
                                max="8192"
                                step="1"
                                value={current.max_width ?? ''}
                                onChange={(event) =>
                                  update(card.id, {
                                    max_width:
                                      event.target.value === '' ? null : Number(event.target.value),
                                  })
                                }
                              />
                            </td>
                            <td>
                              <input
                                disabled={!included || (selectedMode && sharedSize)}
                                aria-label={t('workspace.projectExportHeightForCard', {
                                  title: card.title,
                                })}
                                type="number"
                                min="1"
                                max="8192"
                                step="1"
                                value={current.max_height ?? ''}
                                onChange={(event) =>
                                  update(card.id, {
                                    max_height:
                                      event.target.value === '' ? null : Number(event.target.value),
                                  })
                                }
                              />
                            </td>
                            <td>
                              {!included || effectiveFormat === 'png' ? (
                                <span className="project-export-no-options">—</span>
                              ) : (
                                <details
                                  className="project-export-more"
                                  onToggle={(event) => {
                                    const details = event.currentTarget,
                                      scroll = details.closest('.project-export-table-scroll');
                                    if (details.open && scroll) {
                                      const overflow =
                                        details.getBoundingClientRect().right -
                                        scroll.getBoundingClientRect().right;
                                      if (overflow > 0) scroll.scrollLeft += overflow;
                                    }
                                  }}
                                >
                                  <summary>{t('imageExport.moreOptions')}</summary>
                                  <div className="project-export-more-fields">
                                    <label>
                                      {t('imageExport.quality', {
                                        quality: formatNumber(current.quality),
                                      })}
                                      <input
                                        type="range"
                                        min="1"
                                        max="100"
                                        step="1"
                                        disabled={effectiveFormat === 'webp' && current.lossless}
                                        value={current.quality}
                                        onChange={(event) =>
                                          update(card.id, {quality: Number(event.target.value)})
                                        }
                                      />
                                    </label>
                                    {(effectiveFormat === 'webp' ||
                                      effectiveFormat === 'original') && (
                                      <label className="inline">
                                        <input
                                          type="checkbox"
                                          checked={current.lossless}
                                          onChange={(event) =>
                                            update(card.id, {lossless: event.target.checked})
                                          }
                                        />
                                        {t('imageExport.lossless')}
                                      </label>
                                    )}
                                    {(effectiveFormat === 'jpeg' ||
                                      effectiveFormat === 'original') && (
                                      <label>
                                        {t('imageExport.background')}
                                        <input
                                          type="color"
                                          value={current.background}
                                          onChange={(event) =>
                                            update(card.id, {background: event.target.value})
                                          }
                                        />
                                      </label>
                                    )}
                                  </div>
                                </details>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </fieldset>
            </>
          ) : (
            <p className="project-export-empty">{t('workspace.projectExportNoCards')}</p>
          )}
          {error !== null && (
            <div role="alert" className="alert">
              {interfaceError(error, 'workspace.projectExportFailed')}
            </div>
          )}
          {pending && <p role="status">{t('workspace.projectExportPending')}</p>}
          <div className="form-actions">
            <button type="button" disabled={pending} onClick={close}>
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="primary"
              disabled={
                pending ||
                (selectedMode &&
                  !cards.some(
                    (card) =>
                      !excludedCardIds.includes(card.id) &&
                      (grouped.get(card.id) || []).some((item) =>
                        includedAssetIds.includes(item.asset.id),
                      ),
                  ))
              }
            >
              {t(
                selectedMode
                  ? 'workspace.selectedExportDownload'
                  : 'workspace.exportAssetsAsAction',
              )}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  );
}
