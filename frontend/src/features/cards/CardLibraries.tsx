import {LibraryCardPreview} from './LibraryCardPreview';
import {VariableDialog} from './PromptVariables';
import {variableLabels, type PromptValues} from './promptVariables';
import React, {useContext, useEffect, useRef, useState} from 'react';
import {Plus, Tag} from '../../shared/icons';
import {useTranslation} from 'react-i18next';
import i18n, {formatNumber, InterfaceError} from '../../i18n/i18n';
import {SavedCardEditor} from './SavedCardEditor';
import {CardSelectionDialog, type CardProject} from './CardSelectionDialog';
import {
  TemplateRevision,
  templateCards,
  type Template,
  type TemplateDetail,
} from './TemplateRevision';
import {CharacterMarker, useMarkerDescription, type Marker} from '../projects/CharacterMarker';
import type {SavedCopy, SavedDetail} from './savedCards';
import type {CardSettingsContext} from './SavedCardSettings';
import {PresetUpdate} from './PresetUpdate';
import type {PrimitivePreset} from './PrimitivePresets';
import {useSavedCardAddLabel} from './useSavedCardAddLabel';
import {isCustomProvider, ModelContext} from '../../shared/modelChoices';
import type {ProjectSummary} from '../../workspace/workspaceTypes';
import {matchesSearch, type WorkspaceSearchFields} from '../../workspace/WorkspaceSearch';
export {LayoutTemplates} from './LayoutTemplates';

type LibrarySource =
  | {kind: 'character'; project: CardProject}
  | {kind: 'template'; templates: Template[]; detail: TemplateDetail; revision: number};
type Project = CardProject & {name?: string; display_name?: string | null};
type SavedCard = SavedDetail;
type Props = {
  openTags?: () => void;
  savedTagVersion?: number;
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
  defaults: Record<string, unknown>;
  settingsContext?: CardSettingsContext;
  presets?: PrimitivePreset[];
};

export function SavedCards({
  openTags,
  savedTagVersion,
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
  defaults,
  settingsContext,
  presets = [],
}: Props) {
  const {t} = useTranslation(undefined, {i18n});
  const [source, setSource] = useState<LibrarySource | null>(null);
  const pickerOpener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!busy && !source) {
      pickerOpener.current?.focus();
      pickerOpener.current = null;
    }
  }, [busy, source]);
  const describeMarker = useMarkerDescription();
  const {providers} = useContext(ModelContext);
  const [saved, setSaved] = useState<SavedCard[]>([]),
    [loaded, setLoaded] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false),
    [editing, setEditing] = useState<SavedCopy | null>(null),
    [revisions, setRevisions] = useState<Record<string, number>>({});
  const providerLabel = (provider: string) =>
    provider === 'openai'
      ? 'OpenAI Images'
      : provider === 'comfyui'
        ? 'ComfyUI'
        : provider === 'google'
          ? t('workspace.googleImages')
          : isCustomProvider(provider)
            ? (providers.find((p) => p.id === provider)?.name ?? t('providerSetup.cards.removed'))
            : provider;
  const visibleSaved = saved
    .map((item) => {
      const version = item.revisions?.find((entry) => entry.revision === revisions[item.id]);
      return {
        item,
        selected: version?.card ?? item.card,
        revision: version?.revision ?? item.revision ?? 1,
        connection: version ? version.connection_metadata : item.connection_metadata,
      };
    })
    .filter(
      ({selected}) =>
        matchesSearch(selected.title, selected.tags || [], searchQuery, searchFields) &&
        filterTags(selected.tags || []),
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
  }, [includeArchived, savedTagVersion]);
  function openTemplate(id = 'basic', available?: Template[]) {
    void act(async () => {
      const templates = available ?? ((await api('/card-templates')) as Template[]);
      const detail = (await api('/card-templates/' + encodeURIComponent(id))) as TemplateDetail;
      setSource({kind: 'template', templates, detail, revision: detail.revision});
    });
  }

  async function addSelection(from: LibrarySource, ids: string[], includeConnections: boolean) {
    if (from.kind === 'character') {
      await api('/projects/' + from.project.id + '/cards/batch-save', 'POST', {
        card_ids: ids,
        include_connection: includeConnections,
        ...(from.project.variant?.mode === 'linked'
          ? {expected_version: from.project.linked_version}
          : {}),
      });
    } else {
      await api('/card-templates/' + encodeURIComponent(from.detail.id) + '/saved-cards', 'POST', {
        card_ids: ids,
        revision: from.revision,
      });
    }
    setSource(null);
    await load();
    await refresh();
    notify(new InterfaceError('components.savedCards.selectionSaved'));
  }

  const [pending, setPending] = useState<{id: string; revision: number; prompt: string} | null>(
    null,
  );
  function addCard(id: string, revision?: number, prompt_values?: PromptValues) {
    void act(async () => {
      await api(
        '/projects/' + project.id + '/saved-cards/' + id,
        'POST',
        revision
          ? {
              revision,
              prompt_values,
              ...(project.variant?.mode === 'linked'
                ? {expected_version: project.linked_version}
                : {}),
            }
          : undefined,
      );
      setPending(null);
      await refresh();
      notify(new InterfaceError('components.savedCards.added'));
      showBoard();
    });
  }
  const {rowRef, fullLabel, accessibleLabel, label} = useSavedCardAddLabel(
    project,
    projects,
    visibleSaved[0]?.item.id,
    destinationMarker,
  );
  return (
    <section className="template-controls saved-library">
      {pending && (
        <VariableDialog
          prompt={pending.prompt}
          busy={busy}
          cancel={() => setPending(null)}
          confirm={(values) => addCard(pending.id, pending.revision, values)}
        />
      )}
      <div className="card-library-toolbar">
        <h2 aria-label={t('components.savedCards.heading')}>
          {t('components.savedCards.heading')}{' '}
          {loaded && (
            <span className="card-library-count">{formatNumber(visibleSaved.length)}</span>
          )}
        </h2>
        <div className="saved-library-options">
          <label className="saved-library-archived">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
            />
            {t('components.savedHistory.includeArchived')}
          </label>
          {openTags && (
            <button
              type="button"
              className="secondary"
              aria-label={t('manageTags.title')}
              aria-haspopup="dialog"
              disabled={busy}
              onClick={openTags}
            >
              <Tag size={16} aria-hidden="true" />
              {t('manageTags.short')}
            </button>
          )}
        </div>
        <div className="saved-library-actions">
          <button
            type="button"
            aria-haspopup="dialog"
            disabled={busy}
            onClick={(event) => {
              pickerOpener.current = event.currentTarget;
              setSource({kind: 'character', project});
            }}
          >
            {t('components.savedCards.addFromCharacter')}
          </button>
          <button
            type="button"
            aria-haspopup="dialog"
            disabled={busy}
            onClick={(event) => {
              pickerOpener.current = event.currentTarget;
              openTemplate();
            }}
          >
            {t('components.savedCards.addFromTemplate')}
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() =>
              setEditing({
                id: 'new',
                title: '',
                prompt: '',
                provider: settingsContext?.newCardProvider || 'openai',
                parameters:
                  settingsContext?.newCardProvider && settingsContext.newCardProvider !== 'openai'
                    ? {}
                    : defaults,
                workflow_id: null,
                parent_id: null,
              })
            }
          >
            <Plus size={16} aria-hidden="true" />
            {t('components.savedCards.createNew')}
          </button>
        </div>
      </div>
      {source && (
        <CardSelectionDialog
          key={source.kind === 'template' ? `${source.detail.id}:${source.revision}` : source.kind}
          source={
            source.kind === 'character'
              ? {kind: source.kind, project: source.project, destination: 'library'}
              : {
                  kind: source.kind,
                  cards: templateCards(source.detail, source.revision) ?? [],
                  destination: 'library',
                }
          }
          workflows={settingsContext?.workflows ?? []}
          busy={busy}
          onCancel={() => setSource(null)}
          onConfirm={({ids, includeConnections}) =>
            void act(() => addSelection(source, ids, includeConnections))
          }
        >
          {source.kind === 'template' && (
            <div className="two-col">
              <label>
                {t('components.savedCards.cardSet')}
                <select
                  disabled={busy}
                  value={source.detail.id}
                  onChange={(event) => openTemplate(event.target.value, source.templates)}
                >
                  {source.templates.map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.builtin && template.id === 'basic'
                        ? t('components.layouts.basic')
                        : template.name}
                    </option>
                  ))}
                </select>
              </label>
              <TemplateRevision
                detail={source.detail}
                revision={source.revision}
                disabled={busy}
                onChange={(revision) => setSource({...source, revision})}
              />
            </div>
          )}
        </CardSelectionDialog>
      )}
      {loaded && saved.length > 0 && !visibleSaved.length && (
        <p className="muted">{t('workspace.search.noResults')}</p>
      )}
      {loaded &&
        (saved.length === 0 ? (
          <p className="muted">{t('components.savedCards.empty')}</p>
        ) : (
          <div className="saved-card-list">
            {visibleSaved.map(({item, selected, revision, connection}, index) => {
              return (
                <article className="model-manager-row saved-library-card" key={item.id}>
                  <div className="saved-library-heading">
                    <h3>{selected.title}</h3>
                    <span className="saved-library-status">
                      {item.archived
                        ? t('components.savedHistory.archivedLabel')
                        : t('components.savedHistory.revisionBadge', {
                            number: formatNumber(revision),
                          })}
                    </span>
                  </div>
                  <p className="muted">
                    {connection
                      ? t('components.savedCards.connection', {
                          provider: providerLabel(selected.provider),
                          title: connection.parent_card.title,
                        })
                      : providerLabel(selected.provider)}
                  </p>
                  <LibraryCardPreview key={revision} card={selected} />
                  {!item.archived && revision === item.revision && (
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
                  {(item.revisions?.length ?? 0) > 1 && (
                    <label>
                      {t('components.savedHistory.revision')}
                      <select
                        value={revision}
                        onChange={(e) =>
                          setRevisions((values) => ({...values, [item.id]: Number(e.target.value)}))
                        }
                      >
                        {[...item.revisions].reverse().map((rev) => (
                          <option key={rev.revision} value={rev.revision}>
                            {rev.name ||
                              t(
                                rev.revision === (item.revision || 1)
                                  ? 'components.savedHistory.latestRevision'
                                  : 'components.layouts.revisionNumber',
                                {number: formatNumber(rev.revision)},
                              )}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="actions" ref={index === 0 ? rowRef : undefined}>
                    <button
                      type="button"
                      className="saved-card-add-button"
                      aria-label={accessibleLabel}
                      aria-description={describeMarker(destinationMarker)}
                      title={fullLabel}
                      disabled={busy || item.archived}
                      onClick={() => {
                        if (variableLabels([selected]).length)
                          setPending({id: item.id, revision, prompt: selected.prompt});
                        else
                          addCard(
                            item.id,
                            revision === (item.revision || 1) && project.variant?.mode !== 'linked'
                              ? undefined
                              : revision,
                          );
                      }}
                    >
                      <CharacterMarker marker={destinationMarker} />
                      <span className="saved-card-add-label">{label}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setEditing({
                          ...selected,
                          id: item.id,
                          parent_id: null,
                          saved_source: {saved_card_id: item.id, revision},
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
              );
            })}
          </div>
        ))}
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
