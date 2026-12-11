import {ImageSearchDialog} from './features/assets/ImageSearchDialog';
import {lazy, useEffect, useRef, useState} from 'react';
import {formatNumber, formatList, interfaceError, InterfaceError} from './i18n/i18n';
import {Trans, useTranslation} from 'react-i18next';
import {
  Flame,
  Plus,
  Settings,
  Layers,
  Grid2X2,
  Bookmark,
  History,
  Image as ImageIcon,
  X,
  WandSparkles,
  Trash2,
  CircleHelp,
  Info,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Wrench,
} from './shared/icons';

// Keep shared styles eager and in their established order while optional views load lazily.
import './features/cards/SavedCardEditor';
import './features/cards/PresetUpdate';
import './workspace/WorkspaceSearch';
import './styles/layout-templates.css';
import './styles/card-options.css';
// Keep board feature styles in their original cascade positions.
import './styles/menu.css';
import './styles/run-all.css';
import './styles/image-viewer.css';
import {CardExportOptionsDialog} from './features/assets/ImageExport';
import {ProjectExport} from './features/projects/ProjectExport';
import {defaultExportOptions, type ImageExportOptions} from './features/assets/imageExport';
import './styles/selected-card-actions.css';
import {SavedCardEditor} from './features/cards/SavedCardEditor';
import {cardContent, type SavedCopy} from './features/cards/savedCards';
import {ThemeModeButton} from './features/settings/ThemeModeButton';
import {cardMainImage, generationSeries, generationVersions} from './features/generation/versions';
import {GenerationControls, VersionHistory} from './features/generation/GenerationControls';
import {CharacterLibrary, type CharacterLibraryHandle} from './features/projects/CharacterLibrary';
import {FolderBrowser} from './features/projects/FolderBrowser';
import {assetUsages} from './features/assets/AssetUsage';
import type {PrimitivePreset} from './features/cards/PrimitivePresets';
import './styles/primitive-presets.css';
import './styles/primitive-reset.css';
import './styles/preset-update.css';

import {retainCards} from './features/cards/cardSelection';
import type {TagRename, TagType} from './features/assets/ImageTags';
import {caseFold} from './shared/caseFold';
import type {Rule} from './features/assets/tagRules';
import './styles/image-tags.css';
import {
  WorkspaceSearch,
  WorkspaceSearchResult,
  matchesSearch,
  type WorkspaceSearchItem,
  type WorkspaceSearchFields,
  type WorkspaceSection,
  sectionKeys,
  workspaceSections,
} from './workspace/WorkspaceSearch';
import './styles/icons.css';
import {
  hasTagFilter,
  initialTagFilter,
  matchesTagFilter,
} from './workspace/workspaceTagFilterModel';
import './styles/style.css';
import './styles/light-theme.css';
import './styles/home-sidebar.css';
import './styles/button-interactions.css';
import './styles/studio-settings.css';
import './styles/generation-cards.css';
import './styles/workspace-toolbar.css';

import {api, file, configuredDeveloperMode} from './shared/api';
import diagnosticsI18n from './i18n/diagnosticsI18n';
import {LazyViewBoundary} from './shared/LazyViewBoundary';
import {WorkflowEditor} from './features/settings/WorkflowEditor';
import {TokenEditor} from './features/settings/TokenEditor';

import {GenerationHistory} from './features/generation/GenerationHistory';
import {isClearedHistoryRun} from './features/generation/historyVisibility';
import {GenerationBoard} from './features/generation/GenerationBoard';
import {CardEditor} from './features/cards/CardEditor';
import {LinkedDependents, LinkedVariantControls} from './features/cards/LinkedVariantControls';
import {
  ReferencePreservationDialog,
  type ReferencePreview,
} from './features/cards/ReferencePreservationDialog';
import {removeSourceCard, type CardPreservationPreview} from './features/cards/sourceCardRemoval';
import {CardPreservationDialog} from './features/cards/CardPreservationDialog';
import {ReuseReferenceDialog, type ReferenceRole} from './features/assets/ReuseReferenceDialog';

import {workspaceSearchResults} from './workspace/workspaceSearchResults';
import {useProjectLifecycle} from './features/projects/useProjectLifecycle';
import {useCardDraft} from './features/cards/useCardDraft';
import {downloadSelectedCardImages} from './features/cards/selectedCardExport';
import {referenceKeys, statusKeys, catalogKey} from './workspace/workspaceCatalog';
import type {
  Card,
  StudioSettings,
  ModelInfo,
  ProviderInfo,
  ProjectSummary,
  Asset,
  Project,
  Run,
  Workflow,
} from './workspace/workspaceTypes';

const ImageTags = lazy(() =>
  import('./features/assets/ImageTags').then((module) => ({default: module.ImageTags})),
);
const ManageTagsDialog = lazy(() =>
  import('./features/assets/ImageTags').then((module) => ({default: module.ManageTagsDialog})),
);
const WorkspaceTagFilter = lazy(() =>
  import('./workspace/WorkspaceTagFilter').then((module) => ({default: module.WorkspaceTagFilter})),
);

const ModelManager = lazy(() =>
  import('./features/settings/ModelManager').then((module) => ({default: module.ModelManager})),
);
const LayoutTemplates = lazy(() =>
  import('./features/cards/CardLibraries').then((module) => ({default: module.LayoutTemplates})),
);
const SavedCards = lazy(() =>
  import('./features/cards/CardLibraries').then((module) => ({default: module.SavedCards})),
);
const ImageViewer = lazy(() =>
  import('./features/assets/ImageViewer').then((module) => ({default: module.ImageViewer})),
);
const PrimitivePresets = lazy(() =>
  import('./features/cards/PrimitivePresets').then((module) => ({
    default: module.PrimitivePresets,
  })),
);
const DeveloperSamples = lazy(() =>
  import('./features/settings/DeveloperSamples').then((module) => ({
    default: module.DeveloperSamples,
  })),
);
const DeveloperToolsDialog = lazy(() =>
  import('./features/settings/DeveloperToolsDialog').then((module) => ({
    default: module.DeveloperToolsDialog,
  })),
);
const StudioSettingsForm = lazy(() =>
  import('./features/settings/StudioSettingsForm').then((module) => ({
    default: module.StudioSettingsForm,
  })),
);
const WorkspaceGallery = lazy(() =>
  import('./workspace/WorkspaceGallery').then((module) => ({default: module.WorkspaceGallery})),
);

const settingsPayload = (settings: StudioSettings) => {
  const payload = {...settings};
  delete payload.reference_limits;
  delete payload.total_reference_limit;
  return payload;
};

export function App({developerMode: initialDeveloperMode = false}: {developerMode?: boolean} = {}) {
  const {t} = useTranslation();
  const [developerMode, setDeveloperMode] = useState(initialDeveloperMode);
  const [showCharacterLibrary, setShowCharacterLibrary] = useState(false);
  const [homeSidebarExpanded, setHomeSidebarExpanded] = useState(false);
  const [libraryStatus, setLibraryStatus] = useState<'loading' | 'ready' | 'error'>('loading'),
    [libraryError, setLibraryError] = useState<unknown>(null);
  const [developerToolsOpen, setDeveloperToolsOpen] = useState(false);
  const [developerToolsPending, setDeveloperToolsPending] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[]>([]),
    [project, setProject] = useState<Project | null>(null),
    [presets, setPresets] = useState<Record<string, string>>({}),
    [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [customPresets, setCustomPresets] = useState<PrimitivePreset[]>([]);
  const [presetCatalogReady, setPresetCatalogReady] = useState(false);
  const [tab, setTabState] = useState('board'),
    [modal, setModal] = useState<string | null>(null),
    [error, setError] = useState<unknown>(''),
    [notice, setNotice] = useState<unknown>(''),
    [selected, setSelected] = useState<string[]>([]),
    [finishing, setFinishing] = useState<Asset | null>(null),
    [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFields, setSearchFields] = useState<WorkspaceSearchFields>('name');
  const [tagFilter, setTagFilter] = useState(initialTagFilter);
  const [tagRenames, setTagRenames] = useState<TagRename[]>([]);
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [imageTagRevision, setImageTagRevision] = useState(0);
  const imageCatalogProject = useRef<string | undefined>(undefined);
  const libraryCatalogProject = useRef<string | undefined>(undefined);
  const [manageTags, setManageTags] = useState<{projectId: string; tab: TagType} | null>(null);
  const [imageSearchTags, setImageSearchTags] = useState<{id: string; name: string}[]>([]);
  const [imageSearchTagsStatus, setImageSearchTagsStatus] = useState<'loading' | 'ready' | 'error'>(
    'ready',
  );
  const [searchAll, setSearchAll] = useState(false);
  const [initialTemplateId, setInitialTemplateId] = useState<string | undefined>();
  const [searchLibraries, setSearchLibraries] = useState<{
    templates: {id: string; name: string; builtin: boolean; card_count: number}[];
    saved: SavedCopy[];
    archivedTags: string[];
  }>({templates: [], saved: [], archivedTags: []});
  const [searchLibraryStatus, setSearchLibraryStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const searchProjectId = project?.id;
  const hasSearchQuery = !!searchQuery.trim();
  const needsImageSearchTags =
    searchFields !== 'name' || filterPanelOpen || (searchAll && hasTagFilter(tagFilter));
  useEffect(() => {
    if (!searchProjectId || !needsImageSearchTags) return;
    let active = true;
    if (imageCatalogProject.current !== searchProjectId) {
      setImageSearchTags([]);
      setImageSearchTagsStatus('loading');
      imageCatalogProject.current = searchProjectId;
    }
    void api('/image-tags')
      .then((tags) => {
        if (
          !Array.isArray(tags) ||
          !tags.every((tag) => tag && typeof tag.id === 'string' && typeof tag.name === 'string')
        )
          throw new Error('Invalid image tags');
        if (active) {
          setImageSearchTags(tags);
          setImageSearchTagsStatus('ready');
        }
      })
      .catch(() => {
        if (active) {
          setImageSearchTags([]);
          setImageSearchTagsStatus('error');
        }
      });
    return () => {
      active = false;
    };
  }, [searchProjectId, project?.assets, catalogRevision, needsImageSearchTags, imageTagRevision]);
  const [savedEditing, setSavedEditing] = useState<Card | null>(null);
  const savedEditingVersion = useRef<string | undefined>(undefined);
  const [librarySelection, setLibrarySelection] = useState<'character' | 'template' | null>(null);
  const librarySelectionVersion = useRef<string | undefined>(undefined);
  const [templateSelection, setTemplateSelection] = useState<{
    templateId: string;
    revision: number;
    ids: string[];
  }>({templateId: '', revision: 1, ids: []});
  const [includeLibraryConnections, setIncludeLibraryConnections] = useState(false);
  const [layoutDirty, setLayoutDirty] = useState(false);
  const layoutDirtyRef = useRef(false);
  const [busy, setBusy] = useState(false),
    [settings, setSettings] = useState<StudioSettings>({
      instructions: '',
      comfyui_url: '',
      openai_model: null,
      open_character_on_startup: true,
      total_reference_limit: null,
    }),
    [settingsDraft, setSettingsDraft] = useState<StudioSettings>({
      instructions: '',
      comfyui_url: '',
      openai_model: null,
      open_character_on_startup: true,
      total_reference_limit: null,
    }),
    [name, setName] = useState('');
  const [referenceReview, setReferenceReview] = useState<{
    asset: Asset;
    preview: ReferencePreview;
    projectId: string;
    replacementFile?: File;
    scopedRemoval?: boolean;
  } | null>(null);
  const [referenceSelection, setReferenceSelection] = useState<{
    asset: Asset;
    defaultTargetCardId?: string;
    fixedRole?: ReferenceRole;
    uploadedFile?: File;
    previewUrl?: string;
  } | null>(null);
  const [cardReview, setCardReview] = useState<{
    card: Card;
    preview: CardPreservationPreview;
    resolve: (accepted: boolean) => void;
  } | null>(null);
  function reviewCardRemoval(card: Card, preview: CardPreservationPreview): Promise<boolean> {
    return new Promise((resolve) => setCardReview({card, preview, resolve}));
  }
  const [cardExportEditor, setCardExportEditor] = useState<{
    cardId: string | null;
    title: string;
    options: ImageExportOptions;
    baseVersion?: string;
    linkedVersion?: string;
  } | null>(null);
  const [selectedExportEditor, setSelectedExportEditor] = useState<{
    projectId: string;
    ids: string[];
    baseVersions: Record<string, string>;
    linkedVersion?: string;
    restoreFocus: () => void;
    options: ImageExportOptions;
  } | null>(null);
  const [selectedExport, setSelectedExport] = useState<{
    projectId: string;
    ids: string[];
    restoreFocus: () => void;
  } | null>(null);
  const [viewing, setViewing] = useState<{
    id: string;
    title: string;
    cardId: string;
    projectId: string;
    outputIds: string[];
  } | null>(null);
  const {
    card,
    setCard,
    preset,
    params,
    setParams,
    newCard,
    duplicateCard,
    changeStartingPreset,
    editCard,
  } = useCardDraft({
    customPresets,
    presets,
    settings,
    defaultModel: () => defaultModel,
    openaiParameterDefaults: (id) => openaiParameterDefaults(id),
    setModal,
    t,
  });
  const studioExportOptions = {
    ...defaultExportOptions,
    format: settings.default_export_format || 'original',
  };
  const modeRequest = useRef(0);
  const linkedCardVersion = useRef<string | undefined>(undefined);
  const characterLibraryRef = useRef<CharacterLibraryHandle>(null);
  const presetDirty = useRef(false),
    presetCatalogRequest = useRef(0);
  async function act(fn: () => Promise<unknown>) {
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  layoutDirtyRef.current = layoutDirty;
  function leaveLayout() {
    return !layoutDirtyRef.current || window.confirm(t('components.layouts.discardDraft'));
  }
  function setTab(next: string) {
    if (next !== tab && tab === 'templates' && !leaveLayout()) return false;
    if (next !== tab) {
      setLibrarySelection(null);
      setSelected([]);
    }
    setTabState(next);
    setInitialTemplateId(undefined);
    setSearchAll(false);
    return true;
  }
  const {
    clearRemembered,
    goHome,
    refresh: refreshLifecycle,
    openProject,
    saveInstructions,
    saveBeforeNavigation,
    initializeLibrary,
    getActiveProject,
    invalidateNavigation,
    invalidateProjectList,
    markCharactersChanged,
    forgetOpened,
    hasPendingInstructions,
    updateInstructionDraft,
  } = useProjectLifecycle({
    project,
    setProject,
    setProjects,
    setPresets,
    setWorkflows,
    setSettings,
    setProviders,
    setLibraryStatus,
    setLibraryError,
    setError,
    setNotice,
    setShowCharacterLibrary,
    setViewing,
    setSelected,
    setSearchQuery,
    setSearchAll,
    setTabState,
    leaveLayout,
    act,
  });
  const initializeLibraryRef = useRef(initializeLibrary);
  initializeLibraryRef.current = initializeLibrary;
  async function refresh(id?: string) {
    setCatalogRevision((revision) => revision + 1);
    await refreshLifecycle(id);
  }
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const getActiveProjectRef = useRef(getActiveProject);
  getActiveProjectRef.current = getActiveProject;
  const refreshLifecycleRef = useRef(refreshLifecycle);
  refreshLifecycleRef.current = refreshLifecycle;
  const activeProjectId = project?.id;
  const previousFilterProject = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (previousFilterProject.current && previousFilterProject.current !== searchProjectId) {
      setTagFilter(initialTagFilter());
      setTagRenames([]);
      setFilterPanelOpen(false);
      setManageTags(null);
    }
    previousFilterProject.current = searchProjectId;
  }, [searchProjectId]);
  useEffect(() => {
    if (!searchProjectId || (!searchAll && !filterPanelOpen && tab !== 'saved-cards')) return;
    let active = true;
    if (libraryCatalogProject.current !== searchProjectId) {
      setSearchLibraryStatus('loading');
      setSearchLibraries({templates: [], saved: [], archivedTags: []});
      libraryCatalogProject.current = searchProjectId;
    }
    void Promise.allSettled([
      api('/card-templates'),
      api('/saved-cards'),
      filterPanelOpen || tab === 'saved-cards'
        ? api('/saved-cards?include_archived=true')
        : Promise.resolve([]),
    ]).then(([templates, saved, archived]) => {
      if (!active) return;
      const validCards = (value: unknown) =>
        Array.isArray(value) &&
        value.every(
          (item) =>
            item &&
            typeof item.id === 'string' &&
            item.card &&
            typeof item.card.title === 'string' &&
            (item.card.tags == null ||
              (Array.isArray(item.card.tags) &&
                item.card.tags.every((tag: unknown) => typeof tag === 'string'))),
        );
      const validTemplates =
        templates.status === 'fulfilled' &&
        Array.isArray(templates.value) &&
        templates.value.every(
          (item: unknown) =>
            !!item &&
            typeof item === 'object' &&
            'id' in item &&
            typeof item.id === 'string' &&
            'name' in item &&
            typeof item.name === 'string',
        );
      const validSaved = saved.status === 'fulfilled' && validCards(saved.value);
      const validArchived = archived.status === 'fulfilled' && validCards(archived.value);
      setSearchLibraries({
        templates: validTemplates ? templates.value : [],
        saved: validSaved
          ? saved.value.map((item: {id: string; card: SavedCopy}) => ({
              ...item.card,
              id: item.id,
            }))
          : [],
        archivedTags: validArchived
          ? archived.value.flatMap((item: {card?: SavedCopy}) => item.card?.tags || [])
          : [],
      });
      setSearchLibraryStatus(validTemplates && validSaved && validArchived ? 'ready' : 'error');
    });
    return () => {
      active = false;
    };
  }, [searchProjectId, catalogRevision, searchAll, filterPanelOpen, tab]);
  useEffect(() => {
    if (!layoutDirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [layoutDirty]);
  async function refreshDeveloperMode() {
    const request = ++modeRequest.current;
    try {
      const mode = configuredDeveloperMode(await api('/frontend-config'));
      if (request === modeRequest.current) setDeveloperMode(mode);
    } catch (error) {
      if (request === modeRequest.current) console.error(diagnosticsI18n.t('configFailed'), error);
    }
  }
  useEffect(() => {
    void act(() => initializeLibraryRef.current(true));
  }, []);
  async function refreshPrimitivePresets() {
    const request = ++presetCatalogRequest.current;
    try {
      const items: unknown = await api('/primitive-presets?include_archived=true');
      if (request !== presetCatalogRequest.current) return;
      if (Array.isArray(items)) {
        setCustomPresets(items);
        const builtins: PrimitivePreset[] = items.filter((item: PrimitivePreset) => item.builtin);
        if (builtins.length)
          setPresets(
            Object.fromEntries(
              builtins
                .filter((item) => !item.archived)
                .map((item) => [item.id.slice(8), item.preset.prompt]),
            ),
          );
      } else setCustomPresets([]);
      setPresetCatalogReady(true);
    } catch (error) {
      if (request !== presetCatalogRequest.current) return;
      setPresetCatalogReady(false);
      throw error;
    }
  }
  useEffect(() => {
    void refreshPrimitivePresets().catch(setError);
  }, []);
  useEffect(() => {
    const check = () => {
      void refreshRef
        .current(getActiveProjectRef.current() || undefined)
        .catch((error) => console.error(diagnosticsI18n.t('projectRefreshFailed'), error));
    };
    const focus = () => {
      check();
      void refreshDeveloperMode();
      void refreshPrimitivePresets().catch(setError);
    };
    window.addEventListener('focus', focus);
    window.addEventListener('storage', check);
    return () => {
      window.removeEventListener('focus', focus);
      window.removeEventListener('storage', check);
      const currentRequest = modeRequest.current;
      modeRequest.current = Math.max(modeRequest.current, currentRequest + 1);
    };
  }, []);
  useEffect(() => {
    if (!activeProjectId) return;
    const es = new EventSource('/api/events/' + activeProjectId);
    es.onopen = () => {
      if (getActiveProjectRef.current() === activeProjectId) void refreshDeveloperMode();
    };
    es.onmessage = () => {
      if (getActiveProjectRef.current() === activeProjectId)
        void refreshLifecycleRef
          .current(activeProjectId)
          .catch((error) => console.error(diagnosticsI18n.t('projectRefreshFailed'), error));
    };
    return () => es.close();
  }, [activeProjectId]);
  useEffect(() => {
    if (project)
      setSelected((ids) =>
        retainCards(
          ids,
          project.cards.map((card) => card.id),
        ),
      );
  }, [project]);
  useEffect(() => {
    setSelectedExport((current) => (current && current.projectId !== project?.id ? null : current));
  }, [project?.id]);
  useEffect(() => {
    setSelectedExportEditor((current) =>
      current && current.projectId !== project?.id ? null : current,
    );
  }, [project?.id]);
  useEffect(() => {
    setLibrarySelection(null);
    setTemplateSelection({templateId: '', revision: 1, ids: []});
  }, [project?.id]);
  function openCardExportOptions(target: Card) {
    setCardExportEditor({
      cardId: target.id || null,
      title: target.title,
      baseVersion: target.edit_version,
      linkedVersion: project?.linked_version,
      options: {...studioExportOptions, ...target.export_options},
    });
  }
  function editCardExportOptions(cardId: string) {
    const target = project?.cards.find((item) => item.id === cardId);
    if (target) openCardExportOptions(target);
  }
  async function saveCardExportOptions(options: ImageExportOptions) {
    if (!cardExportEditor) return;
    const {cardId, baseVersion, linkedVersion} = cardExportEditor;
    if (project?.variant?.mode === 'linked' && cardId) {
      if (modal === 'card' && card?.id === cardId) {
        setCard({...card, export_options: options});
      } else {
        const target = project.cards.find((item) => item.id === cardId);
        if (!target) throw new InterfaceError('errors.requestFailed');
        if (target.linked?.inherited) {
          await api(
            '/projects/' + project.id + '/linked-cards/' + cardId + '/fields/export_options',
            'POST',
            {expected_version: linkedVersion, action: 'override', value: options},
          );
        } else {
          await api('/projects/' + project.id + '/linked-cards/' + cardId, 'PUT', {
            ...cardContent(target),
            export_options: options,
            expected_version: linkedVersion,
          });
        }
        await refresh(project.id);
      }
      setCardExportEditor(null);
      return;
    }
    if (cardId) {
      const saved: Card = await api(
        '/projects/' + project!.id + '/cards/' + cardId + '/export-options',
        'PUT',
        {
          ...options,
          ...(baseVersion ? {base_version: baseVersion} : {}),
        },
      );
      const savedOptions = saved.export_options || options;
      setProject((current) =>
        current && current.id === project?.id
          ? {
              ...current,
              cards: current.cards.map((item) =>
                item.id === cardId
                  ? {
                      ...item,
                      export_options: savedOptions,
                      edit_version: saved.edit_version ?? item.edit_version,
                      saved_status: saved.saved_status ?? item.saved_status,
                    }
                  : item,
              ),
            }
          : current,
      );
      setCard((current) =>
        current?.id === cardId && current.edit_version === baseVersion
          ? {
              ...current,
              export_options: savedOptions,
              edit_version: saved.edit_version ?? current.edit_version,
            }
          : current,
      );
      await refresh();
    } else setCard((current) => (current ? {...current, export_options: options} : current));
    setCardExportEditor(null);
  }
  function selectedBatchExportOptions() {
    const selectedCards = project?.cards.filter((item) => selected.includes(item.id)) || [];
    const options = selectedCards[0]?.export_options;
    return {...studioExportOptions, ...options};
  }
  async function applySelectedExportOptions(
    exportOptions: ImageExportOptions | null,
    ids = selected,
    baseVersions?: Record<string, string>,
    linkedVersion = project?.linked_version,
  ) {
    if (!project) return;
    setBusy(true);
    try {
      await api('/projects/' + project.id + '/cards/batch-export-options', 'POST', {
        card_ids: ids,
        export_options: exportOptions,
        ...(baseVersions ? {base_versions: baseVersions} : {}),
        ...(project.variant?.mode === 'linked' ? {expected_version: linkedVersion} : {}),
      });
      await refresh(project.id);
      setNotice(
        new InterfaceError(
          exportOptions
            ? 'workspace.selectedExportOptionsSaved'
            : 'workspace.selectedExportOptionsReset',
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  async function downloadSelectedCards() {
    if (!project) return;
    setNotice('');
    const skippedCards = await downloadSelectedCardImages(project, selected, studioExportOptions);
    if (skippedCards?.length)
      setNotice(
        new InterfaceError('workspace.selectedExportSkipped', {titles: formatList(skippedCards)}),
      );
  }

  function effectiveReferencesForCard(cardId: string) {
    if (!project) return [];
    const active = project.assets.filter((asset) =>
      ['source', 'character', 'style'].includes(asset.role),
    );
    const general = active.filter((asset) => !asset.card_id);
    const local = active.filter((asset) => asset.card_id === cardId);
    return (['source', 'character', 'style'] as const).flatMap((role) => {
      const shared = general.filter((asset) => asset.role === role);
      const overrides = local.filter((asset) => asset.role === role);
      return role !== 'character' || referenceLimitForCard(cardId, role) === 1
        ? overrides.length
          ? overrides
          : shared
        : [...shared, ...overrides];
    });
  }

  function uploadNeedsRemoval(role: ReferenceRole) {
    if (!project) return false;
    const totalLimit = settings.total_reference_limit ?? Infinity;
    const cards = project.cards;
    if (!cards.length) {
      const references = project.assets.filter((asset) =>
        ['source', 'character', 'style'].includes(asset.role),
      );
      const roleCount = references.filter((asset) => asset.role === role).length;
      const roleLimit = settings.reference_limits?.[role] ?? Infinity;
      const replaces = roleCount > 0 && (role !== 'character' || roleLimit === 1);
      return (
        (roleLimit > 1 && roleCount + (replaces ? 0 : 1) > roleLimit) ||
        references.length + (replaces ? 0 : 1) > totalLimit
      );
    }
    return cards.some((card) => {
      const current = effectiveReferencesForCard(card.id);
      const count = current.filter((asset) => asset.role === role).length;
      const limit = referenceLimitForCard(card.id, role);
      const replaces = count > 0 && (role !== 'character' || limit === 1);
      return (
        (limit > 1 && count + (replaces ? 0 : 1) > limit) ||
        current.length + (replaces ? 0 : 1) > totalLimit
      );
    });
  }

  async function upload(role: string, f: File, removeReferenceIds: string[] = []) {
    if (!project) return;
    const body = new FormData();
    body.append('file', f);
    body.append('role', role);
    for (const referenceId of removeReferenceIds) body.append('remove_reference_ids', referenceId);
    if (project.variant?.mode === 'linked') {
      await saveBeforeNavigation();
      const state: {version: string} = await api('/projects/' + project.id + '/linked-state');
      body.append('expected_version', state.version);
    }
    await api('/projects/' + project.id + '/assets', 'POST', body);
    await refresh();
  }
  async function removeReference(asset: Asset) {
    if (!project) return;
    await saveBeforeNavigation();
    const linked = project.variant?.mode === 'linked';
    const hasChildren =
      !!project.linked_children ||
      projects.some(
        (item) =>
          (item.id === project.id && !!item.linked_children) ||
          (item.variant?.mode === 'linked' && item.variant.parent_id === project.id),
      );
    if (hasChildren) {
      const preview: ReferencePreview = await api(
        '/projects/' + project.id + '/references/' + asset.id + '/preservation',
      );
      setReferenceReview({asset, preview, projectId: project.id, scopedRemoval: true});
      return;
    } else if (asset.linked?.inherited && linked) {
      const current: {version: string} = await api('/projects/' + project.id + '/linked-state');
      await api('/projects/' + project.id + '/linked-items/references/visibility', 'POST', {
        expected_version: current.version,
        origin_id: asset.linked.origin_id,
        hidden: true,
      });
    } else if (linked) {
      const current: {version: string} = await api('/projects/' + project.id + '/linked-state');
      await api('/projects/' + project.id + '/linked-references/' + asset.id + '/remove', 'POST', {
        expected_version: current.version,
      });
    } else {
      await api('/assets/' + asset.id + '/reference', 'DELETE');
    }
    await refresh(project.id);
  }
  async function replaceReference(asset: Asset, replacementFile: File) {
    if (!project) return;
    await saveBeforeNavigation();
    const preview: ReferencePreview = await api(
      '/projects/' + project.id + '/references/' + asset.id + '/replacement',
    );
    setReferenceReview({asset, preview, projectId: project.id, replacementFile});
  }
  async function run(ids: string[], pipeline = false, missingOnly = false) {
    if (!project) return;
    const runs: Run[] = await api('/projects/' + project.id + '/runs', 'POST', {
      card_ids: ids,
      pipeline,
      missing_only: missingOnly,
    });
    setNotice(
      new InterfaceError(
        runs.length ? 'workspace.generationQueued' : 'workspace.allCardsHaveImages',
      ),
    );
    await refresh();
  }
  function openCardDraft(action: 'edit' | 'duplicate' | 'new', target?: Card) {
    if (project?.variant?.mode !== 'linked') {
      if (action === 'edit' && target) editCard(target);
      else if (action === 'duplicate' && target) duplicateCard(target);
      else newCard();
      return;
    }
    void act(async () => {
      await saveBeforeNavigation();
      const latest: Project = await api('/projects/' + project.id);
      if (getActiveProject() !== project.id) return;
      linkedCardVersion.current = latest.linked_version;
      const current = target && latest.cards.find((item) => item.id === target.id);
      if (action !== 'new' && !current) throw new InterfaceError('errors.requestFailed');
      if (action === 'edit' && current) editCard(current);
      else if (action === 'duplicate' && current) duplicateCard(current);
      else newCard();
    });
  }
  async function cardAction(path: string, body: unknown, message: string) {
    if (!project) return;
    setBusy(true);
    try {
      await api(path, 'POST', body);
      await refresh(project.id);
      if (getActiveProject() === project.id) setNotice(new InterfaceError(message));
    } finally {
      setBusy(false);
    }
  }
  function supportedReferenceRolesForCard(cardId: string): ReferenceRole[] {
    const target = project?.cards.find((card) => card.id === cardId);
    if (!target) return [];
    return (['source', 'character', 'style'] as const).filter(
      (role) => referenceLimitForCard(cardId, role) > 0,
    );
  }
  function referenceLimitForCard(cardId: string, role: ReferenceRole): number {
    const target = project?.cards.find((card) => card.id === cardId);
    if (!target) return 0;
    let providerLimit = 0;
    if (target.provider === 'comfyui') {
      const mappings =
        workflows.find((workflow) => workflow.id === target.workflow_id)?.mappings || {};
      if (role === 'character') {
        for (const slot of ['character1', 'character2', 'character3']) {
          if (!mappings[slot]?.length) break;
          providerLimit += 1;
        }
      } else if (mappings[role]?.length) {
        providerLimit = 1;
      }
    } else if (target.provider === 'openai') {
      const openai = providers.find((provider) => provider.id === 'openai');
      const modelId =
        target.model_override || settings.openai_model || openai?.model || openai?.default_model;
      const model = openai?.models?.find((item) => item.id === modelId);
      if (model?.capabilities.image_editing === true) {
        providerLimit = role === 'character' ? 3 : 1;
      }
    }
    const policyLimit = settings.reference_limits?.[role];
    return Math.min(providerLimit, policyLimit ?? Infinity);
  }
  const outputs = project?.assets.filter((a) => ['output', 'finished'].includes(a.role)) || [];
  const versions = generationVersions(project?.assets || [], project?.runs || []);
  const series = generationSeries(project?.runs || []);
  const inputUsages = assetUsages(project?.cards || [], project?.runs || [], 'input');
  const resultUsages = assetUsages(project?.cards || [], project?.runs || [], 'result');
  const openaiProvider = providers.find((p) => p.id === 'openai');
  const defaultModel =
    providers.find((p) => p.id === 'openai')?.default_model || 'gpt-image-2.6-sunburst';
  const catalogModels = openaiProvider?.models || [];
  const customModelIds = [settings.openai_model, card?.model_override?.trim()].filter(
    (id): id is string =>
      id !== null &&
      id !== undefined &&
      id !== '' &&
      !catalogModels.some((model) => model.id === id),
  );
  const configuredModels: ModelInfo[] = customModelIds
    .filter((id) => !openaiProvider?.models?.some((model) => model.id === id))
    .map((id) => ({
      id,
      label: id,
      catalogued: false,
      capabilities: {},
      parameters: openaiProvider?.custom_model_parameters || {},
    }));
  const models = Array.from(
    new Map([...catalogModels, ...configuredModels].map((model) => [model.id, model])).values(),
  );
  const activeModels = models.filter((model) => model.active !== false);
  const savedCardSettings = {
    models,
    defaultModel: settings.openai_model || defaultModel,
    workflows,
    customParameters: openaiProvider?.custom_model_parameters,
    exportDefaults: studioExportOptions,
    modelsLoaded: !!openaiProvider,
    openaiConfigured: openaiProvider?.configured,
  };
  const defaultModelInfo = models.find((model) => model.id === defaultModel);
  function statusLabel(value: string) {
    const key = catalogKey(statusKeys, value);
    return key ? t(key) : value;
  }
  function openaiParameterDefaults(modelId: string) {
    const schema =
      models.find((model) => model.id === modelId)?.parameters ||
      openaiProvider?.custom_model_parameters ||
      {};
    return Object.fromEntries(
      Object.entries(schema)
        .filter(([, definition]) => definition.default !== undefined)
        .map(([key, definition]) => [key, definition.default]),
    );
  }
  function openSettings() {
    setSettingsDraft({...settings});
    setModal('settings');
  }
  async function characterAction(
    action: 'rename' | 'duplicate' | 'createFrom' | 'delete' | 'variant',
    character: ProjectSummary,
    newName: string,
    variant?: {mode: 'independent' | 'linked'; copy_generated: boolean; copy_finished: boolean},
  ) {
    const leaves =
      action === 'duplicate' ||
      action === 'createFrom' ||
      action === 'variant' ||
      (action === 'delete' && getActiveProject() === character.id);
    if (leaves && !leaveLayout()) return;
    await saveBeforeNavigation();
    if (action === 'rename') {
      const renamed: ProjectSummary | undefined = await api(
        '/projects/' + character.id + '/name',
        'PATCH',
        {name: newName},
      );
      markCharactersChanged();
      setProjects((items) =>
        items.map((item) =>
          item.id === character.id
            ? {
                ...item,
                name: newName,
                ...(renamed?.last_edited_at ? {last_edited_at: renamed.last_edited_at} : {}),
              }
            : item,
        ),
      );
      setProject((current) =>
        current?.id === character.id ? {...current, name: newName} : current,
      );
    } else if (action === 'delete') {
      await api('/projects/' + character.id, 'DELETE');
      markCharactersChanged();
      clearRemembered(character.id);
      if (getActiveProject() === character.id) goHome(true);
      await refresh(getActiveProject() || undefined);
    } else if (action === 'variant') {
      const copy: ProjectSummary = await api(
        '/projects/' +
          character.id +
          (variant?.mode === 'linked' ? '/linked-variants' : '/independent-variants'),
        'POST',
        variant?.mode === 'linked'
          ? {name: newName}
          : {
              name: newName,
              copy_generated: variant?.copy_generated ?? false,
              copy_finished: variant?.copy_finished ?? false,
            },
      );
      await openProject(copy.id, true);
    } else {
      const copy: ProjectSummary = await api('/projects/' + character.id + '/duplicate', 'POST', {
        name: newName,
        include_references: action === 'duplicate',
      });
      await openProject(copy.id, true);
    }
  }
  const viewingCard = project?.cards.find((card) => card.id === viewing?.cardId);
  const tagFilterEnabled = searchAll || ['board', 'saved-cards', 'gallery'].includes(tab);
  const activeTagFilter = tagFilterEnabled && hasTagFilter(tagFilter);
  function reconcileImageTagRename(rename?: TagRename) {
    if (!rename?.newName) return;
    const oldName = caseFold(rename.oldName),
      newName = caseFold(rename.newName);
    if (oldName === newName) return;
    const containsRule = (r: Rule): boolean => r.tag === oldName || r.children.some(containsRule);
    const wasFiltered = tagFilter.selected.includes(oldName) || containsRule(tagFilter.expression);
    const rewrite = (r: Rule): Rule => ({
      ...r,
      tag: r.tag === oldName ? newName : r.tag,
      children: r.children.map(rewrite),
    });
    setTagFilter((current) => ({
      ...current,
      selected: [
        ...new Set(
          current.selected.map((name) => (name === oldName ? newName : name)).filter(Boolean),
        ),
      ],
      expression: rewrite(current.expression),
    }));
    if (wasFiltered && newName)
      setTagRenames((current) => [
        ...current.map((item) => (caseFold(item.newName) === oldName ? {...item, newName} : item)),
        {oldName, newName},
      ]);
  }
  const filterTags = (tags: string[], tagsKnown = true, isImage = false) => {
    const names = isImage
      ? tags
      : [
          ...tags,
          ...tagRenames
            .filter((rename) => tags.some((tag) => caseFold(tag) === caseFold(rename.oldName)))
            .map((rename) => rename.newName),
        ];
    return (
      !activeTagFilter ||
      (tagsKnown && matchesTagFilter(names, tagFilter, searchQuery, searchFields))
    );
  };
  const catalogTags = [
    ...imageSearchTags.map((tag) => tag.name),
    ...(project?.cards || []).flatMap((card) => card.tags || []),
    ...(project?.archived_cards || []).flatMap((card) => card.tags || []),
    ...searchLibraries.saved.flatMap((card) => card.tags || []),
    ...searchLibraries.archivedTags,
  ];
  const matchesResult = (item: WorkspaceSearchItem, section: WorkspaceSection) =>
    matchesSearch(item.name, item.tags || [], searchQuery, searchFields) &&
    (!activeTagFilter ||
      (['board', 'saved-cards', 'gallery'].includes(section) &&
        filterTags(item.tags || [], item.tagsKnown, section === 'gallery')));
  const searchResults = workspaceSearchResults({
    searchAll,
    hasSearchQuery: hasSearchQuery || activeTagFilter,
    project,
    searchLibraries,
    imageSearchTags,
    statusLabel,
    t,
  });
  return (
    <div className="app">
      <header className={developerMode ? 'developer-active' : undefined}>
        <a
          className="brand"
          href="/"
          aria-label={t('workspace.homeAria')}
          onClick={(e) => {
            if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && e.button === 0) {
              e.preventDefault();
              if (!hasPendingInstructions()) goHome();
              else
                void act(async () => {
                  await saveBeforeNavigation();
                  goHome();
                });
            }
          }}
        >
          <span className="logo">
            <Flame size={25} />
          </span>
          <span>
            {t('workspace.brandCharacter')}
            <span className="brand-light">{t('workspace.brandForge')}</span>
            <small>{t('workspace.brandTagline')}</small>
          </span>
        </a>
        <div className="header-right">
          {developerMode && (
            <div className="developer-menu">
              <span className="mode-indicator">{t('workspace.developerMode')}</span>
              <button
                type="button"
                className="icon developer-tools-trigger"
                aria-label={t('workspace.developerTools.open')}
                title={t('workspace.developerTools.open')}
                onClick={() => setDeveloperToolsOpen(true)}
              >
                <Wrench size={17} />
              </button>
            </div>
          )}
          <select
            className="model-shortcut"
            aria-label={t('workspace.defaultOpenaiModel')}
            value={settings.openai_model || ''}
            disabled={busy}
            onChange={(e) => {
              const openai_model = e.target.value || null;
              void act(async () => {
                const saved: StudioSettings = await api('/settings', 'PUT', {
                  ...settingsPayload(settings),
                  openai_model,
                });
                setSettings(saved);
              });
            }}
          >
            <option value="">
              {t('workspace.openaiDefault', {
                model: defaultModelInfo?.alias || defaultModelInfo?.label || defaultModel,
              })}
            </option>
            {activeModels.map((model) => (
              <option key={model.id} value={model.id}>
                {t('workspace.openaiModel', {model: model.alias || model.label})}
              </option>
            ))}
          </select>
          <ThemeModeButton onError={() => setError(new InterfaceError('themeSettings.failed'))} />
          <button
            className="icon"
            aria-label={t('workspace.settings')}
            onClick={() => openSettings()}
          >
            <Settings size={20} />
          </button>
        </div>
      </header>
      <div className="shell">
        <aside
          className={
            project &&
            (project.variant?.mode === 'linked' ||
              projects.some((item) => item.id === project.id && item.linked_children))
              ? 'linked-character'
              : undefined
          }
        >
          <div className="side-head">
            <span className="side-head-title">{t('workspace.characterLibrary')}</span>
            <div className="side-head-actions">
              <button
                type="button"
                className="icon"
                aria-label={t('workspace.newCharacter')}
                onClick={() => {
                  setName('');
                  setModal('project');
                }}
              >
                <Plus size={18} />
              </button>
              {!project && (
                <button
                  type="button"
                  className="icon sidebar-toggle"
                  aria-label={t(
                    homeSidebarExpanded ? 'workspace.collapseSidebar' : 'workspace.expandSidebar',
                  )}
                  aria-expanded={homeSidebarExpanded}
                  onClick={() => setHomeSidebarExpanded((expanded) => !expanded)}
                >
                  {homeSidebarExpanded ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
                </button>
              )}
            </div>
          </div>
          <CharacterLibrary
            ref={characterLibraryRef}
            showTrash={false}
            homeSidebarExpanded={homeSidebarExpanded}
            onSidebarExpandedChange={setHomeSidebarExpanded}
            onViewAll={() =>
              void act(async () => {
                if (!leaveLayout()) return;
                await saveBeforeNavigation();
                goHome(true);
                setShowCharacterLibrary(true);
              })
            }
            characters={[...projects]
              .filter((item) => item.last_opened_at)
              .sort(
                (a, b) =>
                  (b.last_opened_at || '').localeCompare(a.last_opened_at || '') ||
                  a.name.localeCompare(b.name) ||
                  a.id.localeCompare(b.id),
              )
              .slice(0, 5)}
            activeId={project?.id}
            busy={busy}
            onOpen={(id) =>
              void act(async () => {
                await saveBeforeNavigation();
                await openProject(id);
              })
            }
            onAction={characterAction}
            loadTrash={() => api('/projects/trash')}
            onRestore={async (id) => {
              await api('/projects/' + id + '/restore', 'POST');
              clearRemembered(id);
              await refresh(getActiveProject() || undefined);
            }}
          />
          {project && (
            <>
              <div className="side-head refs-heading">
                {t('workspace.referenceImages')}{' '}
                <span>
                  {t('workspace.referenceLimit', {
                    count: project.assets.filter(
                      (a) => !a.card_id && ['source', 'character', 'style'].includes(a.role),
                    ).length,
                    number: formatNumber(
                      project.assets.filter(
                        (a) => !a.card_id && ['source', 'character', 'style'].includes(a.role),
                      ).length,
                    ),
                    limit:
                      settings.total_reference_limit == null
                        ? '∞'
                        : formatNumber(settings.total_reference_limit),
                  })}
                </span>
              </div>
              {(['source', 'character', 'style'] as const).map((role) => {
                const images = project.assets.filter((a) => a.role === role && !a.card_id);
                const limit = settings.reference_limits?.[role];
                const title = t(referenceKeys[role].title);
                const help = t(referenceKeys[role].help);
                const action = t(referenceKeys[role].action);
                const singletonReplacement = limit === 1 && images.length > 0;
                return (
                  <section className="reference-group" key={role}>
                    <div className="ref-label">
                      <div className="ref-title">
                        {title}
                        <button
                          type="button"
                          className="ref-info"
                          aria-label={t('workspace.referenceHelp', {title, help})}
                          title={help}
                        >
                          <Info size={14} />
                        </button>
                      </div>
                      <span>
                        {limit != null && limit > 1
                          ? t('workspace.upToReferences', {
                              count: limit,
                              number: formatNumber(limit),
                            })
                          : t('workspace.optional')}
                      </span>
                    </div>
                    <div className="reference-images">
                      {images.map((a) => (
                        <div className="ref-image" key={a.id}>
                          <img src={file(a.id)} alt={a.name} />
                          {a.linked?.inherited && (
                            <span className="linked-reference-label">
                              {t('workspace.variant.referenceInherited')}
                            </span>
                          )}
                          <label className="ref-replace" title={t('workspace.replaceAsset')}>
                            <RefreshCw size={13} aria-hidden="true" />
                            <input
                              type="file"
                              accept="image/*"
                              disabled={busy}
                              aria-label={t('workspace.replaceAsset')}
                              onChange={(e) => {
                                const next = e.target.files?.[0];
                                if (next) void act(() => replaceReference(a, next));
                                e.target.value = '';
                              }}
                            />
                          </label>
                          <button
                            aria-label={t('workspace.removeAsset', {name: a.name})}
                            onClick={() => void act(() => removeReference(a))}
                          >
                            <X size={13} />
                          </button>
                        </div>
                      ))}
                      {(limit == null || limit > 0) && (
                        <label
                          className="upload"
                          title={
                            singletonReplacement
                              ? t('generationDetails.referenceReplaceCue')
                              : action
                          }
                        >
                          {singletonReplacement ? <RefreshCw size={17} /> : <Plus size={20} />}
                          <input
                            aria-label={
                              singletonReplacement
                                ? t('generationDetails.referenceReplaceCue')
                                : action
                            }
                            type="file"
                            accept="image/*"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) {
                                if (uploadNeedsRemoval(role)) {
                                  const previewUrl = URL.createObjectURL(f);
                                  setReferenceSelection({
                                    asset: {
                                      id: 'pending-reference-upload',
                                      role,
                                      name: f.name,
                                      path: '',
                                    },
                                    fixedRole: role,
                                    uploadedFile: f,
                                    previewUrl,
                                  });
                                } else {
                                  void act(() => upload(role, f));
                                }
                              }
                              e.target.value = '';
                            }}
                          />
                        </label>
                      )}
                    </div>
                  </section>
                );
              })}
              <div className="shared">
                <label>
                  {t('workspace.characterInstructions')}
                  <textarea
                    aria-label={t('workspace.characterInstructions')}
                    value={project.instructions}
                    onChange={(e) => {
                      updateInstructionDraft(project.id, e.target.value);
                      setProject({...project, instructions: e.target.value});
                    }}
                    onBlur={() => saveInstructions(project)}
                    placeholder={t('workspace.appearancePlaceholder')}
                  />
                </label>
                <p>{t('workspace.sharedInstructionsHelp')}</p>
              </div>
              <LinkedDependents
                project={project}
                projects={projects}
                busy={busy}
                onOpen={(id) =>
                  void act(async () => {
                    await saveBeforeNavigation();
                    await openProject(id);
                  })
                }
              />
              {project.variant?.mode === 'linked' && (
                <LinkedVariantControls
                  project={project}
                  projects={projects}
                  busy={busy}
                  act={act}
                  refresh={refresh}
                  saveBeforeNavigation={saveBeforeNavigation}
                />
              )}
            </>
          )}
          <div className="side-bottom">
            <button type="button" onClick={() => setModal('image-tags')}>
              {t('imageTags.open')}
            </button>
            {!showCharacterLibrary && (
              <button
                type="button"
                className="trash-link"
                aria-label={t('workspace.trash')}
                onClick={() => void characterLibraryRef.current?.openTrash()}
              >
                <Trash2 size={17} />
                <span>{t('workspace.trash')}</span>
              </button>
            )}
            <div className="sidebar-footer-note">
              <CircleHelp size={17} />
              <span>{t('workspace.adventureTagline')}</span>
            </div>
          </div>
        </aside>
        <main>
          {modal === 'image-tags' && (
            <ImageSearchDialog onClose={() => setModal(null)}>
              <LazyViewBoundary onDismiss={() => setModal(null)}>
                <ImageTags
                  request={api}
                  onAssetsChanged={async (rename) => {
                    reconcileImageTagRename(rename);
                    setImageTagRevision((revision) => revision + 1);
                    await refresh();
                  }}
                />
              </LazyViewBoundary>
            </ImageSearchDialog>
          )}
          {!!error &&
            modal !== 'models' &&
            !(showCharacterLibrary && libraryStatus === 'error') && (
              <div role="alert" className="alert">
                {interfaceError(error, 'errors.requestFailed')}
                <button aria-label={t('workspace.dismissError')} onClick={() => setError('')}>
                  <X size={16} />
                </button>
              </div>
            )}
          {!!notice && (
            <div role="status" className="notice">
              {Array.isArray(notice)
                ? formatList(notice.map(String), {style: 'narrow', type: 'unit'})
                : interfaceError(notice, 'errors.requestFailed')}
              <button aria-label={t('workspace.dismissNotification')} onClick={() => setNotice('')}>
                <X size={16} />
              </button>
            </div>
          )}
          {showCharacterLibrary ? (
            <FolderBrowser
              scope="characters"
              items={projects}
              request={api}
              onContentsChanged={() => refresh()}
            >
              {(items, membership, view, reload) => (
                <CharacterLibrary
                  full
                  characters={items}
                  folderAction={membership}
                  folderFiltered={view !== 'all'}
                  onBulkTrashDone={reload}
                  onRecoveryDone={() => refresh()}
                  busy={busy}
                  loading={libraryStatus === 'loading'}
                  loadError={libraryStatus === 'error' ? libraryError : null}
                  onRetry={() => void act(() => initializeLibrary(false))}
                  onCreate={() => {
                    setName('');
                    setModal('project');
                  }}
                  onOpen={(id) => void act(() => openProject(id))}
                  onAction={characterAction}
                  loadTrash={() => api('/projects/trash')}
                  onRestore={async (id) => {
                    await api('/projects/' + id + '/restore', 'POST');
                    await refresh();
                  }}
                  loadCovers={(id) => api('/projects/' + id + '/cover-options')}
                  onCover={async (id, asset_id) => {
                    await api('/projects/' + id + '/cover', 'PATCH', {asset_id});
                    await refresh();
                  }}
                />
              )}
            </FolderBrowser>
          ) : !project ? (
            <div className="welcome">
              <WandSparkles size={44} />
              <h1>
                <Trans
                  t={t}
                  i18nKey="workspace.welcomeHeading"
                  components={{break: <br />, emphasis: <em />}}
                />
              </h1>
              <p>
                <Trans t={t} i18nKey="workspace.welcomeDescription" components={{break: <br />}} />
              </p>
              <button
                className="primary"
                onClick={() => {
                  setName('');
                  setModal('project');
                }}
              >
                <Plus size={18} />
                {t(
                  projects.length ? 'workspace.createACharacter' : 'workspace.createFirstCharacter',
                )}
              </button>
              <section className="home-library" aria-labelledby="home-library-heading">
                <div className="home-library-heading">
                  <h2 id="home-library-heading">{t('workspace.library.homeTitle')}</h2>
                  <button
                    className="home-library-link"
                    onClick={() => {
                      invalidateNavigation();
                      setShowCharacterLibrary(true);
                    }}
                  >
                    {t('workspace.library.viewAll')}
                  </button>
                </div>
                <div className="home-gallery">
                  {projects.map((item) => (
                    <button
                      key={item.id}
                      aria-label={t('workspace.library.openCharacter', {name: item.name})}
                      onClick={() => void act(() => openProject(item.id))}
                    >
                      {item.cover_asset_id ? (
                        <img src={'/api/assets/' + item.cover_asset_id + '/file'} alt="" />
                      ) : (
                        <span className="avatar">{item.name.charAt(0).toUpperCase()}</span>
                      )}
                      <span>{item.name}</span>
                    </button>
                  ))}
                </div>
              </section>
              <div className="feature-row">
                <span>{t('workspace.customPromptCards')}</span>
                <span>{t('workspace.providersFeature')}</span>
                <span>{t('workspace.foundryExports')}</span>
              </div>
            </div>
          ) : (
            <>
              <div className="page-heading">
                <div>
                  <div className="eyebrow">{t('workspace.characterWorkspace')}</div>
                  <h1>{project.name}</h1>
                  <p className="muted">{t('workspace.workspaceTagline')}</p>
                </div>
                <ProjectExport
                  projectId={project.id}
                  cards={project.cards}
                  assets={project.assets}
                  runs={project.runs}
                  defaultOptions={studioExportOptions}
                />
              </div>
              <div className="workspace-navigation">
                <nav className="tabs">
                  <button
                    aria-label={t('workspace.generationCardsCount', {
                      count: project.cards.length,
                      number: formatNumber(project.cards.length),
                    })}
                    className={!searchAll && tab === 'board' ? 'active' : ''}
                    onClick={() => setTab('board')}
                  >
                    <Layers size={17} aria-hidden="true" />
                    <span className="workspace-tab-label">{t('workspace.generationCards')}</span>
                    <span className="workspace-tab-count">
                      {formatNumber(project.cards.length)}
                    </span>
                  </button>
                  <button
                    aria-label={t('workspace.layoutTemplates')}
                    title={t('workspace.layoutTemplates')}
                    className={!searchAll && tab === 'templates' ? 'active' : ''}
                    onClick={() => setTab('templates')}
                  >
                    <Grid2X2 size={17} aria-hidden="true" />
                    <span className="workspace-tab-label">{t('workspace.layoutTemplates')}</span>
                  </button>
                  <button
                    aria-label={t('workspace.savedCards')}
                    title={t('workspace.savedCards')}
                    className={!searchAll && tab === 'saved-cards' ? 'active' : ''}
                    onClick={() => setTab('saved-cards')}
                  >
                    <Bookmark size={17} aria-hidden="true" />
                    <span className="workspace-tab-label">{t('workspace.savedCards')}</span>
                  </button>
                  <button
                    aria-label={t('workspace.assetGalleryCount', {
                      count: outputs.length,
                      number: formatNumber(outputs.length),
                    })}
                    className={!searchAll && tab === 'gallery' ? 'active' : ''}
                    onClick={() => setTab('gallery')}
                  >
                    <ImageIcon size={17} aria-hidden="true" />
                    <span className="workspace-tab-label">{t('workspace.assetGallery')}</span>{' '}
                    <span className="workspace-tab-count">{formatNumber(outputs.length)}</span>
                  </button>
                  <button
                    aria-label={t('workspace.runHistoryCount', {
                      count: project.runs.filter(
                        (run) => !isClearedHistoryRun(run, project.cleared_run_ids || []),
                      ).length,
                      number: formatNumber(
                        project.runs.filter(
                          (run) => !isClearedHistoryRun(run, project.cleared_run_ids || []),
                        ).length,
                      ),
                    })}
                    className={!searchAll && tab === 'history' ? 'active' : ''}
                    onClick={() => setTab('history')}
                  >
                    <History size={17} aria-hidden="true" />
                    <span className="workspace-tab-label">{t('workspace.runHistory')}</span>{' '}
                    <span className="workspace-tab-count">
                      {formatNumber(
                        project.runs.filter(
                          (run) => !isClearedHistoryRun(run, project.cleared_run_ids || []),
                        ).length,
                      )}
                    </span>
                  </button>
                </nav>
                <WorkspaceSearch
                  value={searchQuery}
                  onChange={setSearchQuery}
                  scope={searchAll ? 'all' : 'current'}
                  fields={searchFields}
                  onFieldsChange={setSearchFields}
                  filterActive={activeTagFilter}
                  onFilterOpenChange={setFilterPanelOpen}
                  filterContent={
                    <>
                      {!searchAll && searchLibraryStatus === 'error' && (
                        <p role="alert">{t('workspace.search.loadError')}</p>
                      )}
                      {!searchAll && imageSearchTagsStatus === 'error' && (
                        <p role="alert">{t('imageTags.loadError')}</p>
                      )}
                      <WorkspaceTagFilter
                        tags={catalogTags}
                        value={tagFilter}
                        onChange={(next) => {
                          const ruleContains = (rule: Rule, name: string): boolean =>
                            rule.tag === name ||
                            rule.children.some((child) => ruleContains(child, name));
                          setTagRenames((current) =>
                            current.filter(
                              (rename) =>
                                next.selected.includes(rename.newName) ||
                                ruleContains(next.expression, rename.newName),
                            ),
                          );
                          setTagFilter(next);
                        }}
                        enabled={tagFilterEnabled}
                        query={searchQuery}
                        fields={searchFields}
                        onAdvancedEnable={() => {
                          if (tab === 'templates' && !leaveLayout()) return false;
                          setSearchAll(true);
                          return true;
                        }}
                      />
                    </>
                  }
                  onScopeChange={(mode) => {
                    if (mode === 'all') {
                      if (tab !== 'templates' || leaveLayout()) setSearchAll(true);
                    } else setSearchAll(false);
                  }}
                />
              </div>
              {searchAll && (
                <div className="workspace-search-results" aria-live="polite">
                  {!searchQuery.trim() && !activeTagFilter ? (
                    <p className="muted">{t('workspace.search.enterName')}</p>
                  ) : (
                    <>
                      {(searchLibraryStatus === 'loading' ||
                        ((searchFields !== 'name' || activeTagFilter) &&
                          imageSearchTagsStatus === 'loading')) && (
                        <p className="muted">{t('workspace.search.loading')}</p>
                      )}
                      {searchLibraryStatus === 'error' && (
                        <p role="alert">{t('workspace.search.loadError')}</p>
                      )}
                      {imageSearchTagsStatus === 'error' &&
                        (searchFields !== 'name' || activeTagFilter) && (
                          <p role="alert">{t('imageTags.loadError')}</p>
                        )}
                      {workspaceSections.map((section) => {
                        const matches = searchResults[section].filter((item) =>
                          matchesResult(item, section),
                        );
                        return (
                          matches.length > 0 && (
                            <section key={section}>
                              <h2>{t(sectionKeys[section])}</h2>
                              <div className="workspace-search-results-list">
                                {matches.map((item) => (
                                  <WorkspaceSearchResult
                                    key={section + ':' + item.id}
                                    item={item}
                                    onClick={() => {
                                      if (setTab(section) && section === 'templates') {
                                        setInitialTemplateId(item.id);
                                      }
                                    }}
                                  />
                                ))}
                              </div>
                            </section>
                          )
                        );
                      })}
                      {searchLibraryStatus === 'ready' &&
                        ((searchFields === 'name' && !activeTagFilter) ||
                          imageSearchTagsStatus === 'ready') &&
                        !workspaceSections.some((section) =>
                          searchResults[section].some((item) => matchesResult(item, section)),
                        ) && <p className="muted">{t('workspace.search.noResults')}</p>}
                    </>
                  )}
                </div>
              )}
              {!searchAll &&
                librarySelection &&
                ((librarySelection === 'character' && tab === 'board') ||
                  (librarySelection === 'template' && tab === 'templates')) && (
                  <div className="library-selection-toast" role="status">
                    <div>
                      <strong>
                        {t('components.savedCards.selection', {
                          count:
                            librarySelection === 'character'
                              ? selected.length
                              : templateSelection.ids.length,
                          number: formatNumber(
                            librarySelection === 'character'
                              ? selected.length
                              : templateSelection.ids.length,
                          ),
                        })}
                      </strong>
                      <p>{t('components.savedCards.selectionHelp')}</p>
                      {librarySelection === 'character' &&
                        selected.some(
                          (id) => project.cards.find((card) => card.id === id)?.parent_id,
                        ) && (
                          <label>
                            <input
                              type="checkbox"
                              checked={includeLibraryConnections}
                              onChange={(e) => setIncludeLibraryConnections(e.target.checked)}
                            />
                            {t('components.savedCards.includeConnections')}
                          </label>
                        )}
                    </div>
                    <div className="actions">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setLibrarySelection(null);
                          setSelected([]);
                          setTabState('saved-cards');
                        }}
                      >
                        {t('components.savedCards.cancelSelection')}
                      </button>
                      <button
                        type="button"
                        className="primary"
                        disabled={
                          busy ||
                          !(librarySelection === 'character'
                            ? selected.length
                            : templateSelection.ids.length)
                        }
                        onClick={() =>
                          void act(async () => {
                            if (librarySelection === 'character')
                              await api('/projects/' + project.id + '/cards/batch-save', 'POST', {
                                card_ids: selected,
                                include_connection: includeLibraryConnections,
                                ...(project.variant?.mode === 'linked'
                                  ? {expected_version: librarySelectionVersion.current}
                                  : {}),
                              });
                            else
                              await api(
                                '/card-templates/' +
                                  encodeURIComponent(templateSelection.templateId) +
                                  '/saved-cards',
                                'POST',
                                {
                                  card_ids: templateSelection.ids,
                                  revision: templateSelection.revision,
                                },
                              );
                            await refresh(project.id);
                            setSelected([]);
                            setLibrarySelection(null);
                            setTabState('saved-cards');
                            setNotice(new InterfaceError('components.savedCards.selectionSaved'));
                          })
                        }
                      >
                        {t('components.savedCards.addSelection')}
                      </button>
                    </div>
                  </div>
                )}
              {!searchAll && tab === 'board' && (
                <GenerationBoard
                  project={project}
                  characterSingletonCardIds={project.cards
                    .filter((card) => referenceLimitForCard(card.id, 'character') === 1)
                    .map((card) => card.id)}
                  searchQuery={searchQuery}
                  searchFields={searchFields}
                  filterTags={filterTags}
                  openTags={() => setManageTags({projectId: project.id, tab: 'cards'})}
                  selected={selected}
                  setSelected={setSelected}
                  busy={busy}
                  setBusy={setBusy}
                  setError={setError}
                  setNotice={setNotice}
                  run={run}
                  act={act}
                  refresh={refresh}
                  getActiveProject={getActiveProject}
                  downloadSelectedCards={downloadSelectedCards}
                  selectedBatchExportOptions={selectedBatchExportOptions}
                  applySelectedExportOptions={applySelectedExportOptions}
                  selectedExport={selectedExport}
                  setSelectedExport={setSelectedExport}
                  setSelectedExportEditor={setSelectedExportEditor}
                  studioExportOptions={studioExportOptions}
                  setViewing={setViewing}
                  onUseAsReference={(assetId, targetCardId) => {
                    const asset = project.assets.find((item) => item.id === assetId);
                    if (asset) setReferenceSelection({asset, defaultTargetCardId: targetCardId});
                  }}
                  onRemoveReference={(asset) => void act(() => removeReference(asset))}
                  cardAction={cardAction}
                  presetCatalogReady={presetCatalogReady}
                  customPresets={customPresets}
                  editCard={(item) => openCardDraft('edit', item)}
                  duplicateCard={(item) => openCardDraft('duplicate', item)}
                  reviewCardRemoval={reviewCardRemoval}
                  setSavedEditing={(item) => {
                    savedEditingVersion.current = project.linked_version;
                    setSavedEditing(item);
                  }}
                  newCard={() => openCardDraft('new')}
                  savedCardSettings={savedCardSettings}
                  statusLabel={statusLabel}
                />
              )}
              {!searchAll && tab === 'gallery' && (
                <LazyViewBoundary onDismiss={() => setTab('board')}>
                  <WorkspaceGallery
                    project={project}
                    outputs={outputs}
                    searchQuery={searchQuery}
                    searchFields={searchFields}
                    filterTags={(tags, known) => filterTags(tags, known, true)}
                    imageTagRevision={imageTagRevision}
                    openTags={() => setManageTags({projectId: project.id, tab: 'images'})}
                    versions={versions}
                    series={series}
                    inputUsages={inputUsages}
                    resultUsages={resultUsages}
                    studioExportOptions={studioExportOptions}
                    act={act}
                    refresh={refresh}
                    upload={upload}
                    setNotice={setNotice}
                    setFinishing={setFinishing}
                    onUseAsReference={(asset, targetCardId) =>
                      setReferenceSelection({asset, defaultTargetCardId: targetCardId})
                    }
                    editCardExportOptions={editCardExportOptions}
                    afterBulkDelete={async (ids, reloadFolders) => {
                      if (getActiveProject() !== project.id) return;
                      invalidateProjectList();
                      setProject((current) =>
                        current?.id === project.id
                          ? {
                              ...current,
                              assets: current.assets.map((asset) =>
                                ids.includes(asset.id) ? {...asset, role: 'deleted'} : asset,
                              ),
                            }
                          : current,
                      );
                      await reloadFolders();
                    }}
                    deleteAsset={async (id, reloadFolders) => {
                      try {
                        await api('/assets/' + encodeURIComponent(id), 'DELETE');
                      } catch (error) {
                        if (getActiveProject() === project.id) await reloadFolders();
                        throw error;
                      }
                      if (getActiveProject() === project.id) {
                        // Discard older refreshes and hide the deleted asset even if refresh fails.
                        invalidateProjectList();
                        setProject((current) =>
                          current?.id === project.id
                            ? {
                                ...current,
                                assets: current.assets.map((asset) =>
                                  asset.id === id ? {...asset, role: 'deleted'} : asset,
                                ),
                              }
                            : current,
                        );
                        await reloadFolders();
                      }
                    }}
                  />
                </LazyViewBoundary>
              )}
              {manageTags?.projectId === project.id && (
                <LazyViewBoundary onDismiss={() => setManageTags(null)}>
                  <ManageTagsDialog
                    request={api}
                    initialTab={manageTags.tab}
                    onClose={() => setManageTags(null)}
                    onImagesChanged={async (rename) => {
                      reconcileImageTagRename(rename);
                      setImageTagRevision((revision) => revision + 1);
                      await refresh(project.id);
                    }}
                    cardScope={{
                      id: project.id,
                      cards: project.cards,
                      onChanged: () => refresh(project.id),
                    }}
                  />
                </LazyViewBoundary>
              )}
              {!searchAll && tab === 'history' && (
                <GenerationHistory
                  key={project.id}
                  runs={project.runs}
                  projectName={project.name}
                  clearedIds={project.cleared_run_ids || []}
                  busy={busy}
                  onVisibilityChange={(action, ids) =>
                    void act(async () => {
                      const projectId = project.id;
                      await api('/projects/' + projectId + '/history/' + action, 'POST', {
                        run_ids: ids,
                      });
                      await refresh(projectId);
                    })
                  }
                  searchQuery={searchQuery}
                  searchFields={searchFields}
                  statusLabel={statusLabel}
                  onRunAction={(id, action) =>
                    void act(async () => {
                      await api('/runs/' + id + '/' + action, 'POST');
                      await refresh();
                    })
                  }
                />
              )}
            </>
          )}
          {project && !searchAll && tab === 'templates' && (
            <LazyViewBoundary onDismiss={() => setTab('board')}>
              <LayoutTemplates
                initialTemplateId={initialTemplateId}
                searchQuery={searchQuery}
                searchFields={searchFields}
                project={project}
                busy={busy}
                api={api}
                act={act}
                refresh={refresh}
                notify={setNotice}
                showBoard={() => {
                  setLibrarySelection(null);
                  setTabState('board');
                }}
                workflows={workflows}
                models={activeModels}
                settingsContext={savedCardSettings}
                onDirtyChange={setLayoutDirty}
                openaiDefaults={(model) =>
                  openaiParameterDefaults(model || settings.openai_model || defaultModel)
                }
                countPlacement={settings.template_count_placement}
                selection={librarySelection === 'template' ? templateSelection : null}
                onSelectionChange={setTemplateSelection}
                presets={customPresets}
              />
            </LazyViewBoundary>
          )}
          {project && !searchAll && tab === 'saved-cards' && (
            <LazyViewBoundary onDismiss={() => setTab('board')}>
              <SavedCards
                searchQuery={searchQuery}
                searchFields={searchFields}
                filterTags={filterTags}
                project={project}
                busy={busy}
                api={api}
                act={act}
                refresh={refresh}
                notify={setNotice}
                showBoard={() => setTab('board')}
                settingsContext={savedCardSettings}
                defaults={openaiParameterDefaults(settings.openai_model || defaultModel)}
                presets={customPresets}
                startSelection={(source) => {
                  librarySelectionVersion.current = project.linked_version;
                  setSelected([]);
                  setTemplateSelection({templateId: '', revision: 1, ids: []});
                  setIncludeLibraryConnections(false);
                  setLibrarySelection(source);
                  setTabState(source === 'character' ? 'board' : 'templates');
                }}
              />
            </LazyViewBoundary>
          )}
          {savedEditing && (
            <SavedCardEditor
              card={savedEditing}
              api={api}
              settingsContext={savedCardSettings}
              boardCardId={savedEditing.id}
              boardProjectId={project?.variant?.mode === 'linked' ? project.id : undefined}
              linkedVersion={savedEditingVersion.current}
              onClose={() => setSavedEditing(null)}
              onApply={async (draft: SavedCopy) => {
                const linked = project?.variant?.mode === 'linked';
                await api(
                  linked
                    ? '/projects/' + project.id + '/linked-cards/' + savedEditing.id
                    : '/projects/' + project!.id + '/cards/' + savedEditing.id,
                  'PUT',
                  {
                    ...cardContent(draft),
                    base_version: savedEditing.edit_version,
                    ...(linked ? {expected_version: savedEditingVersion.current} : {}),
                    ...(draft.saved_source ? {saved_revision: draft.saved_source.revision} : {}),
                  },
                );
                await refresh();
              }}
              onSaved={async () => {
                await refresh();
                setNotice(new InterfaceError('components.savedHistory.saved'));
              }}
            />
          )}
          {viewing && (
            <LazyViewBoundary onDismiss={() => setViewing(null)}>
              <ImageViewer
                key={viewing.id}
                id={viewing.id}
                title={viewing.title}
                titleAccessory={
                  project && (
                    <VersionHistory
                      cardId={viewing.cardId}
                      title={viewing.title}
                      runs={project.runs}
                      assets={project.assets}
                      imageId={viewing.id}
                      mainImageId={
                        cardMainImage(
                          viewingCard || {id: viewing.cardId},
                          project.runs,
                          project.assets,
                        ) || null
                      }
                      busy={busy}
                      onMainImage={(id) =>
                        cardAction(
                          '/projects/' + project.id + '/cards/' + viewing.cardId + '/main-image',
                          {asset_id: id},
                          'workspace.mainImageChanged',
                        )
                      }
                    />
                  )
                }
                toolbarActions={
                  project && (
                    <GenerationControls
                      title={viewing.title}
                      runs={project.runs}
                      imageId={viewing.id}
                      busy={busy}
                      availability={savedCardSettings}
                      onEdit={(runId, assetId, feedback) =>
                        cardAction(
                          '/runs/' + runId + '/revise',
                          {asset_id: assetId, feedback, request_only: true},
                          'workspace.imageEditQueued',
                        )
                      }
                    />
                  )
                }
                exportOptions={{...studioExportOptions, ...viewingCard?.export_options}}
                onConfigureExport={() => editCardExportOptions(viewing.cardId)}
                onUseAsReference={() => {
                  const asset = project?.assets.find((item) => item.id === viewing.id);
                  if (asset) setReferenceSelection({asset, defaultTargetCardId: viewing.cardId});
                }}
                onClose={() => setViewing(null)}
                onUpload={async (file) => {
                  const body = new FormData();
                  body.append('file', file);
                  await api(
                    '/projects/' + viewing.projectId + '/cards/' + viewing.cardId + '/image',
                    'POST',
                    body,
                  );
                  await refresh(viewing.projectId);
                }}
                onClear={async () => {
                  await api(
                    '/projects/' +
                      viewing.projectId +
                      '/cards/' +
                      viewing.cardId +
                      '/preview/clear',
                    'POST',
                    {
                      output_ids: viewing.outputIds,
                    },
                  );
                  await refresh(viewing.projectId);
                }}
                onDelete={async () => {
                  await api('/assets/' + viewing.id, 'DELETE');
                  await refresh(viewing.projectId);
                }}
              />
            </LazyViewBoundary>
          )}
          <footer>
            <span>{t('workspace.footerBrand')}</span>
            <span>{t('workspace.footerTagline')}</span>
          </footer>
        </main>
      </div>
      {modal && modal !== 'image-tags' && (
        <div className="overlay">
          <section
            className={
              'modal ' +
              (modal === 'card' || modal === 'models' || modal === 'presets'
                ? 'wide'
                : modal === 'settings'
                  ? 'studio-settings'
                  : '')
            }
            role="dialog"
            aria-modal="true"
            aria-label={t(
              modal === 'project'
                ? 'workspace.createACharacter'
                : modal === 'card'
                  ? card?.id
                    ? 'workspace.cardSettings'
                    : 'workspace.createNewCard'
                  : modal === 'workflow'
                    ? 'workspace.importWorkflow'
                    : modal === 'models'
                      ? 'workspace.manageModels'
                      : modal === 'presets'
                        ? 'components.primitivePresets.heading'
                        : 'workspace.studioSettings',
            )}
          >
            <div className="modal-heading">
              <h2>
                {t(
                  modal === 'project'
                    ? 'workspace.createACharacter'
                    : modal === 'card'
                      ? card?.id
                        ? 'workspace.cardSettings'
                        : 'workspace.createNewCard'
                      : modal === 'workflow'
                        ? 'workspace.importWorkflow'
                        : modal === 'models'
                          ? 'workspace.manageModels'
                          : modal === 'presets'
                            ? 'components.primitivePresets.heading'
                            : 'workspace.studioSettings',
                )}
              </h2>
              <button
                className="icon"
                aria-label={t('workspace.closeDialog')}
                onClick={() => {
                  if (
                    modal === 'presets' &&
                    presetDirty.current &&
                    !window.confirm(t('components.primitivePresets.discard'))
                  )
                    return;
                  setModal(null);
                }}
              >
                <X />
              </button>
            </div>
            {modal === 'presets' && (
              <LazyViewBoundary onDismiss={() => setModal(null)}>
                <PrimitivePresets
                  api={api}
                  workflows={workflows}
                  developerMode={developerMode}
                  onDirtyChange={(dirty) => {
                    presetDirty.current = dirty;
                  }}
                  onChanged={refreshPrimitivePresets}
                  onBack={() => setModal('settings')}
                />
              </LazyViewBoundary>
            )}
            {modal === 'models' && !!error && (
              <div role="alert" className="alert">
                {interfaceError(error, 'errors.requestFailed')}
                <button aria-label={t('workspace.dismissError')} onClick={() => setError('')}>
                  <X size={16} />
                </button>
              </div>
            )}
            {modal === 'models' && (
              <LazyViewBoundary onDismiss={() => setModal(null)}>
                <ModelManager
                  models={catalogModels.filter((model) => model.catalogued)}
                  busy={busy}
                  onBack={() => setModal('settings')}
                  onSave={(models) =>
                    void act(async () => {
                      await api('/model-preferences', 'PUT', {models});
                      const [updatedProviders, updatedSettings]: [ProviderInfo[], StudioSettings] =
                        await Promise.all([api('/providers'), api('/settings')]);
                      setProviders(updatedProviders);
                      setSettings(updatedSettings);
                      setSettingsDraft((draft) => ({
                        ...draft,
                        openai_model: models.some(
                          (model) => model.model_id === draft.openai_model && !model.active,
                        )
                          ? null
                          : draft.openai_model,
                      }));
                      setModal('settings');
                      setNotice(
                        new InterfaceError(
                          models.some(
                            (model) =>
                              !model.active &&
                              (model.model_id === settings.openai_model ||
                                model.model_id === defaultModel),
                          )
                            ? 'workspace.modelPreferencesFallback'
                            : 'workspace.modelPreferencesSaved',
                        ),
                      );
                    })
                  }
                />
              </LazyViewBoundary>
            )}
            {modal === 'project' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!leaveLayout()) return;
                  void act(async () => {
                    await saveBeforeNavigation();
                    const p = await api('/projects', 'POST', {name, instructions: ''});
                    await openProject(p.id, true);
                    setModal(null);
                  });
                }}
              >
                <p className="muted">{t('workspace.projectIntro')}</p>
                <label>
                  {t('workspace.characterName')}
                  <input
                    autoFocus
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t('workspace.characterNamePlaceholder')}
                  />
                </label>
                <button className="primary" disabled={busy}>
                  {t('workspace.createCharacter')}
                </button>
              </form>
            )}
            {modal === 'card' && card && (
              <CardEditor
                card={card}
                setCard={setCard}
                project={project}
                params={params}
                setParams={setParams}
                preset={preset}
                changeStartingPreset={changeStartingPreset}
                presets={presets}
                customPresets={customPresets}
                models={models}
                openaiProvider={openaiProvider}
                providers={providers}
                workflows={workflows}
                settings={settings}
                defaultModel={defaultModel}
                studioExportOptions={studioExportOptions}
                openaiParameterDefaults={openaiParameterDefaults}
                openCardExportOptions={openCardExportOptions}
                busy={busy}
                onSave={() =>
                  void act(async () => {
                    const {id, created, edit_version, ...data} = card;
                    try {
                      data.parameters = JSON.parse(params);
                    } catch {
                      throw new InterfaceError('errors.invalidParameters');
                    }
                    if (project?.variant?.mode === 'linked') {
                      const payload = {
                        ...cardContent(card),
                        parameters: data.parameters,
                        expected_version: linkedCardVersion.current,
                      };
                      await api(
                        '/projects/' + project.id + '/linked-cards' + (id ? '/' + id : ''),
                        id ? 'PUT' : 'POST',
                        payload,
                      );
                    } else
                      await api(
                        '/projects/' + project!.id + '/cards' + (id ? '/' + id : ''),
                        id ? 'PUT' : 'POST',
                        id
                          ? {...data, ...(edit_version ? {base_version: edit_version} : {})}
                          : data,
                      );
                    await refresh();
                    setModal(null);
                  })
                }
                onDelete={() =>
                  void act(async () => {
                    if (project?.variant?.mode === 'linked') {
                      if (!card.linked?.inherited && project.linked_children) {
                        if (!(await removeSourceCard(project, card, t, reviewCardRemoval))) return;
                        await refresh();
                        setModal(null);
                        return;
                      }
                      const path = card.linked?.inherited
                        ? '/linked-items/cards/visibility'
                        : '/linked-cards/' + card.id + '/remove';
                      await api(
                        '/projects/' + project.id + path,
                        'POST',
                        card.linked?.inherited
                          ? {
                              expected_version: linkedCardVersion.current,
                              origin_id: card.linked.origin_id,
                              hidden: true,
                            }
                          : {expected_version: linkedCardVersion.current},
                      );
                    } else if (
                      project &&
                      !(await removeSourceCard(project, card, t, reviewCardRemoval))
                    )
                      return;
                    await refresh();
                    setModal(null);
                  })
                }
                onCancel={() => setModal(null)}
              />
            )}
            {modal === 'settings' && (
              <LazyViewBoundary onDismiss={() => setModal(null)}>
                <StudioSettingsForm
                  settingsDraft={settingsDraft}
                  setSettingsDraft={setSettingsDraft}
                  setError={setError}
                  defaultModel={defaultModel}
                  catalogModels={catalogModels}
                  providers={providers}
                  workflows={workflows}
                  busy={busy}
                  onSave={() =>
                    void act(async () => {
                      const saved: StudioSettings = await api(
                        '/settings',
                        'PUT',
                        settingsPayload(settingsDraft),
                      );
                      setSettings(saved);
                      setModal(null);
                      setNotice(new InterfaceError('workspace.studioSettingsSaved'));
                    })
                  }
                  onOpen={setModal}
                  onValidateWorkflow={(id) =>
                    void act(async () => {
                      const r = await api('/workflows/' + id + '/validate', 'POST');
                      setNotice(
                        r.issues.length
                          ? r.issues
                          : new InterfaceError('workspace.workflowAvailable'),
                      );
                      setModal(null);
                    })
                  }
                />
              </LazyViewBoundary>
            )}
            {modal === 'workflow' && (
              <WorkflowEditor
                busy={busy}
                onSave={(body) =>
                  void act(async () => {
                    await api('/workflows', 'POST', body);
                    setWorkflows(await api('/workflows'));
                    setModal('settings');
                  })
                }
              />
            )}
          </section>
        </div>
      )}
      {developerMode && developerToolsOpen && (
        <LazyViewBoundary onDismiss={() => setDeveloperToolsOpen(false)}>
          <DeveloperToolsDialog
            pending={developerToolsPending}
            onClose={() => setDeveloperToolsOpen(false)}
          >
            <DeveloperSamples
              api={api}
              onPendingChange={setDeveloperToolsPending}
              onBeforeRemove={async (ids) => {
                const activeId = getActiveProject();
                if (activeId && ids.includes(activeId)) {
                  if (!leaveLayout()) return false;
                  await saveBeforeNavigation();
                }
                return true;
              }}
              onChanged={async (removedIds) => {
                markCharactersChanged();
                forgetOpened(removedIds);
                const activeId = getActiveProject();
                if (activeId && removedIds.includes(activeId)) goHome(true);
                await refresh(getActiveProject() || undefined);
              }}
            />
          </DeveloperToolsDialog>
        </LazyViewBoundary>
      )}
      {selectedExportEditor && (
        <CardExportOptionsDialog
          title={t('workspace.selectedExportOptionsForCards', {
            count: selectedExportEditor.ids.length,
            number: formatNumber(selectedExportEditor.ids.length),
          })}
          titleIsComplete
          options={selectedExportEditor.options}
          resetOptions={studioExportOptions}
          onRestoreFocus={selectedExportEditor.restoreFocus}
          onSave={async (options) => {
            await applySelectedExportOptions(
              options,
              selectedExportEditor.ids,
              selectedExportEditor.baseVersions,
              selectedExportEditor.linkedVersion,
            );
            setSelectedExportEditor(null);
          }}
          onClose={() => setSelectedExportEditor(null)}
        />
      )}
      {referenceReview && (
        <ReferencePreservationDialog
          name={referenceReview.asset.name}
          replacementName={referenceReview.replacementFile?.name}
          preview={referenceReview.preview}
          onClose={() => setReferenceReview(null)}
          onConfirm={async (choices) => {
            if (referenceReview.replacementFile) {
              const body = new FormData();
              body.append('file', referenceReview.replacementFile);
              body.append(
                'review',
                JSON.stringify({
                  expected_versions: referenceReview.preview.versions,
                  confirmed: true,
                  choices,
                }),
              );
              await api(
                '/projects/' +
                  referenceReview.projectId +
                  '/references/' +
                  referenceReview.asset.id +
                  '/replace',
                'POST',
                body,
              );
            } else {
              await api(
                referenceReview.scopedRemoval
                  ? '/projects/' +
                      referenceReview.projectId +
                      '/references/' +
                      referenceReview.asset.id +
                      '/preserve-and-remove'
                  : '/assets/' + referenceReview.asset.id + '/reference/preserve-and-remove',
                'POST',
                {expected_versions: referenceReview.preview.versions, confirmed: true, choices},
              );
            }
            await refresh(referenceReview.projectId);
            setReferenceReview(null);
          }}
        />
      )}
      {referenceSelection && project && (
        <ReuseReferenceDialog
          key={referenceSelection.asset.id}
          asset={referenceSelection.asset}
          cards={project.cards.map((card) => ({id: card.id, title: card.title}))}
          references={project.assets.filter((asset) =>
            ['source', 'character', 'style'].includes(asset.role),
          )}
          defaultTargetCardId={referenceSelection.defaultTargetCardId}
          fixedRole={referenceSelection.fixedRole}
          previewSrc={referenceSelection.previewUrl}
          projectRoleLimits={settings.reference_limits}
          supportedRolesForCard={supportedReferenceRolesForCard}
          referenceLimitForCard={referenceLimitForCard}
          totalLimit={settings.total_reference_limit ?? Infinity}
          onClose={() => {
            if (referenceSelection.previewUrl) URL.revokeObjectURL(referenceSelection.previewUrl);
            setReferenceSelection(null);
          }}
          onConfirm={async (
            role: ReferenceRole,
            targetCardId: string | null,
            removeReferenceIds: string[],
          ) => {
            setBusy(true);
            try {
              if (referenceSelection.uploadedFile) {
                await upload(role, referenceSelection.uploadedFile, removeReferenceIds);
                setNotice(new InterfaceError('generationDetails.referenceAdded'));
                return;
              }
              await api(
                '/projects/' +
                  project.id +
                  '/assets/' +
                  encodeURIComponent(referenceSelection.asset.id) +
                  '/reference',
                'POST',
                {
                  role,
                  target_card_id: targetCardId,
                  remove_reference_ids: removeReferenceIds,
                  ...(project.variant?.mode === 'linked'
                    ? {expected_version: project.linked_version}
                    : {}),
                },
              );
              await refresh(project.id);
              setNotice(new InterfaceError('generationDetails.referenceAdded'));
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
      {cardReview && (
        <CardPreservationDialog
          name={cardReview.card.title}
          preview={cardReview.preview}
          onClose={() => {
            cardReview.resolve(false);
            setCardReview(null);
          }}
          onConfirm={async (choices) => {
            await api(
              '/projects/' + project!.id + '/cards/' + cardReview.card.id + '/preserve-and-remove',
              'POST',
              {
                expected_versions: cardReview.preview.versions,
                confirmed: true,
                choices,
              },
            );
            cardReview.resolve(true);
            setCardReview(null);
          }}
        />
      )}
      {cardExportEditor && (
        <CardExportOptionsDialog
          title={cardExportEditor.title}
          options={cardExportEditor.options}
          resetOptions={studioExportOptions}
          onSave={saveCardExportOptions}
          onClose={() => setCardExportEditor(null)}
        />
      )}
      {finishing && project && (
        <TokenEditor
          asset={finishing}
          frames={project.assets.filter((a) => a.role === 'frame')}
          close={() => setFinishing(null)}
          save={(body) =>
            void act(async () => {
              await api('/assets/' + finishing.id + '/finish', 'POST', body);
              await refresh();
              setFinishing(null);
              setNotice(new InterfaceError('workspace.tokenSaved'));
            })
          }
          uploadFrame={(f) => void act(() => upload('frame', f))}
        />
      )}
    </div>
  );
}
