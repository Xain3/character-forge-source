import {PricingLink} from '../../shared/ImageRequest';
import {SelectionFeedback} from '../../shared/SelectionFeedback';
import {previewPrompt} from '../cards/promptVariables';
import type {ComponentProps, Dispatch, SetStateAction} from 'react';
import {useContext, useState} from 'react';
import {Trans, useTranslation} from 'react-i18next';
import {formatNumber, InterfaceError} from '../../i18n/i18n';
import {Play, Settings, WandSparkles, Plus, X, Tag, Upload} from '../../shared/icons';
import {api, file} from '../../shared/api';
import {ItemViewDetails, ItemViewToggle, type ItemViewMode} from '../../shared/ItemView';
import {RunAllButton} from './RunAllButton';
import {ProjectExportDialog} from '../projects/ProjectExport';
import {SelectedCardActions} from '../cards/SelectedCardActions';
import {CardOptions} from '../cards/CardOptions';
import {SavedIndicators} from '../cards/SavedCardEditor';
import {cardContent} from '../cards/savedCards';
import {CardReferenceStrip} from './CardReferenceStrip';
import {CardDestination} from './CardDestination';
import {GenerationControls, PromptPreview, VersionHistory} from './GenerationControls';
import {PresetUpdate} from '../cards/PresetUpdate';
import {ArchivedCards} from '../cards/ArchivedCards';
import {selectAllCards, selectCard, selectionState} from '../cards/cardSelection';
import {matchesSearch, type WorkspaceSearchFields} from '../../workspace/WorkspaceSearch';
import {isCustomProvider, ModelContext} from '../../shared/modelChoices';
import {cardMainImage, cardShowsLivePreview} from './versions';
import type {ImageExportOptions} from '../assets/imageExport';
import type {PrimitivePreset} from '../cards/PrimitivePresets';
import type {Card, Project} from '../../workspace/workspaceTypes';
import {LinkedCardControls} from '../cards/LinkedVariantControls';
import {removeSourceCard, type ReviewCardRemoval} from '../cards/sourceCardRemoval';

type SelectedExport = {projectId: string; ids: string[]; restoreFocus: () => void};
type ExportEditor = SelectedExport & {
  baseVersions: Record<string, string>;
  linkedVersion?: string;
  options: ImageExportOptions;
};
type Viewing = {id: string; title: string; cardId: string; projectId: string; outputIds: string[]};
type Props = {
  project: Project;
  referencesForCard: (id: string) => Project['assets'];
  searchQuery: string;
  searchFields: WorkspaceSearchFields;
  filterTags: (tags: string[]) => boolean;
  openTags: () => void;
  selected: string[];
  setSelected: Dispatch<SetStateAction<string[]>>;
  busy: boolean;
  setBusy: (value: boolean) => void;
  setError: (value: unknown) => void;
  setNotice: (value: unknown) => void;
  run: (ids: string[], pipeline?: boolean, missingOnly?: boolean) => Promise<void>;
  act: (fn: () => Promise<unknown>) => Promise<void>;
  refresh: (id?: string) => Promise<void>;
  getActiveProject: () => string | null;
  downloadSelectedCards: () => Promise<void>;
  selectedBatchExportOptions: () => ImageExportOptions;
  applySelectedExportOptions: (options: ImageExportOptions | null) => Promise<void>;
  selectedExport: SelectedExport | null;
  setSelectedExport: (value: SelectedExport | null) => void;
  setSelectedExportEditor: (value: ExportEditor | null) => void;
  studioExportOptions: ImageExportOptions;
  setViewing: (value: Viewing | null) => void;
  onUseAsReference: (assetId: string, targetCardId?: string) => void;
  onRemoveReference: (asset: Project['assets'][number]) => void;
  cardAction: (path: string, body: unknown, message: string) => Promise<void>;
  presetCatalogReady: boolean;
  customPresets: PrimitivePreset[];
  editCard: (card: Card) => void;
  duplicateCard: (card: Card) => void;
  reviewCardRemoval: ReviewCardRemoval;
  setSavedEditing: (card: Card | null) => void;
  newCard: () => void;
  savedCardSettings: ComponentProps<typeof GenerationControls>['availability'];
  statusLabel: (value: string) => string;
};

export function GenerationBoard({
  project,
  referencesForCard,
  searchQuery,
  searchFields,
  filterTags,
  openTags,
  selected,
  setSelected,
  busy,
  setBusy,
  setError,
  setNotice,
  run,
  act,
  refresh,
  getActiveProject,
  downloadSelectedCards,
  selectedBatchExportOptions,
  applySelectedExportOptions,
  selectedExport,
  setSelectedExport,
  setSelectedExportEditor,
  studioExportOptions,
  setViewing,
  onUseAsReference,
  onRemoveReference,
  cardAction,
  presetCatalogReady,
  customPresets,
  editCard,
  duplicateCard,
  reviewCardRemoval,
  setSavedEditing,
  newCard,
  savedCardSettings,
  statusLabel,
}: Props) {
  const {t} = useTranslation();
  const [view, setView] = useState<ItemViewMode>('cards');
  const visibleCards = project.cards.filter(
    (item) =>
      matchesSearch(item.title, item.tags || [], searchQuery, searchFields) &&
      filterTags(item.tags || []),
  );
  const runs = [...project.runs].reverse();
  const cardIds = visibleCards.map((card) => card.id);
  const archivedCards = (project.archived_cards || []).filter(
    (item) =>
      matchesSearch(item.title, item.tags || [], searchQuery, searchFields) &&
      filterTags(item.tags || []),
  );
  const visibleIds = new Set(cardIds);
  const hiddenSelected = selected.filter((id) => !visibleIds.has(id));
  const hiddenSelectedCount = hiddenSelected.length;
  const hiddenCount = project.cards.length - visibleCards.length;
  const {providers} = useContext(ModelContext);
  const hosted = ['openai', 'google'].filter((provider) =>
    project.cards.some((card) => card.provider === provider),
  );
  const showUsage = hosted.length > 0 || hiddenCount > 0;
  const allCardsSelected = selectionState(cardIds, selected).all;
  return (
    <>
      <>
        <div className="board-toolbar-container">
          <div className="toolbar board-toolbar">
            <div className="board-heading">
              <h2>
                {t('workspace.generationCards')} <span>{formatNumber(visibleCards.length)}</span>
              </h2>
              <button
                type="button"
                disabled={!presetCatalogReady}
                onClick={newCard}
                aria-label={t('workspace.addGenerationCard')}
              >
                <Plus size={16} aria-hidden="true" />
                {t('workspace.addBoardCard')}
              </button>
            </div>
            <div className="actions board-toolbar-actions">
              <ItemViewToggle view={view} onChange={setView} />
              <button
                type="button"
                className="secondary"
                aria-label={t('manageTags.title')}
                onClick={openTags}
              >
                <Tag size={16} aria-hidden="true" />
                {t('manageTags.short')}
              </button>
              <button
                type="button"
                className="select-all-cards"
                disabled={!cardIds.length}
                onClick={() =>
                  setSelected((current) =>
                    allCardsSelected
                      ? current.filter((id) => !cardIds.includes(id))
                      : [...new Set([...current, ...selectAllCards(cardIds)])],
                  )
                }
              >
                {t(allCardsSelected ? 'workspace.deselectAllCards' : 'workspace.selectAllCards')}
              </button>
              <RunAllButton
                key={project.id}
                describedBy={showUsage ? 'board-batch-usage' : undefined}
                projectId={project.id}
                cardIds={project.cards.map((c) => c.id)}
                runs={project.runs}
                busy={busy}
                onRun={async (missing) => {
                  setError('');
                  setBusy(true);
                  try {
                    await run(
                      project.cards.map((c) => c.id),
                      true,
                      missing,
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
                onError={setError}
              />
              <div className="selected-run-actions">
                <button
                  className="secondary"
                  aria-describedby={hiddenSelectedCount ? 'board-hidden-selection' : undefined}
                  disabled={busy || !selected.length}
                  onClick={() => void act(() => run(selected))}
                >
                  <Play size={15} />
                  {t('workspace.runSelected', {
                    count: selected.length,
                    number: formatNumber(selected.length),
                  })}
                </button>
                <SelectedCardActions
                  linked={project.variant?.mode === 'linked'}
                  linkedVersion={project.linked_version}
                  key={'selected-' + project.id}
                  selected={selected}
                  cards={project.cards}
                  busy={busy}
                  onDownload={(restoreFocus) =>
                    void act(async () => {
                      try {
                        await downloadSelectedCards();
                      } finally {
                        restoreFocus();
                      }
                    })
                  }
                  onDownloadAs={(restoreFocus) =>
                    setSelectedExport({
                      projectId: project.id,
                      ids: [...selected],
                      restoreFocus,
                    })
                  }
                  onEditExportOptions={(restoreFocus) => {
                    const ids = [...selected];
                    const baseVersions = Object.fromEntries(
                      project.cards
                        .filter((item) => ids.includes(item.id))
                        .map((item) => [item.id, item.edit_version || '']),
                    );
                    setSelectedExportEditor({
                      projectId: project.id,
                      ids,
                      baseVersions,
                      linkedVersion: project.linked_version,
                      restoreFocus,
                      options: selectedBatchExportOptions(),
                    });
                  }}
                  onResetExportOptions={(restoreFocus) =>
                    void act(async () => {
                      try {
                        await applySelectedExportOptions(null);
                      } finally {
                        window.setTimeout(restoreFocus, 0);
                      }
                    })
                  }
                  onTag={async (tag, version) => {
                    setBusy(true);
                    try {
                      await api('/projects/' + project.id + '/cards/batch-tags', 'POST', {
                        card_ids: selected,
                        tag,
                        ...(project.variant?.mode === 'linked' ? {expected_version: version} : {}),
                      });
                      await refresh(project.id);
                      setNotice(new InterfaceError('workspace.tagAdded'));
                    } finally {
                      setBusy(false);
                    }
                  }}
                  onDelete={async (version) => {
                    setBusy(true);
                    try {
                      await api('/projects/' + project.id + '/cards/batch-delete', 'POST', {
                        card_ids: selected,
                        ...(project.variant?.mode === 'linked' ? {expected_version: version} : {}),
                      });
                      if (getActiveProject() === project.id) setSelected([]);
                      await refresh(project.id);
                      setNotice(new InterfaceError('workspace.selectedDeleted'));
                    } finally {
                      setBusy(false);
                    }
                  }}
                  onSaveCards={async (include_connection, decisions, version) => {
                    setBusy(true);
                    try {
                      let counts: {new: number; revision: number; skip: number};
                      try {
                        counts = await api(
                          '/projects/' + project.id + '/cards/batch-save-review',
                          'POST',
                          {
                            decisions,
                            include_connection,
                            ...(project.variant?.mode === 'linked'
                              ? {expected_version: version}
                              : {}),
                          },
                        );
                      } catch (error) {
                        await refresh(project.id);
                        throw error;
                      }
                      await refresh(project.id);
                      setNotice(
                        new InterfaceError(
                          counts.new + counts.revision
                            ? 'workspace.selectedSaved'
                            : 'workspace.selectedSaveSkipped',
                        ),
                      );
                    } finally {
                      setBusy(false);
                    }
                  }}
                  onSaveTemplate={async (name, parent_policy, version) => {
                    setBusy(true);
                    try {
                      await api('/projects/' + project.id + '/cards/batch-template', 'POST', {
                        card_ids: selected,
                        name,
                        parent_policy,
                        ...(project.variant?.mode === 'linked' ? {expected_version: version} : {}),
                      });
                      await refresh(project.id);
                      setNotice(new InterfaceError('workspace.templateSaved'));
                    } finally {
                      setBusy(false);
                    }
                  }}
                />
              </div>
              {selectedExport?.projectId === project.id && (
                <ProjectExportDialog
                  projectId={project.id}
                  cards={project.cards}
                  assets={project.assets}
                  runs={project.runs}
                  defaultOptions={studioExportOptions}
                  selectedIds={selectedExport.ids}
                  onClose={() => setSelectedExport(null)}
                  onRestoreFocus={selectedExport.restoreFocus}
                />
              )}
            </div>
          </div>
          {showUsage && (
            <p id="board-batch-usage" className="batch-usage">
              {t('workspace.usage.all', {
                count: project.cards.length,
                number: formatNumber(project.cards.length),
              })}{' '}
              {hiddenCount > 0 &&
                t('workspace.usage.filtered', {
                  count: hiddenCount,
                  number: formatNumber(hiddenCount),
                })}
              {hosted.length > 0 && (
                <>
                  {' '}
                  {t('workspace.usage.batch')}{' '}
                  {hosted.map((provider) => (
                    <PricingLink key={provider} provider={provider} />
                  ))}
                </>
              )}
            </p>
          )}
          {hiddenSelectedCount > 0 && (
            <SelectionFeedback
              id="board-hidden-selection"
              selectedCount={selected.length}
              hiddenCount={hiddenSelectedCount}
              onClear={() => setSelected((current) => current.filter((id) => visibleIds.has(id)))}
            />
          )}
        </div>
        {(searchQuery.trim() || !filterTags([])) &&
          !visibleCards.length &&
          !archivedCards.length && <p className="muted">{t('workspace.search.noResults')}</p>}
        <div className={'card-grid' + (view === 'list' ? ' item-list' : '')}>
          {visibleCards.map((c, i) => {
            const cardRuns = runs.filter((run) => run.card_id === c.id);
            const latestRun = cardRuns[0];
            const latestGeneration = cardRuns.find((run) => run.origin !== 'upload');
            const activeRun =
              latestRun?.origin === 'upload'
                ? cardRuns.find(
                    (run) =>
                      ['queued', 'waiting', 'running'].includes(run.status) ||
                      (run === latestGeneration && run.status === 'blocked'),
                  )
                : undefined;
            const unsuccessfulRun =
              latestRun?.origin === 'upload' && !activeRun
                ? cardRuns.find(
                    (run) =>
                      (run.status === 'failed' || run.status === 'interrupted') &&
                      latestRun.active_run_ids_at_upload?.includes(run.id),
                  )
                : undefined;
            const r = activeRun ?? unsuccessfulRun ?? latestRun;
            const img = cardMainImage(c, project.runs, project.assets);
            const cardReferences = referencesForCard(c.id);
            const preview = r && cardShowsLivePreview(c, r) ? r : undefined;
            const status = r ? statusLabel(r.status) : t('workspace.readyToCreate');
            const providerBadge = (
              <span className="provider-badge">
                {isCustomProvider(c.provider)
                  ? (providers.find((p) => p.id === c.provider)?.name ??
                    t('providerSetup.cards.removed'))
                  : t(
                      c.provider === 'google'
                        ? 'workspace.googleImages'
                        : c.provider === 'openai'
                          ? 'workspace.openaiImages'
                          : 'workspace.comfyui',
                    )}
              </span>
            );
            const statusOnlyMessage =
              r &&
              ((r.status === 'completed' && (r.message === 'Complete' || r.origin === 'upload')) ||
                (r.status === 'queued' && r.message === 'Queued' && r.percent == null) ||
                (r.status === 'cancelled' && r.message === 'Cancelled'));
            return (
              <article className="generation-card" key={c.id}>
                <div className={'card-art art-' + (i % 4)}>
                  {preview ? (
                    <img
                      src={'/api/runs/' + preview.id + '/preview?v=' + preview.preview_version}
                      alt={t('workspace.previewOf', {title: c.title})}
                    />
                  ) : img ? (
                    <button
                      type="button"
                      className="card-image-button"
                      aria-label={t('workspace.viewImage', {title: c.title})}
                      onClick={() =>
                        setViewing({
                          id: img,
                          title: c.title,
                          cardId: c.id,
                          projectId: project.id,
                          outputIds: runs
                            .filter((run) => run.card_id === c.id)
                            .flatMap((run) => run.outputs),
                        })
                      }
                    >
                      <img src={file(img)} alt={c.title} />
                    </button>
                  ) : (
                    <div className="art-placeholder">
                      <WandSparkles size={35} />
                      <span>{c.title.toUpperCase()}</span>
                      <small>{t('workspace.nextVariation')}</small>
                    </div>
                  )}
                  {runs.some((run) => run.card_id === c.id) && (
                    <VersionHistory
                      cardId={c.id}
                      title={c.title}
                      runs={project.runs}
                      assets={project.assets}
                      imageId={img}
                      busy={busy}
                      onMainImage={(id) =>
                        cardAction(
                          '/projects/' + project.id + '/cards/' + c.id + '/main-image',
                          {asset_id: id},
                          'workspace.mainImageChanged',
                        )
                      }
                    />
                  )}
                  <label className="card-check">
                    <input
                      type="checkbox"
                      aria-label={t('workspace.selectCard', {title: c.title})}
                      checked={selected.includes(c.id)}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setSelected((ids) => selectCard(ids, c.id, checked));
                      }}
                    />
                  </label>
                  <input
                    className="card-image-upload-input"
                    type="file"
                    accept="image/*"
                    aria-label={t('components.generation.uploadImage')}
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = '';
                      if (file) {
                        void act(async () => {
                          const body = new FormData();
                          body.append('file', file);
                          await api(
                            '/projects/' + project.id + '/cards/' + c.id + '/image',
                            'POST',
                            body,
                          );
                          await refresh(project.id);
                        });
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="generation-card-upload"
                    aria-label={t('components.generation.uploadImage')}
                    title={t('components.generation.uploadImage')}
                    disabled={busy}
                    onClick={(event) =>
                      event.currentTarget.parentElement
                        ?.querySelector<HTMLInputElement>('.card-image-upload-input')
                        ?.click()
                    }
                  >
                    <Upload size={19} aria-hidden="true" />
                  </button>
                  {view === 'cards' && providerBadge}
                </div>
                <div className="card-content">
                  <div className="board-card-heading">
                    <div className="card-title">
                      <div className="card-title-name">
                        <span
                          className={'card-status-dot status ' + (r?.status || 'ready')}
                          role="img"
                          aria-label={status}
                          title={status}
                        />
                        <h3>
                          {c.title}
                          <SavedIndicators status={c.saved_status} />
                        </h3>
                      </div>
                      <div className="card-title-actions">
                        <button
                          className="icon"
                          aria-label={t('workspace.editCard', {title: c.title})}
                          onClick={() => editCard(c)}
                        >
                          <Settings size={16} />
                        </button>
                        <CardOptions
                          inherited={!!c.linked?.inherited}
                          onUseAsReference={
                            img &&
                            project.assets.some(
                              (asset) =>
                                asset.id === img &&
                                ['source', 'output', 'finished'].includes(asset.role),
                            )
                              ? () => onUseAsReference(img, c.id)
                              : undefined
                          }
                          onDuplicate={presetCatalogReady ? () => duplicateCard(c) : undefined}
                          onManage={() => setSavedEditing(c)}
                          onSaveRevision={() => setSavedEditing(c)}
                          canRevise={
                            !!c.saved_source &&
                            !c.saved_status?.archived &&
                            !!(c.saved_status?.overridden || c.saved_status?.outdated)
                          }
                          title={c.title}
                          hasParent={!!c.parent_id}
                          busy={busy}
                          onDelete={async () => {
                            setBusy(true);
                            try {
                              if (project.variant?.mode === 'linked') {
                                if (!c.linked?.inherited && project.linked_children) {
                                  if (!(await removeSourceCard(project, c, t, reviewCardRemoval)))
                                    return;
                                } else {
                                  await api(
                                    '/projects/' + project.id + '/cards/batch-delete',
                                    'POST',
                                    {
                                      card_ids: [c.id],
                                      expected_version: project.linked_version,
                                    },
                                  );
                                }
                              } else if (
                                !(await removeSourceCard(project, c, t, reviewCardRemoval))
                              )
                                return;
                              await refresh(project.id);
                              setNotice(new InterfaceError('workspace.cardDeleted'));
                            } finally {
                              setBusy(false);
                            }
                          }}
                          onSave={async (include_connection, savedTitle) => {
                            setBusy(true);
                            try {
                              if (project.variant?.mode === 'linked') {
                                await api('/saved-cards/drafts', 'POST', {
                                  project_id: project.id,
                                  expected_version: project.linked_version,
                                  card_id: c.id,
                                  base_card_version: c.edit_version,
                                  card: cardContent(c),
                                  saved_title: savedTitle,
                                  include_connection,
                                });
                              } else {
                                await api('/saved-cards', 'POST', {
                                  card_id: c.id,
                                  include_connection,
                                  ...(savedTitle !== c.title ? {title: savedTitle} : {}),
                                });
                              }
                              await refresh(project.id);
                              setNotice(new InterfaceError('workspace.cardSaved'));
                            } finally {
                              setBusy(false);
                            }
                          }}
                        />
                      </div>
                    </div>
                    <div className="board-card-meta">
                      <span className={'status ' + (r?.status || 'ready')}>{status}</span>
                      {view === 'list' && providerBadge}
                    </div>
                  </div>{' '}
                  {(c.tags || []).length > 0 && (
                    <div className="card-tags">
                      {c.tags?.map((tag) => (
                        <span className="card-tag" key={tag}>
                          {tag}
                          {project.variant?.mode !== 'linked' && (
                            <button
                              type="button"
                              disabled={busy}
                              aria-label={t('workspace.removeTag', {tag, title: c.title})}
                              onClick={() =>
                                void act(async () => {
                                  await api(
                                    '/projects/' + project.id + '/cards/batch-tags',
                                    'POST',
                                    {
                                      card_ids: [c.id],
                                      tag,
                                      action: 'remove',
                                    },
                                  );
                                  await refresh(project.id);
                                })
                              }
                            >
                              <X size={12} />
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                  )}
                  <ItemViewDetails compact view={view} name={c.title}>
                    <CardReferenceStrip
                      cardId={c.id}
                      references={cardReferences}
                      busy={busy}
                      onRemoveReference={onRemoveReference}
                      onUseReference={(asset) => onUseAsReference(asset.asset_id ?? asset.id, c.id)}
                      onViewReference={(asset) =>
                        setViewing({
                          id: asset.asset_id ?? asset.id,
                          title: asset.name,
                          cardId: c.id,
                          projectId: project.id,
                          outputIds: runs
                            .filter((run) => run.card_id === c.id)
                            .flatMap((run) => run.outputs),
                        })
                      }
                    />
                    <PresetUpdate
                      card={c}
                      kind="card"
                      targetId={c.id}
                      presets={customPresets}
                      api={api}
                      disabled={busy}
                      linkedProjectId={project.variant?.mode === 'linked' ? project.id : undefined}
                      onApplied={() => refresh(project.id)}
                    />
                    {project.variant?.mode === 'linked' && (
                      <LinkedCardControls
                        project={project}
                        card={c}
                        busy={busy}
                        act={act}
                        refresh={refresh}
                      />
                    )}
                    <CardDestination card={c} />
                    <PromptPreview prompt={previewPrompt(c)} />

                    {c.parent_id && (
                      <div className="dependency">
                        {t('workspace.usesParent', {
                          title: project.cards.find((p) => p.id === c.parent_id)?.title || '',
                        })}
                      </div>
                    )}

                    {r && r.message && !statusOnlyMessage && (
                      <p className="run-message">
                        {r.percent != null
                          ? t('workspace.nodePercent', {
                              message: r.message,
                              percent: formatNumber(r.percent / 100, {style: 'percent'}),
                            })
                          : r.message}
                      </p>
                    )}
                    <div className="card-footer">
                      <GenerationControls
                        card={c}
                        title={c.title}
                        runs={project.runs}
                        imageId={img}
                        busy={busy}
                        availability={savedCardSettings}
                        imageUpload={{
                          save: async (file) => {
                            const body = new FormData();
                            body.append('file', file);
                            const result: {asset_id: string} = await api(
                              '/projects/' + project.id + '/cards/' + c.id + '/image',
                              'POST',
                              body,
                            );
                            return result.asset_id;
                          },
                          refresh: () => refresh(project.id),
                        }}
                        onGenerate={() =>
                          cardAction(
                            '/projects/' + project.id + '/cards/' + c.id + '/generate',
                            undefined,
                            'workspace.newSeriesQueued',
                          )
                        }
                        onEdit={(runId, assetId, feedback, selection) =>
                          cardAction(
                            '/runs/' + runId + '/revise',
                            {asset_id: assetId, feedback, request_only: true, ...selection},
                            'workspace.imageEditQueued',
                          )
                        }
                      />
                    </div>
                  </ItemViewDetails>
                </div>
              </article>
            );
          })}
        </div>
        <div className="tip">
          <WandSparkles size={20} />
          <p>
            <Trans
              t={t}
              i18nKey="workspace.connectedWorkflowTip"
              components={{strong: <strong />}}
            />
          </p>
        </div>
      </>
      {archivedCards.length > 0 && (
        <ArchivedCards
          cards={archivedCards}
          busy={busy}
          formatNumber={formatNumber}
          onRestore={(c) =>
            void act(async () => {
              if (
                c.parent_unavailable &&
                !window.confirm(t('workspace.restoreWithoutParent', {title: c.title}))
              )
                return;
              await api(
                '/projects/' + project.id + '/archived-cards/' + c.id + '/restore',
                'POST',
                project.variant?.mode === 'linked'
                  ? {
                      expected_version: project.linked_version,
                      base_version: c.edit_version,
                      disconnect_missing_parent: !!c.parent_unavailable,
                    }
                  : c.parent_unavailable
                    ? {disconnect_missing_parent: true}
                    : undefined,
              );
              await refresh(project.id);
              setNotice(new InterfaceError('workspace.cardRestored'));
            })
          }
          onSave={(c) =>
            void act(async () => {
              await api(
                '/projects/' + project.id + '/archived-cards/' + c.id + '/save',
                'POST',
                project.variant?.mode === 'linked'
                  ? {
                      expected_version: project.linked_version,
                      base_version: c.edit_version,
                    }
                  : undefined,
              );
              await refresh(project.id);
              setNotice(new InterfaceError('workspace.cardSaved'));
            })
          }
          onDeletePermanently={(c) => {
            if (window.confirm(t('workspace.permanentDeleteConfirmation', {title: c.title})))
              void act(async () => {
                await api('/projects/' + project.id + '/archived-cards/' + c.id, 'DELETE');
                await refresh(project.id);
                setNotice(new InterfaceError('workspace.cardPermanentlyDeleted'));
              });
          }}
        />
      )}
    </>
  );
}
