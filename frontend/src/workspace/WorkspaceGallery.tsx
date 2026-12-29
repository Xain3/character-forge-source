import {useTranslation} from 'react-i18next';
import {useRef, useState} from 'react';
import {Image as ImageIcon, Upload, Check, RefreshCw, Tag} from '../shared/icons';
import {api, file} from '../shared/api';
import {ItemViewDetails, ItemViewToggle, type ItemViewMode} from '../shared/ItemView';
import {SelectionFeedback} from '../shared/SelectionFeedback';
import {formatNumber, InterfaceError} from '../i18n/i18n';
import {FolderBrowser} from '../features/projects/FolderBrowser';
import {GenerationDetails, assetGenerationRun} from '../features/generation/GenerationDetails';
import {AssetUsage, assetUsages} from '../features/assets/AssetUsage';
import {ImageExport} from '../features/assets/ImageExport';
import {ImageTags} from '../features/assets/ImageTags';
import type {WorkspaceSearchFields} from './WorkspaceSearch';
import {generationSeries, generationVersions} from '../features/generation/versions';
import type {ImageExportOptions} from '../features/assets/imageExport';
import type {Asset, Project} from './workspaceTypes';

type Props = {
  project: Project;
  galleryAssets: Asset[];
  searchQuery: string;
  searchFields: WorkspaceSearchFields;
  filterTags: (tags: string[], known?: boolean) => boolean;
  imageTagRevision: number;
  openTags: () => void;
  versions: ReturnType<typeof generationVersions>;
  series: ReturnType<typeof generationSeries>;
  inputUsages: ReturnType<typeof assetUsages>;
  resultUsages: ReturnType<typeof assetUsages>;
  studioExportOptions: ImageExportOptions;
  act: (fn: () => Promise<unknown>) => Promise<void>;
  refresh: (id?: string) => Promise<void>;
  upload: (role: string, file: File) => Promise<void>;
  setNotice: (notice: unknown) => void;
  setFinishing: (asset: Asset) => void;
  editCardExportOptions: (id: string) => void;
  deleteAsset: (id: string, reloadFolders: () => Promise<void>) => Promise<void>;
  onUseAsReference: (asset: Asset, targetCardId?: string) => void;
  afterBulkDelete: (ids: string[], reloadFolders: () => Promise<void>) => Promise<void>;
};

export function WorkspaceGallery({
  project,
  galleryAssets,
  searchQuery,
  searchFields,
  filterTags,
  imageTagRevision,
  openTags,
  versions,
  series,
  inputUsages,
  resultUsages,
  studioExportOptions,
  act,
  refresh,
  upload,
  setNotice,
  setFinishing,
  editCardExportOptions,
  deleteAsset,
  onUseAsReference,
  afterBulkDelete,
}: Props) {
  const {t} = useTranslation();
  const uploadInput = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<ItemViewMode>('cards');
  return (
    <ImageTags
      key={project.id}
      request={api}
      projectId={project.id}
      searchQuery={searchQuery}
      searchFields={searchFields}
      workspaceFilter={filterTags}
      projectAssets={galleryAssets}
      onAssetsChanged={() => refresh(project.id)}
      revision={
        imageTagRevision +
        ':' +
        project.assets.map((a) => a.id + ':' + (a.image_tag_ids || []).join(',')).join('|')
      }
    >
      {(
        visibleIds,
        selection,
        _clearSelection,
        tagAction,
        bulkActions,
        toggleSelection,
        selectionState,
        selectedAssetIds,
      ) => (
        <FolderBrowser
          key={project.id}
          scope={project.id}
          items={galleryAssets}
          request={api}
          onContentsChanged={() => refresh(project.id)}
          inlineControls
        >
          {(galleryItems, membership, _view, reloadFolders, controls) => {
            const matches = galleryItems.filter((asset) => visibleIds.has(asset.id));
            const selectableAssetIds = matches.map((asset) => asset.id);
            const shown = new Set(selectableAssetIds);
            const hidden = selectedAssetIds.filter((id) => !shown.has(id));
            const included = hidden.filter((id) => visibleIds.has(id)).length;
            const excluded = hidden.length - included;
            return (
              <>
                <div className="gallery-toolbar">
                  <div className="gallery-scope">
                    <h2>{t('workspace.assetGallery')}</h2>
                    <span
                      role="status"
                      className="gallery-count"
                      aria-label={t('workspace.assetGalleryCount', {
                        number: formatNumber(matches.length),
                      })}
                    >
                      {formatNumber(matches.length)}
                    </span>
                  </div>
                  {controls}
                  <div className="gallery-toolbar-actions">
                    <ItemViewToggle view={view} onChange={setView} />
                    <button
                      type="button"
                      className="select-all-cards"
                      disabled={!selectableAssetIds.length}
                      onClick={() => toggleSelection(selectableAssetIds)}
                    >
                      {t(
                        selectionState(selectableAssetIds)
                          ? 'imageTags.deselectAll'
                          : 'imageTags.selectAll',
                      )}
                    </button>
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
                      className="primary"
                      onClick={() => uploadInput.current?.click()}
                    >
                      <Upload size={16} />
                      {t('workspace.uploadArtwork')}
                    </button>
                    <input
                      ref={uploadInput}
                      aria-label={t('workspace.uploadArtwork')}
                      type="file"
                      accept="image/*"
                      hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f)
                          void act(async () => {
                            await upload('source', f);
                            setNotice(new InterfaceError('workspace.artworkAdded'));
                          });
                      }}
                    />
                  </div>
                </div>
                <SelectionFeedback
                  className="selection-feedback-surface gallery-hidden-selection"
                  selectedCount={selectedAssetIds.length}
                  hiddenCount={hidden.length}
                  onClear={() => toggleSelection(hidden)}
                  clearLabel={t('imageTags.clearHiddenSelection')}
                  detail={
                    <>
                      {included > 0 && (
                        <span>{t('imageTags.hiddenSelected', {count: included})}</span>
                      )}
                      {excluded > 0 && (
                        <span>{t('imageTags.filteredSelected', {count: excluded})}</span>
                      )}
                    </>
                  }
                />
                {bulkActions((ids) => afterBulkDelete(ids, reloadFolders))}
                {!galleryAssets.length ? (
                  <div className="empty">
                    <ImageIcon size={38} />
                    <h3>{t('workspace.galleryWaiting')}</h3>
                    <p>{t('workspace.galleryEmptyHelp')}</p>
                  </div>
                ) : null}
                <div className={'gallery project-gallery' + (view === 'list' ? ' item-list' : '')}>
                  {!matches.length && galleryItems.length > 0 && (
                    <p className="muted">{t('imageTags.noResults')}</p>
                  )}
                  {matches.map((a) => {
                    const r = project.runs.find((r) => r.outputs.includes(a.id));
                    const generationRun = r || assetGenerationRun(a, project.assets, project.runs);
                    const version = a.run_id ? versions.get(a.run_id) : undefined;
                    return (
                      <article key={a.id}>
                        <div className="gallery-image">
                          <img src={file(a.id)} alt={a.name} />
                          {selection(a.id, a.name)}
                        </div>
                        <div className="gallery-info">
                          <div className="gallery-heading">
                            <h3>
                              {a.name}
                              {version && (
                                <span className="generation-version">
                                  {t(
                                    a.run_id && (series.get(a.run_id) || 1) > 1
                                      ? 'workspace.generationSeriesVersion'
                                      : 'workspace.generationVersion',
                                    {
                                      series: formatNumber(
                                        a.run_id ? series.get(a.run_id) || 1 : 1,
                                      ),
                                      version: formatNumber(version),
                                    },
                                  )}
                                </span>
                              )}
                            </h3>
                            <GenerationDetails
                              title={a.name}
                              asset={a}
                              run={generationRun}
                              onUseAsReference={() => onUseAsReference(a, generationRun?.card_id)}
                              onDelete={() => {
                                if (
                                  window.confirm(
                                    t('workspace.deleteGalleryImageConfirmation', {
                                      name: a.name,
                                    }),
                                  )
                                )
                                  void act(async () => {
                                    await deleteAsset(a.id, reloadFolders);
                                  });
                              }}
                            />
                          </div>
                          <ItemViewDetails compact view={view} name={a.name}>
                            <div className="asset-usage-panel">
                              <div className="asset-usage-line">
                                <span>{t('workspace.assetUsage.usedIn')}</span>
                                <AssetUsage
                                  name={a.name}
                                  kind="result"
                                  usage={resultUsages.get(a.id)}
                                  versions={versions}
                                  series={series}
                                />
                              </div>
                              <div className="asset-usage-line asset-usage-reference">
                                <span>{t('workspace.assetUsage.asReference')}</span>
                                <AssetUsage
                                  name={a.name}
                                  kind="input"
                                  usage={inputUsages.get(a.id)}
                                  versions={versions}
                                  series={series}
                                />
                              </div>
                            </div>
                            {r && r.selected !== a.id && (
                              <div className="asset-use-result">
                                <button
                                  onClick={() =>
                                    void act(async () => {
                                      await api('/runs/' + r.id + '/select/' + a.id, 'POST');
                                      await refresh();
                                    })
                                  }
                                >
                                  <Check size={14} />
                                  {t('workspace.useResult')}
                                </button>
                              </div>
                            )}
                            <div className="actions">
                              <button onClick={() => setFinishing(a)}>
                                {t('workspace.tokenTools')}
                              </button>
                              {(() => {
                                const run =
                                  r || assetGenerationRun(a, project.assets, project.runs);
                                const target = project.cards.find(
                                  (card) => card.id === run?.card_id,
                                );
                                return (
                                  <ImageExport
                                    id={a.id}
                                    downloadLabel={t('workspace.downloadAsset', {
                                      name: a.name,
                                    })}
                                    options={{
                                      ...studioExportOptions,
                                      ...target?.export_options,
                                    }}
                                    onConfigureExport={
                                      target ? () => editCardExportOptions(target.id) : undefined
                                    }
                                  />
                                );
                              })()}
                            </div>
                            {r && (
                              <form
                                className="revision"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  const f = e.currentTarget;
                                  const feedback = new FormData(f).get('feedback') as string;
                                  void act(async () => {
                                    await api('/runs/' + r.id + '/revise', 'POST', {
                                      asset_id: a.id,
                                      feedback,
                                    });
                                    f.reset();
                                    setNotice(new InterfaceError('workspace.revisionQueued'));
                                    await refresh();
                                  });
                                }}
                              >
                                <input
                                  name="feedback"
                                  aria-label={t('workspace.revisionFeedback')}
                                  placeholder={t('workspace.revisionPlaceholder')}
                                  required
                                />
                                <button
                                  title={t('workspace.generateRevision')}
                                  aria-label={t('workspace.generateRevision')}
                                >
                                  <RefreshCw size={15} />
                                </button>
                              </form>
                            )}
                            <div className="folder-item-action">
                              {membership(a)}
                              {tagAction(a)}
                            </div>
                          </ItemViewDetails>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </>
            );
          }}
        </FolderBrowser>
      )}
    </ImageTags>
  );
}
