import React, {useEffect, useRef, useState} from 'react';
import {ChevronRight, Plus} from '../../shared/icons';
import {useTranslation} from 'react-i18next';
import i18n, {formatNumber, InterfaceError} from '../../i18n/i18n';
import {SavedCardEditor} from './SavedCardEditor';
import {CharacterMarker, useMarkerDescription, type Marker} from '../projects/CharacterMarker';
import type {SavedCopy, SavedDetail} from './savedCards';
import type {CardSettingsContext} from './SavedCardSettings';
import {PresetUpdate} from './PresetUpdate';
import type {PrimitivePreset} from './PrimitivePresets';
import {useSavedCardAddLabel} from './useSavedCardAddLabel';
import type {ProjectSummary} from '../../workspace/workspaceTypes';
import {matchesSearch, type WorkspaceSearchFields} from '../../workspace/WorkspaceSearch';
export {LayoutTemplates} from './LayoutTemplates';

type Card = {id: string; title: string; parent_id: string | null};
type Project = {
  id: string;
  name?: string;
  display_name?: string | null;
  cards: Card[];
  variant?: {mode: string};
  linked_version?: string;
};
type SavedCard = SavedDetail;
type Props = {
  searchQuery?: string;
  searchFields?: WorkspaceSearchFields;
  filterTags?: (tags: string[]) => boolean;
  project: Project;
  projects: ProjectSummary[];
  busy: boolean;
  api: (path: string, method?: string, body?: unknown) => Promise<unknown>;
  act: (fn: () => Promise<unknown>) => Promise<void>;
  refresh: () => Promise<void>;
  notify: (message: InterfaceError) => void;
  showBoard: () => void;
  destinationMarker?: Marker;
  startSelection: (source: 'character' | 'template') => void;
  defaults: Record<string, unknown>;
  settingsContext?: CardSettingsContext;
  presets?: PrimitivePreset[];
};

export function SavedCards({
  searchQuery = '',
  searchFields = 'name',
  filterTags = () => true,
  project,
  projects,
  busy,
  api,
  act,
  refresh,
  notify,
  showBoard,
  destinationMarker,
  startSelection,
  defaults,
  settingsContext,
  presets = [],
}: Props) {
  const {t} = useTranslation(undefined, {i18n});
  const describeMarker = useMarkerDescription();
  const [saved, setSaved] = useState<SavedCard[]>([]),
    [loaded, setLoaded] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false),
    [editing, setEditing] = useState<SavedCopy | null>(null),
    [revisions, setRevisions] = useState<Record<string, number>>({});
  const providerLabel = (provider: string) =>
    provider === 'openai' ? 'OpenAI Images' : provider === 'comfyui' ? 'ComfyUI' : provider;
  const visibleSaved = saved.filter(
    (item) =>
      matchesSearch(item.card.title, item.card.tags || [], searchQuery, searchFields) &&
      filterTags(item.card.tags || []),
  );
  async function load() {
    const items = (await api(
      includeArchived ? '/saved-cards?include_archived=true' : '/saved-cards',
    )) as SavedCard[];
    setSaved(items);
    setLoaded(true);
  }
  const loadRef = useRef(load);
  loadRef.current = load;
  const actRef = useRef(act);
  actRef.current = act;
  useEffect(() => {
    void actRef.current(() => loadRef.current());
  }, [includeArchived]);
  const {rowRef, fullLabel, accessibleLabel, label} = useSavedCardAddLabel(
    project,
    projects,
    visibleSaved[0]?.id,
    destinationMarker,
  );
  return (
    <section className="template-controls">
      <div className="saved-library-actions">
        <button type="button" onClick={() => startSelection('character')}>
          {t('components.savedCards.addFromCharacter')}
          <ChevronRight size={16} />
        </button>
        <button type="button" onClick={() => startSelection('template')}>
          {t('components.savedCards.addFromTemplate')}
          <ChevronRight size={16} />
        </button>
        <button
          type="button"
          onClick={() =>
            setEditing({
              id: 'new',
              title: '',
              prompt: '',
              provider: 'openai',
              parameters: defaults,
              workflow_id: null,
              parent_id: null,
            })
          }
        >
          <Plus size={16} />
          {t('components.savedCards.createNew')}
        </button>
      </div>
      {loaded && (searchQuery.trim() || saved.length > 0) && !visibleSaved.length && (
        <p className="muted">{t('workspace.search.noResults')}</p>
      )}
      {loaded &&
        (saved.length === 0 ? (
          <p className="muted">{t('components.savedCards.empty')}</p>
        ) : (
          <div className="saved-card-list">
            {visibleSaved.map((item, index) => (
              <article className="model-manager-row saved-library-card" key={item.id}>
                <div className="saved-library-heading">
                  <h3>{item.card.title}</h3>
                  <span className="saved-library-status">
                    {item.archived
                      ? t('components.savedHistory.archivedLabel')
                      : t('components.savedHistory.revisionBadge', {
                          number: formatNumber(item.revision || 1),
                        })}
                  </span>
                </div>
                <p className="muted">
                  {item.connection_metadata
                    ? t('components.savedCards.connection', {
                        provider: providerLabel(item.card.provider),
                        title: item.connection_metadata.parent_card.title,
                      })
                    : providerLabel(item.card.provider)}
                </p>
                <p>{item.card.prompt}</p>
                <p className="muted">{t('components.savedHistory.historyHelp')}</p>
                {!item.archived && (
                  <PresetUpdate
                    card={item.card}
                    kind="saved"
                    targetId={item.id}
                    presets={presets}
                    api={api}
                    disabled={busy}
                    onApplied={async () => {
                      await load();
                      await refresh();
                    }}
                  />
                )}
                <label>
                  {t('components.savedHistory.revision')}
                  <select
                    value={revisions[item.id] || item.revision || 1}
                    onChange={(e) =>
                      setRevisions((values) => ({...values, [item.id]: Number(e.target.value)}))
                    }
                  >
                    {[...(item.revisions || [{revision: 1}])].reverse().map((rev) => (
                      <option key={rev.revision} value={rev.revision}>
                        {t(
                          rev.revision === (item.revision || 1)
                            ? 'components.savedHistory.latestRevision'
                            : 'components.layouts.revisionNumber',
                          {number: formatNumber(rev.revision)},
                        )}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="actions" ref={index === 0 ? rowRef : undefined}>
                  <button
                    type="button"
                    className="saved-card-add-button"
                    aria-label={accessibleLabel}
                    aria-description={describeMarker(destinationMarker)}
                    title={fullLabel}
                    disabled={busy || item.archived}
                    onClick={() =>
                      void act(async () => {
                        const number = revisions[item.id] || item.revision || 1;
                        await api(
                          '/projects/' + project.id + '/saved-cards/' + item.id,
                          'POST',
                          project.variant?.mode === 'linked'
                            ? {revision: number, expected_version: project.linked_version}
                            : number === (item.revision || 1)
                              ? undefined
                              : {revision: number},
                        );
                        await refresh();
                        notify(new InterfaceError('components.savedCards.added'));
                        showBoard();
                      })
                    }
                  >
                    <CharacterMarker marker={destinationMarker} />
                    <span className="saved-card-add-label">{label}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const rev = revisions[item.id] || item.revision || 1;
                      const selected =
                        item.revisions?.find((version) => version.revision === rev)?.card ||
                        item.card;
                      setEditing({
                        ...selected,
                        id: item.id,
                        parent_id: null,
                        saved_source: {saved_card_id: item.id, revision: rev},
                      });
                    }}
                  >
                    {t('components.savedHistory.inspect')}
                  </button>
                  {item.archived ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          await api('/saved-cards/' + item.id + '/restore', 'POST');
                          await load();
                          await refresh();
                        })
                      }
                    >
                      {t('components.savedHistory.restoreSource')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="danger"
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm(t('components.savedCards.confirmDelete')))
                          void act(async () => {
                            await api('/saved-cards/' + item.id, 'DELETE');
                            await load();
                            await refresh();
                            notify(new InterfaceError('components.savedCards.deleted'));
                          });
                      }}
                    >
                      {t('components.savedCards.delete')}
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        ))}
      <label className="saved-library-archived">
        <input
          type="checkbox"
          checked={includeArchived}
          onChange={(e) => setIncludeArchived(e.target.checked)}
        />
        {t('components.savedHistory.includeArchived')}
      </label>
      {editing && (
        <SavedCardEditor
          key={editing.id}
          card={editing}
          api={api}
          settingsContext={settingsContext}
          libraryMode
          createMode={editing.id === 'new'}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            await load();
            await refresh();
            notify(new InterfaceError('components.savedHistory.saved'));
          }}
        />
      )}
    </section>
  );
}
