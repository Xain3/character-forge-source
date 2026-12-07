import React, {Suspense, useEffect, useRef, useState} from 'react';
import {
  applyFrontendDefault,
  formatNumber,
  formatList,
  interfaceError,
  InterfaceError,
} from './i18n';
import {Trans, useTranslation} from 'react-i18next';
import {createRoot} from 'react-dom/client';
import {
  Flame,
  Plus,
  Play,
  Settings,
  Layers,
  Grid2X2,
  Bookmark,
  History,
  Image as ImageIcon,
  X,
  Upload,
  WandSparkles,
  Check,
  Trash2,
  RefreshCw,
  CircleHelp,
  Info,
  PanelLeftClose,
  PanelLeftOpen,
  Wrench,
  Tag,
} from './icons';
import {SizeControl, supportsSize} from './SizeControl';
import {RunAllButton} from './RunAllButton';
import {CardExportOptionsDialog, ImageExport} from './ImageExport';
import {ProjectExport, ProjectExportDialog} from './ProjectExport';
import {defaultExportOptions, downloadProjectExport, type ImageExportOptions} from './imageExport';
import {SelectedCardActions} from './SelectedCardActions';
import {CardOptions} from './CardOptions';
import {SavedCardEditor, SavedIndicators} from './SavedCardEditor';
import {CardModelInfo} from './CardModelInfo';
import {CardAvailabilityNotice} from './CardAvailabilityNotice';
import {cardContent, type SavedCopy, type SavedLink} from './savedCards';
import {ThemeModeButton} from './ThemeModeButton';
import {initializeTheme} from './theme';
import diagnosticsI18n from './diagnosticsI18n';
import {
  cardMainImage,
  cardShowsLivePreview,
  generationSeries,
  generationVersions,
} from './versions';
import {GenerationControls, PromptPreview, VersionHistory} from './GenerationControls';
import {assetGenerationRun, GenerationDetails} from './GenerationDetails';
import {
  CharacterLibrary,
  type CharacterLibraryHandle,
  type CharacterSummary,
} from './CharacterLibrary';
import {AssetUsage, assetUsages} from './AssetUsage';
import type {PrimitivePreset, PrimitivePresetContent} from './PrimitivePresets';
import {PresetUpdate} from './PresetUpdate';
import type {TagType} from './ImageTags';
import {retainCards, selectAllCards, selectCard, selectionState} from './cardSelection';
import {
  WorkspaceSearch,
  WorkspaceSearchResult,
  sectionKeys,
  workspaceSections,
  type WorkspaceSearchItem,
  type WorkspaceSearchFields,
  matchesSearch,
  type WorkspaceSection,
} from './WorkspaceSearch';
import './icons.css';
import {
  hasTagFilter,
  initialTagFilter,
  matchesTagFilter,
  WorkspaceTagFilter,
} from './WorkspaceTagFilter';
import './style.css';
import './light-theme.css';
import './home-sidebar.css';
import './button-interactions.css';
import './studio-settings.css';
import './generation-cards.css';
import './workspace-toolbar.css';

const LazyModelManager = React.lazy(() =>
  import('./ModelManager').then(({ModelManager}) => ({default: ModelManager})),
);
const LazyLayoutTemplates = React.lazy(() =>
  import('./CardLibraries').then(({LayoutTemplates}) => ({default: LayoutTemplates})),
);
const LazySavedCards = React.lazy(() =>
  import('./CardLibraries').then(({SavedCards}) => ({default: SavedCards})),
);
const LazyImageViewer = React.lazy(() =>
  import('./ImageViewer').then(({ImageViewer}) => ({default: ImageViewer})),
);
const LazyFolderBrowser = React.lazy(() =>
  import('./FolderBrowser').then(({FolderBrowser}) => ({default: FolderBrowser})),
) as typeof import('./FolderBrowser').FolderBrowser;
const LazyArchivedCards = React.lazy(() =>
  import('./ArchivedCards').then(({ArchivedCards}) => ({default: ArchivedCards})),
);
const LazyPrimitivePresets = React.lazy(() =>
  import('./PrimitivePresets').then(({PrimitivePresets}) => ({default: PrimitivePresets})),
);
const LazyImageTags = React.lazy(() =>
  import('./ImageTags').then(({ImageTags}) => ({default: ImageTags})),
);
const LazyManageTagsDialog = React.lazy(() =>
  import('./ImageTags').then(({ManageTagsDialog}) => ({default: ManageTagsDialog})),
);
const LazyLanguageSettings = React.lazy(() =>
  import('./LanguageSettings').then(({LanguageSettings}) => ({default: LanguageSettings})),
);
const LazyThemeSettings = React.lazy(() =>
  import('./ThemeSettings').then(({ThemeSettings}) => ({default: ThemeSettings})),
);
const LazyDeveloperSamples = React.lazy(() =>
  import('./DeveloperSamples').then(({DeveloperSamples}) => ({default: DeveloperSamples})),
);
const LazyDeveloperToolsDialog = React.lazy(() =>
  import('./DeveloperToolsDialog').then(({DeveloperToolsDialog}) => ({
    default: DeveloperToolsDialog,
  })),
);

initializeTheme();

type Card = SavedLink & {
  id: string;
  created?: string;
  title: string;
  prompt: string;
  provider: string;
  parameters: Record<string, unknown>;
  workflow_id: string | null;
  parent_id: string | null;
  model_override?: string | null;
  tags?: string[];
  export_options?: ImageExportOptions | null;
  preset_source?: {preset_id: string; revision: number} | null;
  cleared_output_ids?: string[];
  main_image_id?: string;
  provenance?: unknown;
};
type StartupPage = 'home' | 'last_opened' | 'last_edited';
type StudioSettings = {
  instructions: string;
  comfyui_url: string;
  openai_model: string | null;
  open_character_on_startup: boolean;
  startup_page?: StartupPage | null;
  default_export_format?: ImageExportOptions['format'];
  template_count_placement?: 'right' | 'below';
};
type ModelInfo = {
  id: string;
  label: string;
  alias?: string;
  catalogued: boolean;
  status?: 'current' | 'retiring' | 'deprecated';
  active?: boolean;
  capabilities: Record<string, unknown>;
  parameters: Record<
    string,
    {
      type?: string;
      format?: string;
      pattern?: string;
      default?: unknown;
      minimum?: number;
      maximum?: number;
      values?: unknown[];
      description?: string;
      target?: string[];
      requires?: {parameter: string; values: unknown[]};
    }
  >;
};
type ProviderInfo = {
  id: string;
  name: string;
  configured: boolean;
  model?: string;
  default_model?: string;
  models?: ModelInfo[];
  custom_model_parameters?: ModelInfo['parameters'];
  workflows?: ModelInfo[];
};
type ProjectSummary = CharacterSummary;
type Asset = {
  id: string;
  role: string;
  name: string;
  path: string;
  run_id?: string;
  source_id?: string;
  image_tag_ids?: string[];
};
type Run = {
  id: string;
  card_id: string;
  title: string;
  status: string;
  message: string;
  outputs: string[];
  selected: string | null;
  snapshot: unknown;
  created?: string;
  percent?: number;
  preview?: string;
  preview_version?: number;
  series_id?: string | null;
  source_asset_id?: string;
};
type Project = {
  id: string;
  name: string;
  instructions: string;
  cards: Card[];
  archived_cards?: Card[];
  assets: Asset[];
  runs: Run[];
};
type Workflow = {
  id: string;
  name: string;
  graph: Record<string, {class_type: string; inputs: Record<string, unknown>}>;
  mappings: Record<string, string[]>;
  outputs: string[];
};
const presetKeys: Record<string, string> = {
  Pose: 'workspace.presets.pose',
  Expression: 'workspace.presets.expression',
  Equipment: 'workspace.presets.equipment',
  Transformation: 'workspace.presets.transformation',
  Portrait: 'workspace.presets.portrait',
  'Framed token': 'workspace.presets.framedToken',
  'Top-down token': 'workspace.presets.topDownToken',
  Miniature: 'workspace.presets.miniature',
};
const referenceKeys = {
  source: {
    title: 'workspace.references.source.title',
    help: 'workspace.references.source.help',
    action: 'workspace.references.source.action',
  },
  character: {
    title: 'workspace.references.character.title',
    help: 'workspace.references.character.help',
    action: 'workspace.references.character.action',
  },
  style: {
    title: 'workspace.references.style.title',
    help: 'workspace.references.style.help',
    action: 'workspace.references.style.action',
  },
};
const workflowRoleKeys: Record<string, string> = {
  prompt: 'workspace.workflowEditor.roles.prompt',
  source: 'workspace.workflowEditor.roles.source',
  character1: 'workspace.workflowEditor.roles.character1',
  character2: 'workspace.workflowEditor.roles.character2',
  character3: 'workspace.workflowEditor.roles.character3',
  style: 'workspace.workflowEditor.roles.style',
};
const parameterTypeKeys: Record<string, string> = Object.assign(Object.create(null), {
  integer: 'workspace.parameterTypes.integer',
  number: 'workspace.parameterTypes.number',
  string: 'workspace.parameterTypes.string',
  boolean: 'workspace.parameterTypes.boolean',
  enum: 'workspace.parameterTypes.enum',
});
const parameterDescriptionKeys: Record<string, string> = {
  'Number of images to generate (Character Forge limits this to 4).':
    'workspace.parameterDescriptions.imageCountLimited',
  'Number of images to generate.': 'workspace.parameterDescriptions.imageCount',
  'auto or dimensions in multiples of 16 with an aspect ratio between 1:3 and 3:1.':
    'workspace.parameterDescriptions.dimensionsFlexible',
  'Requested image dimensions.': 'workspace.parameterDescriptions.dimensions',
  'Rendering detail.': 'workspace.parameterDescriptions.renderingDetail',
  'Image generation quality.': 'workspace.parameterDescriptions.generationQuality',
  'How much the model plans before rendering.': 'workspace.parameterDescriptions.complexity',
  'Requested background treatment.': 'workspace.parameterDescriptions.background',
  "Output format supported by Character Forge's image pipeline.":
    'workspace.parameterDescriptions.outputFormat',
  'Compression level; only applicable to JPEG and WebP output.':
    'workspace.parameterDescriptions.compression',
};
const parameterEnumKeys: Record<string, Record<string, string>> = {
  quality: {
    auto: 'workspace.parameterEnums.auto',
    low: 'workspace.parameterEnums.low',
    medium: 'workspace.parameterEnums.medium',
    high: 'workspace.parameterEnums.high',
    xhigh: 'workspace.parameterEnums.xhigh',
    max: 'workspace.parameterEnums.max',
  },
  complexity: {
    low: 'workspace.parameterEnums.low',
    medium: 'workspace.parameterEnums.medium',
    high: 'workspace.parameterEnums.high',
  },
  background: {
    auto: 'workspace.parameterEnums.auto',
    transparent: 'workspace.parameterEnums.transparent',
    opaque: 'workspace.parameterEnums.opaque',
  },
  output_format: {
    png: 'workspace.parameterEnums.png',
    jpeg: 'workspace.parameterEnums.jpeg',
    webp: 'workspace.parameterEnums.webp',
  },
  size: {
    auto: 'workspace.parameterEnums.auto',
    '1024x1024': 'workspace.parameterEnums.square',
    '1536x1024': 'workspace.parameterEnums.landscape',
    '1024x1536': 'workspace.parameterEnums.portrait',
  },
};
const statusKeys: Record<string, string> = {
  queued: 'workspace.statuses.queued',
  running: 'workspace.statuses.running',
  waiting: 'workspace.statuses.waiting',
  blocked: 'workspace.statuses.blocked',
  completed: 'workspace.statuses.completed',
  failed: 'workspace.statuses.failed',
  cancelled: 'workspace.statuses.cancelled',
  interrupted: 'workspace.statuses.interrupted',
};
function catalogKey(keys: Record<string, string>, value: string) {
  return Object.prototype.hasOwnProperty.call(keys, value) ? keys[value] : undefined;
}
export async function api(path: string, method = 'GET', body?: unknown) {
  const res = await fetch('/api' + path, {
    method,
    headers: body instanceof FormData ? {} : {'Content-Type': 'application/json'},
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
  }).catch((error) => {
    if (error instanceof Error && !(error instanceof TypeError)) throw error;
    throw new InterfaceError('errors.requestFailed');
  });
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    if (e?.detail == null) throw new InterfaceError('errors.requestFailed');
    throw new Error(typeof e.detail === 'string' ? e.detail : JSON.stringify(e.detail));
  }
  return res.status === 204 ? null : res.json();
}
const file = (id: string) => '/api/assets/' + id + '/file';
const lastCharacterKey = 'character-forge:last-character';
const startupPage = (settings: StudioSettings): StartupPage =>
  settings.startup_page || (settings.open_character_on_startup === false ? 'home' : 'last_opened');
function configuredDeveloperMode(config: unknown) {
  if (
    !config ||
    typeof config !== 'object' ||
    !('developer_mode' in config) ||
    typeof config.developer_mode !== 'boolean'
  )
    throw new InterfaceError('languageSettings.invalidConfig');
  return config.developer_mode;
}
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
    [card, setCard] = useState<Card | null>(null),
    [preset, setPreset] = useState('Pose'),
    [selected, setSelected] = useState<string[]>([]),
    [finishing, setFinishing] = useState<Asset | null>(null),
    [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFields, setSearchFields] = useState<WorkspaceSearchFields>('name');
  const [tagFilter, setTagFilter] = useState(initialTagFilter);
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const [manageTags, setManageTags] = useState<{projectId: string; tab: TagType} | null>(null);
  const [imageTagRevision, setImageTagRevision] = useState(0);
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
    setImageSearchTags([]);
    setImageSearchTagsStatus('loading');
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
  }, [searchProjectId, project?.assets, needsImageSearchTags, imageTagRevision]);
  const [savedEditing, setSavedEditing] = useState<Card | null>(null);
  const [librarySelection, setLibrarySelection] = useState<'character' | 'template' | null>(null);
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
    }),
    [settingsDraft, setSettingsDraft] = useState<StudioSettings>({
      instructions: '',
      comfyui_url: '',
      openai_model: null,
      open_character_on_startup: true,
    }),
    [name, setName] = useState(''),
    [params, setParams] = useState('{}');
  const [cardExportEditor, setCardExportEditor] = useState<{
    cardId: string | null;
    title: string;
    options: ImageExportOptions;
    baseVersion?: string;
  } | null>(null);
  const [selectedExportEditor, setSelectedExportEditor] = useState<{
    projectId: string;
    ids: string[];
    baseVersions: Record<string, string>;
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
  const studioExportOptions = {
    ...defaultExportOptions,
    format: settings.default_export_format || 'original',
  };
  const cardExportOptions = {...studioExportOptions, ...card?.export_options};
  const cardExportDimensions =
    cardExportOptions.max_width === null
      ? cardExportOptions.max_height === null
        ? t('workspace.cardExportOriginalDimensions')
        : t('workspace.cardExportMaxHeight', {height: formatNumber(cardExportOptions.max_height)})
      : cardExportOptions.max_height === null
        ? t('workspace.cardExportMaxWidth', {width: formatNumber(cardExportOptions.max_width)})
        : t('workspace.cardExportMaxDimensions', {
            width: formatNumber(cardExportOptions.max_width),
            height: formatNumber(cardExportOptions.max_height),
          });
  const navigation = useRef(0),
    activeProject = useRef<string | null>(null),
    modeRequest = useRef(0),
    projectListRequest = useRef(0),
    libraryInitRequest = useRef(0),
    openedTimestamps = useRef<Record<string, string>>({});
  const characterLibraryRef = useRef<CharacterLibraryHandle>(null);
  const presetDirty = useRef(false),
    presetDraftBaseline = useRef(''),
    duplicatePresetDraft = useRef(false),
    presetCatalogRequest = useRef(0);
  const instructionDraft = useRef<{id: string; value: string} | null>(null),
    instructionRevision = useRef(0),
    instructionSave = useRef<Promise<void> | null>(null),
    characterRevision = useRef(0);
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
  function clearRemembered(id: string) {
    if (window.localStorage.getItem(lastCharacterKey) === id)
      window.localStorage.removeItem(lastCharacterKey);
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
  useEffect(() => {
    if (!searchProjectId || (!searchAll && !filterPanelOpen && tab !== 'saved-cards')) return;
    let active = true;
    setSearchLibraryStatus('loading');
    setSearchLibraries({templates: [], saved: [], archivedTags: []});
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
  }, [searchProjectId, project?.cards, searchAll, filterPanelOpen, tab]);
  useEffect(() => {
    if (!layoutDirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [layoutDirty]);
  function goHome(confirmed = false) {
    if (!confirmed && !leaveLayout()) return;
    setShowCharacterLibrary(false);
    navigation.current++;
    activeProject.current = null;
    instructionDraft.current = null;
    instructionRevision.current++;
    setProject(null);
    setViewing(null);
    setSelected([]);
    setSearchQuery('');
    setSearchAll(false);
    setTagFilter(initialTagFilter());
    setFilterPanelOpen(false);
    setManageTags(null);
    setTabState('board');
    setNotice('');
  }
  function mergeOpened(list: ProjectSummary[]) {
    return list.map((item) => {
      const openedAt = openedTimestamps.current[item.id];
      return openedAt && openedAt > (item.last_opened_at || '')
        ? {...item, last_opened_at: openedAt}
        : item;
    });
  }
  async function refreshOnce(id = project?.id): Promise<boolean> {
    const version = navigation.current,
      revision = instructionRevision.current,
      characterVersion = characterRevision.current,
      listRequest = ++projectListRequest.current;
    const list: ProjectSummary[] = await api('/projects');
    if (
      listRequest !== projectListRequest.current ||
      characterVersion !== characterRevision.current
    )
      return false;
    setProjects(mergeOpened(list));
    setLibraryStatus('ready');
    setLibraryError(null);
    const remembered = window.localStorage.getItem(lastCharacterKey);
    if (remembered && !list.some((item) => item.id === remembered)) clearRemembered(remembered);
    if (id && version === navigation.current && activeProject.current === id) {
      if (!list.some((item) => item.id === id)) {
        clearRemembered(id);
        goHome();
        return true;
      }
      try {
        const updated: Project = await api('/projects/' + id);
        if (listRequest !== projectListRequest.current) return false;
        if (version === navigation.current && activeProject.current === id)
          setProject((current) => ({
            ...updated,
            name:
              characterVersion !== characterRevision.current && current?.id === id
                ? current.name
                : updated.name,
            instructions:
              instructionDraft.current?.id === id
                ? instructionDraft.current.value
                : revision !== instructionRevision.current && current?.id === id
                  ? current.instructions
                  : updated.instructions,
          }));
      } catch (error) {
        const latest: ProjectSummary[] = await api('/projects');
        if (
          listRequest !== projectListRequest.current ||
          characterVersion !== characterRevision.current
        )
          return false;
        setProjects(mergeOpened(latest));
        setLibraryStatus('ready');
        setLibraryError(null);
        if (
          version === navigation.current &&
          activeProject.current === id &&
          !latest.some((item) => item.id === id)
        ) {
          clearRemembered(id);
          goHome();
          return true;
        }
        throw error;
      }
    }
    return true;
  }
  async function refresh(id = project?.id): Promise<void> {
    await refreshOnce(id);
  }
  async function openProject(id: string, confirmed = false) {
    if (!confirmed && !leaveLayout()) return;
    setShowCharacterLibrary(false);
    const version = ++navigation.current;
    activeProject.current = id;
    instructionDraft.current = null;
    instructionRevision.current++;
    setViewing(null);
    setSelected([]);
    setTabState('board');
    setSearchQuery('');
    setSearchAll(false);
    setTagFilter(initialTagFilter());
    setFilterPanelOpen(false);
    setManageTags(null);
    while (version === navigation.current && activeProject.current === id) {
      if (await refreshOnce(id)) break;
    }
    if (version === navigation.current && activeProject.current === id) {
      window.localStorage.setItem(lastCharacterKey, id);
      const opened: ProjectSummary = await api('/projects/' + id + '/open', 'POST');
      if (opened?.last_opened_at && opened.last_opened_at > (openedTimestamps.current[id] || ''))
        openedTimestamps.current[id] = opened.last_opened_at;
      if (version === navigation.current) {
        setProjects((items) =>
          items.map((item) =>
            item.id === id
              ? {
                  ...item,
                  last_opened_at:
                    (item.last_opened_at || '') > (opened.last_opened_at || '')
                      ? item.last_opened_at
                      : opened.last_opened_at,
                }
              : item,
          ),
        );
      }
    }
  }
  function saveInstructions(current: Project) {
    const draft = instructionDraft.current;
    if (!draft || draft.id !== current.id) return;
    const value = draft.value,
      revision = instructionRevision.current,
      previous = instructionSave.current;
    const save = (async () => {
      if (previous) await previous.catch(() => {});
      await api('/projects/' + current.id + '/instructions', 'PATCH', {instructions: value});
      if (instructionDraft.current?.id === current.id && instructionRevision.current === revision) {
        instructionDraft.current = null;
        instructionRevision.current++;
      }
    })();
    instructionSave.current = save;
    void act(async () => {
      try {
        await save;
      } finally {
        if (instructionSave.current === save) instructionSave.current = null;
      }
    });
    return save;
  }
  async function saveBeforeNavigation() {
    while (instructionSave.current || (project && instructionDraft.current?.id === project.id)) {
      if (instructionSave.current) await instructionSave.current;
      else if (project) await saveInstructions(project);
    }
  }
  async function refreshDeveloperMode() {
    const request = ++modeRequest.current;
    try {
      const mode = configuredDeveloperMode(await api('/frontend-config'));
      if (request === modeRequest.current) setDeveloperMode(mode);
    } catch (error) {
      if (request === modeRequest.current) console.error(diagnosticsI18n.t('configFailed'), error);
    }
  }
  async function initializeLibrary(restoreStartup: boolean) {
    const initRequest = ++libraryInitRequest.current,
      version = navigation.current;
    let loaded = false;
    setLibraryStatus('loading');
    setLibraryError(null);
    try {
      setPresets(await api('/presets'));
      setWorkflows(await api('/workflows'));
      const config: StudioSettings = await api('/settings');
      setSettings(config);
      setProviders(await api('/providers'));
      const characterVersion = characterRevision.current,
        listRequest = ++projectListRequest.current;
      const p: ProjectSummary[] = await api('/projects');
      if (initRequest !== libraryInitRequest.current) return;
      if (
        listRequest !== projectListRequest.current ||
        characterVersion !== characterRevision.current
      ) {
        if (await refreshOnce(activeProject.current || undefined)) loaded = true;
        return;
      }
      setProjects(mergeOpened(p));
      setLibraryStatus('ready');
      setLibraryError(null);
      loaded = true;
      const lastId = window.localStorage.getItem(lastCharacterKey);
      if (lastId && !p.some((item) => item.id === lastId)) clearRemembered(lastId);
      const page = startupPage(config);
      if (restoreStartup && p.length && page !== 'home' && version === navigation.current) {
        const target =
          page === 'last_edited'
            ? p.reduce((latest, item) =>
                (item.last_edited_at || item.created || '') >
                (latest.last_edited_at || latest.created || '')
                  ? item
                  : latest,
              )
            : p.find((p) => p.id === lastId) || p[0];
        await openProject(target.id);
      }
    } catch (error) {
      if (initRequest !== libraryInitRequest.current) return;
      if (loaded) setError(error);
      else {
        setLibraryError(error);
        setLibraryStatus('error');
        setError(error);
      }
    }
  }
  useEffect(() => {
    void act(() => initializeLibrary(true));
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
      void refresh(activeProject.current || undefined).catch((error) =>
        console.error(diagnosticsI18n.t('projectRefreshFailed'), error),
      );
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
      modeRequest.current++;
    };
  }, []);
  useEffect(() => {
    if (!project) return;
    const es = new EventSource('/api/events/' + project.id);
    es.onopen = () => {
      if (activeProject.current === project.id) void refreshDeveloperMode();
    };
    es.onmessage = () => {
      if (activeProject.current === project.id)
        void refresh(project.id).catch((error) =>
          console.error(diagnosticsI18n.t('projectRefreshFailed'), error),
        );
    };
    return () => es.close();
  }, [project?.id]);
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
  function presetValues(key: string) {
    const matched = key.startsWith('custom:')
      ? customPresets.find((item) => !item.builtin && item.id === key.slice(7))
      : customPresets.find((item) => item.builtin && item.id === 'builtin:' + key);
    const content: PrimitivePresetContent = matched?.preset || {
      title: key,
      prompt: presets[key] || '',
    };
    const provider = content.provider || (content.workflow_id ? 'comfyui' : 'openai'),
      model_override = content.model_override || null,
      workflow_id = content.workflow_id || null;
    const defaults =
      provider === 'openai'
        ? openaiParameterDefaults(model_override || settings.openai_model || defaultModel)
        : {};
    return {
      title: content.title,
      prompt: content.prompt,
      provider,
      model_override,
      workflow_id,
      parameters: {...defaults, ...(content.parameters || {})},
      tags: content.tags || [],
      export_options: content.export_options
        ? {...defaultExportOptions, ...content.export_options}
        : null,
      preset_source: matched
        ? {preset_id: matched.id, revision: matched.revision}
        : Object.hasOwn(presets, key)
          ? {preset_id: 'builtin:' + key, revision: 1}
          : null,
    };
  }
  function presetSnapshot(value: Card, parameters: string) {
    let parsed: unknown = parameters;
    try {
      parsed = JSON.parse(parameters);
    } catch {}
    return JSON.stringify({
      title: value.title,
      prompt: value.prompt,
      provider: value.provider,
      model_override: value.model_override || null,
      workflow_id: value.workflow_id || null,
      parameters: parsed,
      tags: value.tags || [],
      export_options: value.export_options || null,
    });
  }
  function newCard() {
    const available = preset.startsWith('custom:')
      ? customPresets.some(
          (item) => !item.builtin && !item.archived && 'custom:' + item.id === preset,
        )
      : Object.hasOwn(presets, preset);
    const firstCustom = customPresets.find((item) => !item.builtin && !item.archived);
    const key = available
      ? preset
      : Object.keys(presets)[0] || (firstCustom ? 'custom:' + firstCustom.id : '');
    const values = presetValues(key);
    const next: Card = {id: '', parent_id: null, ...values};
    const parameters = JSON.stringify(values.parameters, null, 2);
    setPreset(key);
    setCard(next);
    setParams(parameters);
    duplicatePresetDraft.current = false;
    presetDraftBaseline.current = presetSnapshot(next, parameters);
    setModal('card');
  }
  function duplicateCard(source: Card) {
    const {
      id,
      created,
      cleared_output_ids,
      main_image_id,
      provenance,
      saved_source,
      saved_status,
      edit_version,
      ...content
    } = source;
    const next: Card = {...content, id: ''};
    const parameters = JSON.stringify(next.parameters, null, 2);
    setPreset('original:' + id);
    setCard(next);
    setParams(parameters);
    duplicatePresetDraft.current = true;
    presetDraftBaseline.current = presetSnapshot(next, parameters);
    setModal('card');
  }
  function changeStartingPreset(key: string) {
    if (!card) return;
    const values = presetValues(key);
    const next = {...card, ...values};
    const parameters = JSON.stringify(values.parameters, null, 2);
    const preview =
      values.prompt +
      '\n\n' +
      JSON.stringify(
        {
          provider: values.provider,
          model: values.model_override,
          workflow: values.workflow_id,
          parameters: values.parameters,
          tags: values.tags,
          export_options: values.export_options,
        },
        null,
        2,
      );
    if (
      (duplicatePresetDraft.current ||
        presetSnapshot(card, params) !== presetDraftBaseline.current) &&
      !window.confirm(t('workspace.replacePresetDraft', {title: values.title, prompt: preview}))
    )
      return;
    setPreset(key);
    setCard(next);
    setParams(parameters);
    duplicatePresetDraft.current = false;
    presetDraftBaseline.current = presetSnapshot(next, parameters);
  }
  function editCard(c: Card) {
    const {
      cleared_output_ids,
      main_image_id,
      provenance,
      saved_source,
      saved_status,
      edit_version,
      ...editable
    } = c;
    setCard({...editable, edit_version});
    setParams(JSON.stringify(c.parameters, null, 2));
    setModal('card');
  }
  function openCardExportOptions(target: Card) {
    setCardExportEditor({
      cardId: target.id || null,
      title: target.title,
      baseVersion: target.edit_version,
      options: {...studioExportOptions, ...target.export_options},
    });
  }
  function editCardExportOptions(cardId: string) {
    const target = project?.cards.find((item) => item.id === cardId);
    if (target) openCardExportOptions(target);
  }
  async function saveCardExportOptions(options: ImageExportOptions) {
    if (!cardExportEditor) return;
    const {cardId, baseVersion} = cardExportEditor;
    if (cardId) {
      const saved: Card = await api('/cards/' + cardId + '/export-options', 'PUT', {
        ...options,
        ...(baseVersion ? {base_version: baseVersion} : {}),
      });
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
  ) {
    if (!project) return;
    setBusy(true);
    try {
      await api('/projects/' + project.id + '/cards/batch-export-options', 'POST', {
        card_ids: ids,
        export_options: exportOptions,
        ...(baseVersions ? {base_versions: baseVersions} : {}),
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
    const selectedSet = new Set(selected);
    const selectedCards = project.cards.filter((item) => selectedSet.has(item.id));
    if (!selectedCards.length) return;
    const cardOptions = Object.fromEntries(
      selectedCards.map((item) => [item.id, {...studioExportOptions, ...item.export_options}]),
    );
    const excludedCardIds = project.cards
      .filter((item) => !selectedSet.has(item.id))
      .map((item) => item.id);
    const runById = new Map(project.runs.map((run) => [run.id, run]));
    const assetById = new Map(project.assets.map((asset) => [asset.id, asset]));
    const skippedCards: string[] = [];
    const includedAssetIds = selectedCards.flatMap((item) => {
      const recent = project.runs
        .slice()
        .reverse()
        .find((run) => run.card_id === item.id);
      const id = cardShowsLivePreview(item, recent)
        ? undefined
        : cardMainImage(item, project.runs, project.assets);
      const asset = id ? assetById.get(id) : undefined;
      const run = asset?.run_id ? runById.get(asset.run_id) : undefined;
      if (
        id &&
        asset &&
        run &&
        run.card_id === item.id &&
        ['output', 'finished'].includes(asset.role)
      )
        return [id];
      skippedCards.push(item.title);
      return [];
    });
    if (!includedAssetIds.length) throw new InterfaceError('workspace.selectedExportNoImages');
    await downloadProjectExport(
      project.id,
      cardOptions,
      new AbortController().signal,
      excludedCardIds,
      includedAssetIds,
      false,
    );
    if (skippedCards.length)
      setNotice(
        new InterfaceError('workspace.selectedExportSkipped', {titles: formatList(skippedCards)}),
      );
  }
  async function upload(role: string, f: File) {
    if (!project) return;
    const body = new FormData();
    body.append('file', f);
    body.append('role', role);
    await api('/projects/' + project.id + '/assets', 'POST', body);
    await refresh();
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
  async function cardAction(path: string, body: unknown, message: string) {
    if (!project) return;
    setBusy(true);
    try {
      await api(path, 'POST', body);
      await refresh(project.id);
      if (activeProject.current === project.id) setNotice(new InterfaceError(message));
    } finally {
      setBusy(false);
    }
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
  const selectedModel = models.find(
    (model) => model.id === (card?.model_override?.trim() || settings.openai_model || defaultModel),
  );
  const modelDefaultBackend =
    selectedModel && openaiProvider ? 'openai' : card?.provider || 'openai';
  const modelDefaultBackendName =
    providers.find((provider) => provider.id === modelDefaultBackend)?.name ||
    t('workspace.openaiImages');
  const selectedWorkflow = providers
    .find((p) => p.id === 'comfyui')
    ?.workflows?.find((workflow) => workflow.id === card?.workflow_id);
  function presetLabel(value: string) {
    const key = catalogKey(presetKeys, value);
    return key ? t(key) : value;
  }
  function parameterEnumLabel(parameter: string, value: unknown) {
    const label = String(value);
    const values = Object.prototype.hasOwnProperty.call(parameterEnumKeys, parameter)
      ? parameterEnumKeys[parameter]
      : undefined;
    const key = values ? catalogKey(values, label) : undefined;
    return key ? t(key) : label;
  }
  function parameterDescription(value: string) {
    const key = catalogKey(parameterDescriptionKeys, value);
    return key ? t(key) : value;
  }
  function statusLabel(value: string) {
    const key = catalogKey(statusKeys, value);
    return key ? t(key) : value;
  }
  function workflowRoleLabel(value: string) {
    const key = catalogKey(workflowRoleKeys, value);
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
  function setCardProvider(provider: string) {
    if (!card) return;
    const modelId = card.model_override?.trim() || settings.openai_model || defaultModel;
    const parameters = provider === 'comfyui' ? {} : openaiParameterDefaults(modelId);
    setCard({...card, provider, parameters});
    setParams(JSON.stringify(parameters, null, 2));
  }
  const cardParameterValues = (() => {
    try {
      const parsed: unknown = JSON.parse(params);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : card?.parameters || {};
    } catch {
      return card?.parameters || {};
    }
  })();
  const sizeDefinition = card?.provider === 'openai' ? selectedModel?.parameters.size : undefined;
  const friendlySize =
    supportsSize(sizeDefinition) &&
    (!sizeDefinition?.requires ||
      sizeDefinition.requires.values.includes(
        cardParameterValues[sizeDefinition.requires.parameter],
      ));
  const otherOverrides =
    card?.provider === 'openai'
      ? Object.entries(selectedModel?.parameters || {})
          .filter(
            ([name, definition]) =>
              (name !== 'size' || !friendlySize) &&
              Object.prototype.hasOwnProperty.call(cardParameterValues, name) &&
              cardParameterValues[name] !== definition.default,
          )
          .map(([name]) => `${name}: ${parameterEnumLabel(name, cardParameterValues[name])}`)
      : [];
  const advancedOverrides: string[] = [];
  if (card && card.provider !== modelDefaultBackend)
    advancedOverrides.push(
      t('workspace.overrideBackend', {
        value: providers.find((provider) => provider.id === card.provider)?.name || card.provider,
      }),
    );
  if (card?.provider === 'openai' && card.model_override?.trim())
    advancedOverrides.push(
      t('workspace.overrideModel', {
        value: selectedModel?.alias || selectedModel?.label || card.model_override,
      }),
    );
  if (card?.provider === 'comfyui' && card.workflow_id)
    advancedOverrides.push(
      t('workspace.overrideWorkflow', {
        value:
          selectedWorkflow?.label ||
          workflows.find((workflow) => workflow.id === card.workflow_id)?.name ||
          card.workflow_id,
      }),
    );
  try {
    const parsed: unknown = JSON.parse(params);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    for (const [name, value] of Object.entries(parsed))
      if (
        card &&
        (card.provider !== 'openai' ||
          !Object.prototype.hasOwnProperty.call(selectedModel?.parameters || {}, name))
      )
        advancedOverrides.push(
          `${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
        );
  } catch {
    if (modal === 'card') advancedOverrides.push(t('workspace.overrideInvalidJson'));
  }
  function overrideBadge(items: string[]) {
    const description = items.join('\n');
    return (
      items.length > 0 && (
        <span
          role="img"
          className="settings-override-badge"
          tabIndex={0}
          title={description}
          aria-label={t('workspace.overrideDetails', {details: description})}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') e.preventDefault();
            e.stopPropagation();
          }}
        >
          {t('workspace.overrides', {count: items.length})}
        </span>
      )
    );
  }
  function updateCardParameter(name: string, value: unknown) {
    if (!card) return;
    let parameters: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(params);
      parameters =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? {...(parsed as Record<string, unknown>)}
          : {...card.parameters};
    } catch {
      parameters = {...card.parameters};
    }
    if (value === undefined) delete parameters[name];
    else parameters[name] = value;
    setCard({...card, parameters});
    setParams(JSON.stringify(parameters, null, 2));
  }
  function openSettings() {
    setSettingsDraft({...settings});
    setModal('settings');
  }
  async function characterAction(
    action: 'rename' | 'duplicate' | 'createFrom' | 'delete',
    character: ProjectSummary,
    newName: string,
  ) {
    const leaves =
      action === 'duplicate' ||
      action === 'createFrom' ||
      (action === 'delete' && activeProject.current === character.id);
    if (leaves && !leaveLayout()) return;
    await saveBeforeNavigation();
    if (action === 'rename') {
      const renamed: ProjectSummary | undefined = await api(
        '/projects/' + character.id + '/name',
        'PATCH',
        {name: newName},
      );
      characterRevision.current++;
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
      characterRevision.current++;
      clearRemembered(character.id);
      if (activeProject.current === character.id) goHome(true);
      await refresh(activeProject.current || undefined);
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
  const filterTags = (tags: string[], tagsKnown = true) =>
    !activeTagFilter || (tagsKnown && matchesTagFilter(tags, tagFilter, searchQuery, searchFields));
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
        filterTags(item.tags || [], item.tagsKnown)));
  const visibleCards =
    project?.cards.filter(
      (item) =>
        matchesSearch(item.title, item.tags || [], searchQuery, searchFields) &&
        filterTags(item.tags || []),
    ) || [];
  const cardIds = visibleCards.map((card) => card.id);
  const hiddenSelectedCount = (project?.cards || []).filter(
    (item) => selected.includes(item.id) && !cardIds.includes(item.id),
  ).length;
  const archivedCards = (project?.archived_cards || []).filter(
    (item) =>
      matchesSearch(item.title, item.tags || [], searchQuery, searchFields) &&
      filterTags(item.tags || []),
  );
  const allCardsSelected = selectionState(cardIds, selected).all;
  const searchResults: Record<WorkspaceSection, WorkspaceSearchItem[]> =
    searchAll && (hasSearchQuery || activeTagFilter)
      ? {
          board: (project?.cards || []).map((item) => {
            const imageId = cardMainImage(item, project?.runs || [], project?.assets || []);
            return {
              id: item.id,
              name: item.title,
              tags: item.tags,
              preview: {
                description: item.prompt,
                metadata: item.provider,
                imageUrl: imageId ? file(imageId) : undefined,
              },
            };
          }),
          templates: searchLibraries.templates.map((item) => ({
            id: item.id,
            name: item.builtin && item.id === 'basic' ? t('components.layouts.basic') : item.name,
            preview: {
              metadata: t('workspace.search.templateCardCount', {
                count: item.card_count,
                number: formatNumber(item.card_count),
              }),
            },
            loadPreview: async () => {
              const detail: {cards?: {title?: string; prompt?: string}[]} = await api(
                '/card-templates/' + encodeURIComponent(item.id),
              );
              const cards = Array.isArray(detail?.cards) ? detail.cards : [];
              const firstCard = cards[0];
              return {
                metadata: t('workspace.search.templateCardCount', {
                  count: cards.length,
                  number: formatNumber(cards.length),
                }),
                description: firstCard
                  ? [firstCard.title, firstCard.prompt].filter(Boolean).join(': ')
                  : t('workspace.search.emptyTemplate'),
              };
            },
          })),
          'saved-cards': searchLibraries.saved.map((item) => ({
            id: item.id,
            name: item.title,
            tags: item.tags,
            preview: {description: item.prompt, metadata: item.provider},
          })),
          gallery: (project?.assets || [])
            .filter((item) => ['output', 'finished', 'source'].includes(item.role))
            .map((item) => ({
              id: item.id,
              name: item.name,
              tagsKnown: (item.image_tag_ids || []).every((id) =>
                imageSearchTags.some((tag) => tag.id === id),
              ),
              tags: imageSearchTags
                .filter((tag) => item.image_tag_ids?.includes(tag.id))
                .map((tag) => tag.name),
              preview: {imageUrl: file(item.id), metadata: item.role},
            })),
          history: (project?.runs || []).map((item) => {
            const imageId = item.selected || item.outputs[0];
            return {
              id: item.id,
              name: item.title,
              preview: {
                description: item.message,
                metadata: statusLabel(item.status),
                imageUrl:
                  imageId && project?.assets.some((asset) => asset.id === imageId)
                    ? file(imageId)
                    : undefined,
              },
            };
          }),
        }
      : {board: [], templates: [], 'saved-cards': [], gallery: [], history: []};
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
              if (!instructionDraft.current && !instructionSave.current) goHome();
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
                  ...settings,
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
        <aside>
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
              await refresh(activeProject.current || undefined);
            }}
          />
          {project && (
            <>
              <div className="side-head refs-heading">
                {t('workspace.referenceImages')}{' '}
                <span>
                  {t('workspace.referenceLimit', {
                    count: project.assets.filter((a) =>
                      ['source', 'character', 'style'].includes(a.role),
                    ).length,
                    number: formatNumber(
                      project.assets.filter((a) =>
                        ['source', 'character', 'style'].includes(a.role),
                      ).length,
                    ),
                    limit: formatNumber(5),
                  })}
                </span>
              </div>
              {(['source', 'character', 'style'] as const).map((role) => {
                const images = project.assets.filter((a) => a.role === role);
                const title = t(referenceKeys[role].title);
                const help = t(referenceKeys[role].help);
                const action = t(referenceKeys[role].action);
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
                        {role === 'character'
                          ? t('workspace.upToReferences', {count: 3, number: formatNumber(3)})
                          : t('workspace.optional')}
                      </span>
                    </div>
                    <div className="reference-images">
                      {images.map((a) => (
                        <div className="ref-image" key={a.id}>
                          <img src={file(a.id)} alt={a.name} />
                          <button
                            aria-label={t('workspace.removeAsset', {name: a.name})}
                            onClick={() =>
                              void act(async () => {
                                await api('/assets/' + a.id + '/reference', 'DELETE');
                                await refresh();
                              })
                            }
                          >
                            <X size={13} />
                          </button>
                        </div>
                      ))}
                      {images.length < (role === 'character' ? 3 : 1) && (
                        <label className="upload" title={action}>
                          <Plus size={20} />
                          <input
                            aria-label={action}
                            type="file"
                            accept="image/*"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void act(() => upload(role, f));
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
                      instructionDraft.current = {id: project.id, value: e.target.value};
                      instructionRevision.current++;
                      setProject({...project, instructions: e.target.value});
                    }}
                    onBlur={() => saveInstructions(project)}
                    placeholder={t('workspace.appearancePlaceholder')}
                  />
                </label>
                <p>{t('workspace.sharedInstructionsHelp')}</p>
              </div>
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
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t('imageTags.open')}
              className="overlay"
              onKeyDown={(e) => {
                if (e.key === 'Escape') setModal(null);
              }}
            >
              <div className="modal wide">
                <button type="button" autoFocus onClick={() => setModal(null)}>
                  {t('imageTags.close')}
                </button>
                <Suspense fallback={null}>
                  <LazyImageTags request={api} onAssetsChanged={() => refresh()} />
                </Suspense>
              </div>
            </div>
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
            <Suspense fallback={null}>
              <LazyFolderBrowser
                scope="characters"
                items={projects}
                request={api}
                onContentsChanged={() => refresh()}
              >
                {(items, membership, view) => (
                  <CharacterLibrary
                    full
                    characters={items}
                    folderAction={membership}
                    folderFiltered={view !== 'all'}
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
              </LazyFolderBrowser>
            </Suspense>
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
                      navigation.current++;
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
                    title={t('workspace.generationCards')}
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
                    title={t('workspace.assetGallery')}
                    className={!searchAll && tab === 'gallery' ? 'active' : ''}
                    onClick={() => setTab('gallery')}
                  >
                    <ImageIcon size={17} aria-hidden="true" />
                    <span className="workspace-tab-label">{t('workspace.assetGallery')}</span>
                    <span className="workspace-tab-count">{formatNumber(outputs.length)}</span>
                  </button>
                  <button
                    aria-label={t('workspace.runHistoryCount', {
                      count: project.runs.length,
                      number: formatNumber(project.runs.length),
                    })}
                    title={t('workspace.runHistory')}
                    className={!searchAll && tab === 'history' ? 'active' : ''}
                    onClick={() => setTab('history')}
                  >
                    <History size={17} aria-hidden="true" />
                    <span className="workspace-tab-label">{t('workspace.runHistory')}</span>
                    <span className="workspace-tab-count">{formatNumber(project.runs.length)}</span>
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
                        onChange={setTagFilter}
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
                <>
                  <div className="board-toolbar-container">
                    <div className="toolbar board-toolbar">
                      <div>
                        <h2>{t('workspace.creativeToolkit')}</h2>
                        <p className="muted">{t('workspace.variationDirection')}</p>
                      </div>
                      <div className="actions board-toolbar-actions">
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
                          {t(
                            allCardsSelected
                              ? 'workspace.deselectAllCards'
                              : 'workspace.selectAllCards',
                          )}
                        </button>
                        <button
                          type="button"
                          className="secondary"
                          aria-label={t('manageTags.title')}
                          title={t('manageTags.title')}
                          onClick={() => setManageTags({projectId: project.id, tab: 'cards'})}
                        >
                          <Tag size={16} aria-hidden="true" />
                          {t('manageTags.short')}
                        </button>
                        <RunAllButton
                          key={project.id}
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
                            aria-describedby={
                              hiddenSelectedCount ? 'board-hidden-selection' : undefined
                            }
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
                            onTag={async (tag) => {
                              setBusy(true);
                              try {
                                await api('/projects/' + project.id + '/cards/batch-tags', 'POST', {
                                  card_ids: selected,
                                  tag,
                                });
                                await refresh(project.id);
                                setNotice(new InterfaceError('workspace.tagAdded'));
                              } finally {
                                setBusy(false);
                              }
                            }}
                            onDelete={async () => {
                              setBusy(true);
                              try {
                                await api(
                                  '/projects/' + project.id + '/cards/batch-delete',
                                  'POST',
                                  {
                                    card_ids: selected,
                                  },
                                );
                                if (activeProject.current === project.id) setSelected([]);
                                await refresh(project.id);
                                setNotice(new InterfaceError('workspace.selectedDeleted'));
                              } finally {
                                setBusy(false);
                              }
                            }}
                            onSaveCards={async (include_connection, decisions) => {
                              setBusy(true);
                              try {
                                let counts: {new: number; revision: number; skip: number};
                                try {
                                  counts = await api(
                                    '/projects/' + project.id + '/cards/batch-save-review',
                                    'POST',
                                    {decisions, include_connection},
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
                            onSaveTemplate={async (name, parent_policy) => {
                              setBusy(true);
                              try {
                                await api(
                                  '/projects/' + project.id + '/cards/batch-template',
                                  'POST',
                                  {card_ids: selected, name, parent_policy},
                                );
                                await refresh(project.id);
                                setNotice(new InterfaceError('workspace.templateSaved'));
                              } finally {
                                setBusy(false);
                              }
                            }}
                          />
                        </div>
                        {hiddenSelectedCount > 0 && (
                          <span
                            id="board-hidden-selection"
                            className="muted board-hidden-selection"
                          >
                            {t('workspace.hiddenSelected', {
                              count: hiddenSelectedCount,
                              number: formatNumber(hiddenSelectedCount),
                            })}
                          </span>
                        )}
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
                  </div>
                  {(searchQuery.trim() || activeTagFilter) &&
                    !visibleCards.length &&
                    !archivedCards.length && (
                      <p className="muted">{t('workspace.search.noResults')}</p>
                    )}
                  <div className="card-grid">
                    {visibleCards.map((c, i) => {
                      const runs = [...project.runs].reverse();
                      const r = runs.find((r) => r.card_id === c.id);
                      const img = cardMainImage(c, project.runs, project.assets);
                      const preview = r && cardShowsLivePreview(c, r) ? r : undefined;
                      const status = r ? statusLabel(r.status) : t('workspace.readyToCreate');
                      const statusOnlyMessage =
                        r &&
                        ((r.status === 'completed' && r.message === 'Complete') ||
                          (r.status === 'queued' && r.message === 'Queued' && r.percent == null) ||
                          (r.status === 'cancelled' && r.message === 'Cancelled'));
                      return (
                        <article className="generation-card" key={c.id}>
                          <div className={'card-art art-' + (i % 4)}>
                            {preview ? (
                              <img
                                src={
                                  '/api/runs/' +
                                  preview.id +
                                  '/preview?v=' +
                                  preview.preview_version
                                }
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
                                    '/cards/' + c.id + '/main-image',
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
                            <span className="provider-badge">
                              {t(
                                c.provider === 'openai'
                                  ? 'workspace.openaiImages'
                                  : 'workspace.comfyui',
                              )}
                            </span>
                          </div>
                          <div className="card-content">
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
                                  onDuplicate={
                                    presetCatalogReady ? () => duplicateCard(c) : undefined
                                  }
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
                                      await api('/cards/' + c.id, 'DELETE');
                                      await refresh(project.id);
                                      setNotice(new InterfaceError('workspace.cardDeleted'));
                                    } finally {
                                      setBusy(false);
                                    }
                                  }}
                                  onSave={async (include_connection, savedTitle) => {
                                    setBusy(true);
                                    try {
                                      await api('/saved-cards', 'POST', {
                                        card_id: c.id,
                                        include_connection,
                                        ...(savedTitle !== c.title ? {title: savedTitle} : {}),
                                      });
                                      await refresh(project.id);
                                      setNotice(new InterfaceError('workspace.cardSaved'));
                                    } finally {
                                      setBusy(false);
                                    }
                                  }}
                                />
                              </div>
                            </div>
                            <PresetUpdate
                              card={c}
                              kind="card"
                              targetId={c.id}
                              presets={customPresets}
                              api={api}
                              disabled={busy}
                              onApplied={() => refresh(project.id)}
                            />
                            <PromptPreview prompt={c.prompt} />

                            {(c.tags || []).length > 0 && (
                              <div className="card-tags">
                                {c.tags?.map((tag) => (
                                  <span className="card-tag" key={tag}>
                                    {tag}
                                    <button
                                      type="button"
                                      disabled={busy}
                                      aria-label={t('workspace.removeTag', {tag, title: c.title})}
                                      onClick={() =>
                                        void act(async () => {
                                          await api(
                                            '/projects/' + project.id + '/cards/batch-tags',
                                            'POST',
                                            {card_ids: [c.id], tag, action: 'remove'},
                                          );
                                          await refresh(project.id);
                                        })
                                      }
                                    >
                                      <X size={12} />
                                    </button>
                                  </span>
                                ))}
                              </div>
                            )}
                            {c.parent_id && (
                              <div className="dependency">
                                {t('workspace.usesParent', {
                                  title:
                                    project.cards.find((p) => p.id === c.parent_id)?.title || '',
                                })}
                              </div>
                            )}

                            <div className="card-footer">
                              <GenerationControls
                                title={c.title}
                                runs={project.runs}
                                imageId={img}
                                busy={busy}
                                availability={savedCardSettings}
                                onGenerate={() =>
                                  cardAction(
                                    '/cards/' + c.id + '/generate',
                                    undefined,
                                    'workspace.newSeriesQueued',
                                  )
                                }
                                onEdit={(runId, assetId, feedback) =>
                                  cardAction(
                                    '/runs/' + runId + '/revise',
                                    {asset_id: assetId, feedback, request_only: true},
                                    'workspace.imageEditQueued',
                                  )
                                }
                              />
                            </div>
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
                          </div>
                        </article>
                      );
                    })}
                    <button className="add-card" disabled={!presetCatalogReady} onClick={newCard}>
                      <span>
                        <Plus size={26} />
                      </span>
                      <h3>{t('workspace.addGenerationCard')}</h3>
                      <p>
                        <Trans
                          t={t}
                          i18nKey="workspace.addCardDescription"
                          components={{break: <br />}}
                        />
                      </p>
                    </button>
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
              )}
              {!searchAll && tab === 'board' && archivedCards.length > 0 && (
                <Suspense fallback={null}>
                  <LazyArchivedCards
                    cards={archivedCards}
                    busy={busy}
                    formatNumber={formatNumber}
                    onRestore={(c) =>
                      void act(async () => {
                        await api(
                          '/projects/' + project.id + '/archived-cards/' + c.id + '/restore',
                          'POST',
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
                        );
                        await refresh(project.id);
                        setNotice(new InterfaceError('workspace.cardSaved'));
                      })
                    }
                    onDeletePermanently={(c) => {
                      if (
                        window.confirm(t('workspace.permanentDeleteConfirmation', {title: c.title}))
                      )
                        void act(async () => {
                          await api(
                            '/projects/' + project.id + '/archived-cards/' + c.id,
                            'DELETE',
                          );
                          await refresh(project.id);
                          setNotice(new InterfaceError('workspace.cardPermanentlyDeleted'));
                        });
                    }}
                  />
                </Suspense>
              )}
              {!searchAll && tab === 'gallery' && (
                <Suspense fallback={null}>
                  <LazyImageTags
                    key={project.id}
                    request={api}
                    projectId={project.id}
                    searchQuery={searchQuery}
                    searchFields={searchFields}
                    workspaceFilter={filterTags}
                    projectAssets={[
                      ...outputs,
                      ...project.assets.filter((a) => a.role === 'source'),
                    ]}
                    onAssetsChanged={() => refresh(project.id)}
                    revision={
                      imageTagRevision +
                      ':' +
                      project.assets
                        .map((a) => a.id + ':' + (a.image_tag_ids || []).join(','))
                        .join('|')
                    }
                  >
                    {(
                      visibleIds,
                      selection,
                      clearSelection,
                      bulkActions,
                      tagAction,
                      toggleSelection,
                      selectionState,
                    ) => (
                      <LazyFolderBrowser
                        key={project.id}
                        scope={project.id}
                        items={[...outputs, ...project.assets.filter((a) => a.role === 'source')]}
                        request={api}
                        onContentsChanged={() => refresh(project.id)}
                        onViewChanged={clearSelection}
                        renderHeader={(reloadFolders, folderItems) => {
                          const selectableAssetIds = folderItems
                            .filter((asset) => visibleIds.has(asset.id))
                            .map((asset) => asset.id);
                          return (
                            <div className="toolbar gallery-toolbar">
                              <div>
                                <h2>{t('workspace.characterReimagined')}</h2>
                                <p className="muted">{t('workspace.galleryHelp')}</p>
                              </div>
                              <div className="gallery-toolbar-actions">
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
                                {bulkActions(async (ids) => {
                                  if (activeProject.current !== project.id) return;
                                  projectListRequest.current++;
                                  setProject((current) =>
                                    current?.id === project.id
                                      ? {
                                          ...current,
                                          assets: current.assets.map((asset) =>
                                            ids.includes(asset.id)
                                              ? {...asset, role: 'deleted'}
                                              : asset,
                                          ),
                                        }
                                      : current,
                                  );
                                  await reloadFolders();
                                })}
                                <button
                                  type="button"
                                  className="secondary"
                                  aria-label={t('manageTags.title')}
                                  title={t('manageTags.title')}
                                  onClick={() =>
                                    setManageTags({projectId: project.id, tab: 'images'})
                                  }
                                >
                                  <Tag size={16} aria-hidden="true" />
                                  {t('manageTags.short')}
                                </button>
                                <label className="button secondary">
                                  <Upload size={16} />
                                  {t('workspace.importArtwork')}
                                  <input
                                    aria-label={t('workspace.importArtwork')}
                                    type="file"
                                    accept="image/*"
                                    hidden
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      if (f)
                                        void act(async () => {
                                          await upload('source', f);
                                          setNotice(new InterfaceError('workspace.artworkAdded'));
                                        });
                                    }}
                                  />
                                </label>
                              </div>
                            </div>
                          );
                        }}
                      >
                        {(galleryItems, membership, _view, reloadFolders) => (
                          <>
                            {!outputs.length && !project.assets.some((a) => a.role === 'source') ? (
                              <div className="empty">
                                <ImageIcon size={38} />
                                <h3>{t('workspace.galleryWaiting')}</h3>
                                <p>{t('workspace.galleryEmptyHelp')}</p>
                              </div>
                            ) : null}
                            {!galleryItems.some((a) => visibleIds.has(a.id)) &&
                              galleryItems.length > 0 && (
                                <p className="muted">{t('imageTags.noResults')}</p>
                              )}
                            <div className="gallery project-gallery">
                              {galleryItems
                                .filter((a) => visibleIds.has(a.id))
                                .map((a) => {
                                  const r = project.runs.find((r) => r.outputs.includes(a.id));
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
                                            run={
                                              r ||
                                              assetGenerationRun(a, project.assets, project.runs)
                                            }
                                            onDelete={() => {
                                              if (
                                                window.confirm(
                                                  t('workspace.deleteGalleryImageConfirmation', {
                                                    name: a.name,
                                                  }),
                                                )
                                              )
                                                void act(async () => {
                                                  try {
                                                    await api(
                                                      '/assets/' + encodeURIComponent(a.id),
                                                      'DELETE',
                                                    );
                                                  } catch (error) {
                                                    if (activeProject.current === project.id)
                                                      await reloadFolders();
                                                    throw error;
                                                  }
                                                  if (activeProject.current === project.id) {
                                                    // Discard older refreshes and hide the deleted asset even
                                                    // if refreshing the project or folders fails.
                                                    projectListRequest.current++;
                                                    setProject((current) =>
                                                      current?.id === project.id
                                                        ? {
                                                            ...current,
                                                            assets: current.assets.map((asset) =>
                                                              asset.id === a.id
                                                                ? {...asset, role: 'deleted'}
                                                                : asset,
                                                            ),
                                                          }
                                                        : current,
                                                    );
                                                    await reloadFolders();
                                                  }
                                                });
                                            }}
                                          />
                                        </div>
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
                                                  await api(
                                                    '/runs/' + r.id + '/select/' + a.id,
                                                    'POST',
                                                  );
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
                                              r ||
                                              assetGenerationRun(a, project.assets, project.runs);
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
                                                  target
                                                    ? () => editCardExportOptions(target.id)
                                                    : undefined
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
                                              const feedback = new FormData(f).get(
                                                'feedback',
                                              ) as string;
                                              void act(async () => {
                                                await api('/runs/' + r.id + '/revise', 'POST', {
                                                  asset_id: a.id,
                                                  feedback,
                                                });
                                                f.reset();
                                                setNotice(
                                                  new InterfaceError('workspace.revisionQueued'),
                                                );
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
                                      </div>
                                    </article>
                                  );
                                })}
                            </div>
                          </>
                        )}
                      </LazyFolderBrowser>
                    )}
                  </LazyImageTags>
                </Suspense>
              )}
              {manageTags?.projectId === project.id && (
                <Suspense fallback={null}>
                  <LazyManageTagsDialog
                    request={api}
                    initialTab={manageTags.tab}
                    onClose={() => setManageTags(null)}
                    onImagesChanged={async () => {
                      setImageTagRevision((revision) => revision + 1);
                      await refresh(project.id);
                    }}
                    cardScope={{
                      id: project.id,
                      cards: project.cards,
                      onChanged: () => refresh(project.id),
                    }}
                  />
                </Suspense>
              )}
              {!searchAll && tab === 'history' && (
                <div className="history">
                  {!project.runs.length && (
                    <div className="empty">{t('workspace.noGenerations')}</div>
                  )}
                  {searchQuery.trim() &&
                    !project.runs.some((r) =>
                      matchesSearch(r.title, [], searchQuery, searchFields),
                    ) && <p className="muted">{t('workspace.search.noResults')}</p>}
                  {[...project.runs]
                    .reverse()
                    .filter((r) => matchesSearch(r.title, [], searchQuery, searchFields))
                    .map((r) => (
                      <article key={r.id}>
                        <div>
                          <h3>
                            {r.title}
                            <span className={'status ' + r.status}>{statusLabel(r.status)}</span>
                          </h3>
                          <p>{r.message}</p>
                          <details>
                            <summary>{t('workspace.savedSnapshot')}</summary>
                            <pre>{JSON.stringify(r.snapshot, null, 2)}</pre>
                          </details>
                        </div>
                        <div className="actions">
                          {['failed', 'cancelled', 'interrupted'].includes(r.status) && (
                            <button
                              onClick={() =>
                                void act(async () => {
                                  await api('/runs/' + r.id + '/retry', 'POST');
                                  await refresh();
                                })
                              }
                            >
                              {t('workspace.retry')}
                            </button>
                          )}
                          {['queued', 'running', 'waiting', 'blocked'].includes(r.status) && (
                            <button
                              onClick={() =>
                                void act(async () => {
                                  await api('/runs/' + r.id + '/cancel', 'POST');
                                  await refresh();
                                })
                              }
                            >
                              {t('workspace.cancel')}
                            </button>
                          )}
                        </div>
                      </article>
                    ))}
                </div>
              )}
            </>
          )}
          {project && !searchAll && tab === 'templates' && (
            <Suspense fallback={null}>
              <LazyLayoutTemplates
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
            </Suspense>
          )}
          {project && !searchAll && tab === 'saved-cards' && (
            <Suspense fallback={null}>
              <LazySavedCards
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
                  setSelected([]);
                  setTemplateSelection({templateId: '', revision: 1, ids: []});
                  setIncludeLibraryConnections(false);
                  setLibrarySelection(source);
                  setTabState(source === 'character' ? 'board' : 'templates');
                }}
              />
            </Suspense>
          )}
          {savedEditing && (
            <SavedCardEditor
              card={savedEditing}
              api={api}
              settingsContext={savedCardSettings}
              boardCardId={savedEditing.id}
              onClose={() => setSavedEditing(null)}
              onApply={async (draft: SavedCopy) => {
                await api('/cards/' + savedEditing.id, 'PUT', {
                  ...cardContent(draft),
                  base_version: savedEditing.edit_version,
                  ...(draft.saved_source ? {saved_revision: draft.saved_source.revision} : {}),
                });
                await refresh();
              }}
              onSaved={async () => {
                await refresh();
                setNotice(new InterfaceError('components.savedHistory.saved'));
              }}
            />
          )}
          {viewing && (
            <Suspense fallback={null}>
              <LazyImageViewer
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
                          '/cards/' + viewing.cardId + '/main-image',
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
                onClose={() => setViewing(null)}
                onClear={async () => {
                  await api('/cards/' + viewing.cardId + '/preview/clear', 'POST', {
                    output_ids: viewing.outputIds,
                  });
                  await refresh(viewing.projectId);
                }}
                onDelete={async () => {
                  await api('/assets/' + viewing.id, 'DELETE');
                  await refresh(viewing.projectId);
                }}
              />
            </Suspense>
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
              <Suspense fallback={null}>
                <LazyPrimitivePresets
                  api={api}
                  workflows={workflows}
                  developerMode={developerMode}
                  onDirtyChange={(dirty) => {
                    presetDirty.current = dirty;
                  }}
                  onChanged={refreshPrimitivePresets}
                  onBack={() => setModal('settings')}
                />
              </Suspense>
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
              <Suspense fallback={null}>
                <LazyModelManager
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
              </Suspense>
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
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!e.currentTarget.reportValidity()) return;
                  void act(async () => {
                    const {id, created, edit_version, ...data} = card;
                    try {
                      data.parameters = JSON.parse(params);
                    } catch {
                      throw new InterfaceError('errors.invalidParameters');
                    }
                    await api(
                      id ? '/cards/' + id : '/projects/' + project!.id + '/cards',
                      id ? 'PUT' : 'POST',
                      id ? {...data, ...(edit_version ? {base_version: edit_version} : {})} : data,
                    );
                    await refresh();
                    setModal(null);
                  });
                }}
              >
                <div className="two-col">
                  {!card.id && (
                    <label>
                      {t('workspace.startPreset')}
                      <select value={preset} onChange={(e) => changeStartingPreset(e.target.value)}>
                        {preset.startsWith('original:') && (
                          <option value={preset}>
                            {card.preset_source
                              ? t('workspace.originalPresetVersion', {
                                  number: formatNumber(card.preset_source.revision),
                                })
                              : t('workspace.originalNoPreset')}
                          </option>
                        )}
                        <optgroup label={t('workspace.builtinPresetGroup')}>
                          {Object.keys(presets).map((p) => {
                            const title =
                              customPresets.find(
                                (item) => item.builtin && item.id === 'builtin:' + p,
                              )?.preset.title || p;
                            return (
                              <option key={p} value={p}>
                                {title === p ? presetLabel(p) : title}
                              </option>
                            );
                          })}
                        </optgroup>
                        <optgroup label={t('workspace.customPresetGroup')}>
                          {customPresets
                            .filter((item) => !item.builtin && !item.archived)
                            .map((item) => (
                              <option key={item.id} value={'custom:' + item.id}>
                                {item.preset.title}
                              </option>
                            ))}
                        </optgroup>
                      </select>
                      {preset.startsWith('original:') &&
                        card.preset_source &&
                        customPresets.some(
                          (item) => item.id === card.preset_source?.preset_id && item.archived,
                        ) && <span className="muted">{t('workspace.originalPresetArchived')}</span>}
                    </label>
                  )}
                  <label>
                    {t('workspace.cardTitle')}
                    <input
                      required
                      value={card.title}
                      onChange={(e) => setCard({...card, title: e.target.value})}
                    />
                  </label>
                </div>
                <section
                  className="card-settings-group"
                  aria-labelledby="card-generation-settings-heading"
                >
                  <h3 id="card-generation-settings-heading">
                    {t('workspace.cardGenerationSettings')}
                  </h3>
                  {card.provider === 'openai' ? (
                    <CardModelInfo model={selectedModel} override={!!card.model_override?.trim()} />
                  ) : (
                    <div className="settings-info">
                      <strong>{selectedWorkflow?.label || t('workspace.comfyuiWorkflow')}</strong>
                      <p>
                        {t('workspace.referenceRoles', {
                          roles: Array.isArray(selectedWorkflow?.capabilities.reference_roles)
                            ? formatList(
                                selectedWorkflow.capabilities.reference_roles.map((role: string) =>
                                  workflowRoleLabel(role),
                                ),
                              ) || t('workspace.none')
                            : t('workspace.selectWorkflowMappings'),
                        })}
                      </p>
                      <p>
                        {t('workspace.mappedParameters', {
                          parameters: selectedWorkflow
                            ? formatList(Object.keys(selectedWorkflow.parameters)) ||
                              t('workspace.none')
                            : t('workspace.selectWorkflowMappings'),
                        })}
                      </p>
                    </div>
                  )}
                  <CardAvailabilityNotice
                    provider={card.provider}
                    modelOverride={card.model_override}
                    model={selectedModel}
                    modelsLoaded={!!openaiProvider}
                    openaiConfigured={openaiProvider?.configured}
                    missingWorkflow={
                      !!card.workflow_id &&
                      !workflows.some((workflow) => workflow.id === card.workflow_id)
                    }
                  />
                  <label>
                    {t('workspace.messagePrompt')}
                    <textarea
                      rows={5}
                      required
                      value={card.prompt}
                      onChange={(e) => setCard({...card, prompt: e.target.value})}
                    />
                  </label>
                  <label>
                    {t('workspace.baseThisOn')}
                    <select
                      value={card.parent_id || ''}
                      onChange={(e) => setCard({...card, parent_id: e.target.value || null})}
                    >
                      <option value="">{t('workspace.projectReferences')}</option>
                      {project?.cards
                        .filter((c) => c.id !== card.id)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.title}
                          </option>
                        ))}
                    </select>
                  </label>
                  {friendlySize && sizeDefinition && (
                    <>
                      <SizeControl
                        key={`${card.id}:${selectedModel?.id}`}
                        definition={sizeDefinition}
                        value={cardParameterValues.size}
                        onChange={(value) => updateCardParameter('size', value)}
                      />
                      <hr className="generation-settings-divider" />
                    </>
                  )}
                  {card.provider === 'openai' && (
                    <details
                      className="advanced-settings"
                      onInvalidCapture={(e) => {
                        e.currentTarget.open = true;
                      }}
                    >
                      <summary>
                        {t('workspace.otherParameters')} {overrideBadge(otherOverrides)}
                      </summary>
                      <div className="parameter-fields">
                        {selectedModel &&
                          Object.entries(selectedModel.parameters)
                            .filter(
                              ([parameter, definition]) =>
                                (parameter !== 'size' || !friendlySize) &&
                                (!definition.requires ||
                                  definition.requires.values.includes(
                                    cardParameterValues[definition.requires.parameter],
                                  )),
                            )
                            .map(([parameter, definition]) => {
                              const type = definition.type || 'string';
                              const label = t('workspace.parameterLabel', {
                                parameter,
                                type: parameterTypeKeys[type] ? t(parameterTypeKeys[type]) : type,
                              });
                              const value =
                                cardParameterValues[parameter] ?? definition.default ?? '';
                              const change = (next: unknown) =>
                                updateCardParameter(parameter, next);
                              return (
                                <div className="parameter-field" key={parameter}>
                                  <span className="parameter-label">
                                    {label}
                                    {definition.description && (
                                      <button
                                        type="button"
                                        className="parameter-info"
                                        aria-label={t('workspace.parameterInformation', {
                                          parameter,
                                        })}
                                        title={parameterDescription(definition.description)}
                                      >
                                        <Info size={14} />
                                      </button>
                                    )}
                                  </span>
                                  {definition.type === 'enum' &&
                                  Array.isArray(definition.values) ? (
                                    <select
                                      aria-label={label}
                                      value={String(value)}
                                      onChange={(e) => change(e.target.value)}
                                    >
                                      {!definition.values.some(
                                        (option) => String(option) === String(value),
                                      ) &&
                                        value !== '' && (
                                          <option value={String(value)}>
                                            {t('workspace.customValue', {value: String(value)})}
                                          </option>
                                        )}
                                      {definition.values.map((option) => (
                                        <option key={String(option)} value={String(option)}>
                                          {parameterEnumLabel(parameter, option)}
                                        </option>
                                      ))}
                                    </select>
                                  ) : definition.type === 'boolean' ? (
                                    <input
                                      aria-label={label}
                                      type="checkbox"
                                      checked={value === true}
                                      onChange={(e) => change(e.target.checked)}
                                    />
                                  ) : (
                                    <input
                                      aria-label={label}
                                      type={
                                        definition.type === 'integer' ||
                                        definition.type === 'number'
                                          ? 'number'
                                          : 'text'
                                      }
                                      step={
                                        definition.type === 'integer'
                                          ? 1
                                          : definition.type === 'number'
                                            ? 'any'
                                            : undefined
                                      }
                                      min={definition.minimum}
                                      max={definition.maximum}
                                      value={String(value)}
                                      onChange={(e) => {
                                        if (e.target.value === '') change(undefined);
                                        else if (definition.type === 'integer')
                                          change(Number.parseInt(e.target.value, 10));
                                        else if (definition.type === 'number')
                                          change(Number(e.target.value));
                                        else change(e.target.value);
                                      }}
                                    />
                                  )}
                                </div>
                              );
                            })}
                        {(!selectedModel || !Object.keys(selectedModel.parameters).length) && (
                          <p className="muted">
                            {t(
                              selectedModel
                                ? 'workspace.noParameterMetadata'
                                : 'workspace.noModelParameterMetadata',
                            )}
                          </p>
                        )}
                      </div>
                    </details>
                  )}
                  {card.provider === 'comfyui' && (
                    <label>
                      {t('workspace.workflow')}
                      <select
                        required
                        value={card.workflow_id || ''}
                        onChange={(e) => setCard({...card, workflow_id: e.target.value})}
                      >
                        <option value="">{t('workspace.chooseImportedWorkflow')}</option>
                        {card.workflow_id && !workflows.some((w) => w.id === card.workflow_id) && (
                          <option value={card.workflow_id}>{card.workflow_id}</option>
                        )}
                        {workflows.map((w) => (
                          <option value={w.id} key={w.id}>
                            {w.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <details
                    className="advanced-settings"
                    onInvalidCapture={(e) => {
                      e.currentTarget.open = true;
                    }}
                  >
                    <summary>
                      {t('workspace.advanced')} {overrideBadge(advancedOverrides)}
                    </summary>
                    <label>
                      {t('workspace.backendOverride')}
                      <select
                        aria-label={t('workspace.backendOverride')}
                        value={card.provider === modelDefaultBackend ? '' : card.provider}
                        onChange={(e) => setCardProvider(e.target.value || modelDefaultBackend)}
                      >
                        <option value="">
                          {t('workspace.useModelDefault', {backend: modelDefaultBackendName})}
                        </option>
                        {modelDefaultBackend !== 'openai' && (
                          <option value="openai">
                            {t('workspace.openaiBackendOverride', {
                              credential: openaiProvider?.configured
                                ? ''
                                : t('workspace.keyNeeded'),
                            })}
                          </option>
                        )}
                        {modelDefaultBackend !== 'comfyui' && (
                          <option value="comfyui">{t('workspace.comfyuiBackendOverride')}</option>
                        )}
                      </select>
                    </label>
                    {card.provider === 'openai' && (
                      <label>
                        {t('workspace.openaiModelOverride')}
                        <select
                          aria-label={t('workspace.openaiModelOverride')}
                          value={card.model_override || ''}
                          onChange={(e) => {
                            const model_override = e.target.value || null;
                            const modelId = model_override || settings.openai_model || defaultModel;
                            const parameters = openaiParameterDefaults(modelId);
                            setCard({...card, model_override, parameters});
                            setParams(JSON.stringify(parameters, null, 2));
                          }}
                        >
                          <option value="">
                            {t('workspace.useStudioDefault', {
                              model:
                                models.find((model) => model.id === settings.openai_model)?.alias ||
                                models.find((model) => model.id === settings.openai_model)?.label ||
                                settings.openai_model ||
                                defaultModel,
                            })}
                          </option>
                          {models
                            .filter(
                              (model) =>
                                model.active !== false ||
                                model.id === card.model_override ||
                                model.id === settings.openai_model ||
                                model.id === defaultModel,
                            )
                            .map((model) => (
                              <option key={model.id} value={model.id}>
                                {model.alias || model.label}
                              </option>
                            ))}
                        </select>
                      </label>
                    )}
                    <label>
                      {t('workspace.additionalParameters')}
                      <textarea
                        aria-label={t('workspace.additionalParameters')}
                        className="code"
                        rows={4}
                        value={params}
                        onChange={(e) => setParams(e.target.value)}
                      />
                    </label>
                    {card.provider === 'comfyui' && (
                      <p className="muted">{t('workspace.parameterMappingsHelp')}</p>
                    )}
                  </details>
                </section>
                <section
                  className="card-settings-group"
                  aria-labelledby="card-other-settings-heading"
                >
                  <h3 id="card-other-settings-heading">{t('workspace.cardOtherSettings')}</h3>
                  <section
                    className="card-export-options-entry"
                    aria-labelledby="card-export-options-heading"
                  >
                    <div className="card-export-options-content">
                      <h3 id="card-export-options-heading">{t('workspace.cardExportOptions')}</h3>
                      <p className="card-export-options-help">
                        {t('workspace.cardExportSettingsHelp')}
                      </p>
                      <p className="card-export-options-summary">
                        {t('workspace.cardExportOptionsSummary', {
                          format: t(
                            cardExportOptions.format === 'original'
                              ? 'workspace.cardExportOriginalFormat'
                              : `imageExport.${cardExportOptions.format}`,
                          ),
                          dimensions: cardExportDimensions,
                        })}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => openCardExportOptions(card)}
                    >
                      {t('workspace.editExportOptions')}
                    </button>
                  </section>
                </section>
                <div className="form-actions">
                  {card.id && (
                    <button
                      type="button"
                      className="danger"
                      onClick={() =>
                        void act(async () => {
                          await api('/cards/' + card.id, 'DELETE');
                          await refresh();
                          setModal(null);
                        })
                      }
                    >
                      <Trash2 size={16} />
                      {t('workspace.delete')}
                    </button>
                  )}
                  <button type="button" disabled={busy} onClick={() => setModal(null)}>
                    {t('common.cancel')}
                  </button>
                  <button className="primary" disabled={busy}>
                    {t('workspace.saveCard')}
                  </button>
                </div>
              </form>
            )}
            {modal === 'settings' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(async () => {
                    const saved: StudioSettings = await api('/settings', 'PUT', settingsDraft);
                    setSettings(saved);
                    setModal(null);
                    setNotice(new InterfaceError('workspace.studioSettingsSaved'));
                  });
                }}
              >
                <div className="studio-settings-grid">
                  <div className="studio-settings-column">
                    <Suspense fallback={null}>
                      <LazyLanguageSettings onError={setError} />
                      <LazyThemeSettings />
                    </Suspense>
                    <section className="settings-info">
                      <label>
                        {t('workspace.onStartup')}
                        <select
                          value={startupPage(settingsDraft)}
                          onChange={(e) => {
                            const value = e.target.value;
                            if (
                              value === 'home' ||
                              value === 'last_opened' ||
                              value === 'last_edited'
                            )
                              setSettingsDraft({
                                ...settingsDraft,
                                startup_page: value,
                                open_character_on_startup: value !== 'home',
                              });
                          }}
                        >
                          <option value="last_opened">{t('workspace.lastOpened')}</option>
                          <option value="last_edited">{t('workspace.lastEdited')}</option>
                          <option value="home">{t('workspace.homePage')}</option>
                        </select>
                      </label>
                      <label>
                        {t('workspace.defaultExportFormat')}
                        <select
                          value={settingsDraft.default_export_format || 'original'}
                          onChange={(e) =>
                            setSettingsDraft({
                              ...settingsDraft,
                              default_export_format: e.target.value as ImageExportOptions['format'],
                            })
                          }
                        >
                          <option value="original">{t('workspace.originalExportFormat')}</option>
                          <option value="png">{t('imageExport.png')}</option>
                          <option value="jpeg">{t('imageExport.jpeg')}</option>
                          <option value="webp">{t('imageExport.webp')}</option>
                        </select>
                      </label>
                      <label>
                        {t('workspace.templateCountPlacement')}
                        <select
                          value={settingsDraft.template_count_placement || 'right'}
                          onChange={(e) =>
                            setSettingsDraft({
                              ...settingsDraft,
                              template_count_placement: e.target.value as 'right' | 'below',
                            })
                          }
                        >
                          <option value="right">{t('workspace.templateCountRight')}</option>
                          <option value="below">{t('workspace.templateCountBelow')}</option>
                        </select>
                      </label>
                      <label>
                        {t('workspace.applicationInstructions')}
                        <textarea
                          rows={5}
                          value={settingsDraft.instructions}
                          onChange={(e) =>
                            setSettingsDraft({...settingsDraft, instructions: e.target.value})
                          }
                        />
                      </label>
                    </section>
                  </div>
                  <div className="studio-settings-column">
                    <section className="settings-info">
                      <strong>{t('workspace.openaiImages')}</strong>
                      <label>
                        {t('workspace.defaultOpenaiModel')}
                        <select
                          required
                          value={settingsDraft.openai_model || defaultModel}
                          onChange={(e) =>
                            setSettingsDraft({...settingsDraft, openai_model: e.target.value})
                          }
                        >
                          {catalogModels
                            .filter((model) => model.active !== false)
                            .map((model) => (
                              <option key={model.id} value={model.id}>
                                {model.alias || model.label}
                              </option>
                            ))}
                        </select>
                      </label>
                      <p>{t('workspace.defaultModelHelp')}</p>
                      <p>
                        {t(
                          providers.find((p) => p.id === 'openai')?.configured
                            ? 'workspace.apiKeyConfigured'
                            : 'workspace.credentialsDeferred',
                        )}
                      </p>
                      <p>{t('workspace.apiKeysHelp')}</p>
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy}
                        onClick={() => setModal('models')}
                      >
                        {t('workspace.manageModels')}
                      </button>
                    </section>
                    <section className="settings-info">
                      <h3>{t('components.primitivePresets.heading')}</h3>
                      <p>{t('components.primitivePresets.explanation')}</p>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => setModal('presets')}
                      >
                        {t('components.primitivePresets.heading')}
                      </button>
                    </section>
                    <section className="settings-info">
                      <h3>{t('workspace.comfyuiWorkflows')}</h3>
                      <label>
                        {t('workspace.comfyuiServerUrl')}
                        <input
                          value={settingsDraft.comfyui_url}
                          onChange={(e) =>
                            setSettingsDraft({...settingsDraft, comfyui_url: e.target.value})
                          }
                        />
                      </label>
                      {workflows.map((w) => (
                        <div className="workflow-row" key={w.id}>
                          <span>{w.name}</span>
                          <button
                            type="button"
                            onClick={() =>
                              void act(async () => {
                                const r = await api('/workflows/' + w.id + '/validate', 'POST');
                                setNotice(
                                  r.issues.length
                                    ? r.issues
                                    : new InterfaceError('workspace.workflowAvailable'),
                                );
                                setModal(null);
                              })
                            }
                          >
                            {t('workspace.validateConnection')}
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => setModal('workflow')}
                      >
                        <Plus size={16} />
                        {t('workspace.importMapWorkflow')}
                      </button>
                    </section>
                  </div>
                </div>
                <div className="studio-settings-actions">
                  <button className="primary" disabled={busy}>
                    {t('workspace.saveSettings')}
                  </button>
                </div>
              </form>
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
        <Suspense fallback={null}>
          <LazyDeveloperToolsDialog
            pending={developerToolsPending}
            onClose={() => setDeveloperToolsOpen(false)}
          >
            <Suspense fallback={null}>
              <LazyDeveloperSamples
                api={api}
                onPendingChange={setDeveloperToolsPending}
                onBeforeRemove={async (ids) => {
                  if (activeProject.current && ids.includes(activeProject.current)) {
                    if (!leaveLayout()) return false;
                    await saveBeforeNavigation();
                  }
                  return true;
                }}
                onChanged={async (removedIds) => {
                  characterRevision.current++;
                  for (const id of removedIds) delete openedTimestamps.current[id];
                  if (activeProject.current && removedIds.includes(activeProject.current))
                    goHome(true);
                  await refresh(activeProject.current || undefined);
                }}
              />
            </Suspense>
          </LazyDeveloperToolsDialog>
        </Suspense>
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
            );
            setSelectedExportEditor(null);
          }}
          onClose={() => setSelectedExportEditor(null)}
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
function WorkflowEditor({onSave, busy}: {onSave: (b: unknown) => void; busy: boolean}) {
  const {t} = useTranslation();
  const [graph, setGraph] = useState<Workflow['graph']>({}),
    [name, setName] = useState(''),
    [mappings, setMappings] = useState<Record<string, string>>({}),
    [outputs, setOutputs] = useState<string[]>([]),
    [error, setError] = useState<unknown>(''),
    [param, setParam] = useState('');
  const targets = Object.entries(graph).flatMap(([id, n]) =>
    Object.keys(n.inputs || {}).map((field) => ({
      value: JSON.stringify([id, field]),
      label: `${id} · ${n.class_type} · ${field}`,
    })),
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        let parsedMappings: Workflow['mappings'];
        try {
          parsedMappings = Object.fromEntries(
            Object.entries(mappings)
              .filter(([, v]) => v)
              .map(([k, v]) => [k, JSON.parse(v)]),
          );
        } catch {
          setError(new InterfaceError('errors.invalidWorkflow'));
          return;
        }
        onSave({name, graph, mappings: parsedMappings, outputs});
      }}
    >
      <p className="muted">{t('workspace.workflowEditor.intro')}</p>
      <label>
        {t('workspace.workflowEditor.name')}
        <input value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      <label className="upload">
        <Upload size={16} />
        {t('workspace.workflowEditor.chooseJson')}
        <input
          aria-label={t('workspace.workflowEditor.chooseJson')}
          type="file"
          accept=".json"
          required
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
              const g = JSON.parse(await file.text());
              if (
                !g ||
                typeof g !== 'object' ||
                Array.isArray(g) ||
                !Object.values(g).every(
                  (n: any) =>
                    n &&
                    typeof n === 'object' &&
                    n.class_type &&
                    n.inputs &&
                    typeof n.inputs === 'object' &&
                    !Array.isArray(n.inputs),
                )
              )
                throw new InterfaceError('workspace.workflowEditor.apiFormatRequired');
              setGraph(g);
              setError('');
            } catch (error) {
              setError(
                error instanceof InterfaceError
                  ? error
                  : new InterfaceError('errors.invalidWorkflow'),
              );
            }
          }}
        />
      </label>
      {!!error && <p role="alert">{interfaceError(error, 'errors.invalidWorkflow')}</p>}
      {[
        'prompt',
        'source',
        'character1',
        'character2',
        'character3',
        'style',
        ...Object.keys(mappings).filter((k) => k.startsWith('param:')),
      ].map((role) => {
        const key = catalogKey(workflowRoleKeys, role);
        return (
          <label key={role}>
            {key ? t(key) : t('workspace.workflowEditor.parameterMapping', {name: role.slice(6)})}
            <select
              required={role === 'prompt'}
              value={mappings[role] || ''}
              onChange={(e) => setMappings({...mappings, [role]: e.target.value})}
            >
              <option value="">{t('workspace.workflowEditor.notMapped')}</option>
              {targets.map((target) => (
                <option key={target.value} value={target.value}>
                  {target.label}
                </option>
              ))}
            </select>
          </label>
        );
      })}
      <div className="actions">
        <input
          aria-label={t('workspace.workflowEditor.newParameter')}
          placeholder={t('workspace.workflowEditor.parameterPlaceholder')}
          value={param}
          onChange={(e) => setParam(e.target.value)}
        />
        <button
          type="button"
          disabled={!param}
          onClick={() => {
            setMappings({...mappings, ['param:' + param]: ''});
            setParam('');
          }}
        >
          {t('workspace.workflowEditor.addParameter')}
        </button>
      </div>
      <label>{t('workspace.workflowEditor.imageOutputNodes')}</label>
      <div className="output-nodes">
        {Object.entries(graph).map(([id, n]) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={outputs.includes(id)}
              onChange={(e) =>
                setOutputs(e.target.checked ? [...outputs, id] : outputs.filter((x) => x !== id))
              }
            />
            {id} · {n.class_type}
          </label>
        ))}
      </div>
      <button className="primary" disabled={busy || !outputs.length || !Object.keys(graph).length}>
        {t('workspace.workflowEditor.saveWorkflow')}
      </button>
    </form>
  );
}
function TokenEditor({
  asset,
  frames,
  close,
  save,
  uploadFrame,
}: {
  asset: Asset;
  frames: Asset[];
  close: () => void;
  save: (b: unknown) => void;
  uploadFrame: (f: File) => void;
}) {
  const {t} = useTranslation();
  const [zoom, setZoom] = useState(1),
    [x, setX] = useState(0.5),
    [y, setY] = useState(0.5),
    [circular, setCircular] = useState(true),
    [color, setColor] = useState('#d1a755'),
    [width, setWidth] = useState(12),
    [size, setSize] = useState(512),
    [format, setFormat] = useState('png'),
    [frame, setFrame] = useState('');
  const canvas = React.useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    const image = new window.Image();
    image.onload = () => {
      if (!live) return;
      const ctx = canvas.current!.getContext('2d')!;
      ctx.clearRect(0, 0, 512, 512);
      ctx.save();
      if (circular) {
        ctx.beginPath();
        ctx.arc(256, 256, 256, 0, Math.PI * 2);
        ctx.clip();
      }
      const side = Math.min(image.width, image.height) / zoom;
      ctx.drawImage(
        image,
        (image.width - side) * x,
        (image.height - side) * y,
        side,
        side,
        0,
        0,
        512,
        512,
      );
      ctx.restore();
      if (width) {
        ctx.strokeStyle = color;
        ctx.lineWidth = (width * 512) / size;
        const w = ctx.lineWidth;
        if (circular) {
          ctx.beginPath();
          ctx.arc(256, 256, 256 - w, 0, Math.PI * 2);
          ctx.stroke();
        } else ctx.strokeRect(w / 2, w / 2, 512 - w, 512 - w);
      }
      if (frame) {
        const f = new window.Image();
        f.onload = () => {
          if (live) ctx.drawImage(f, 0, 0, 512, 512);
        };
        f.src = file(frame);
      }
    };
    image.src = file(asset.id);
    return () => {
      live = false;
    };
  }, [asset.id, zoom, x, y, circular, color, width, size, frame]);
  return (
    <div className="overlay">
      <section
        className="modal wide"
        role="dialog"
        aria-modal="true"
        aria-label={t('workspace.tokenTools')}
      >
        <div className="modal-heading">
          <h2>{t('workspace.token.heading')}</h2>
          <button className="icon" aria-label={t('workspace.token.close')} onClick={close}>
            <X />
          </button>
        </div>
        <div className="token-layout">
          <canvas
            className="token-preview"
            aria-label={t('workspace.token.preview', {name: asset.name})}
            width={512}
            height={512}
            ref={canvas}
          />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save({
                zoom,
                x,
                y,
                circular,
                frame_color: color,
                frame_width: width,
                size,
                format,
                frame_id: frame || null,
              });
            }}
          >
            {(
              [
                ['workspace.token.zoom', zoom, 1, 5, setZoom],
                ['workspace.token.horizontalPosition', x, 0, 1, setX],
                ['workspace.token.verticalPosition', y, 0, 1, setY],
              ] as const
            ).map(([label, value, min, max, set]) => (
              <label key={label}>
                {t(label)}
                <input
                  type="range"
                  min={min}
                  max={max}
                  step="0.01"
                  value={value}
                  onChange={(e) => set(Number(e.target.value))}
                />
              </label>
            ))}
            <label className="inline">
              <input
                type="checkbox"
                checked={circular}
                onChange={(e) => setCircular(e.target.checked)}
              />
              {t('workspace.token.circularMask')}
            </label>
            <div className="two-col">
              <label>
                {t('workspace.token.frameColor')}
                <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
              </label>
              <label>
                {t('workspace.token.frameWidth')}
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={width}
                  onChange={(e) => setWidth(Number(e.target.value))}
                />
              </label>
            </div>
            <label>
              {t('workspace.token.customFrame')}
              <select value={frame} onChange={(e) => setFrame(e.target.value)}>
                <option value="">{t('workspace.token.none')}</option>
                {frames.map((f) => (
                  <option value={f.id} key={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="upload">
              <Upload size={15} />
              {t('workspace.token.uploadFrame')}
              <input
                aria-label={t('workspace.token.uploadFrame')}
                type="file"
                accept="image/png,image/webp"
                onChange={(e) => {
                  if (e.target.files?.[0]) uploadFrame(e.target.files[0]);
                }}
              />
            </label>
            <div className="two-col">
              <label>
                {t('workspace.token.size')}
                <select value={size} onChange={(e) => setSize(Number(e.target.value))}>
                  {[256, 512, 1024, 2048].map((s) => (
                    <option key={s} value={s}>
                      {formatNumber(s, {useGrouping: false})}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('workspace.token.format')}
                <select value={format} onChange={(e) => setFormat(e.target.value)}>
                  <option value="png">{t('workspace.parameterEnums.tokenPng')}</option>
                  <option value="webp">{t('workspace.parameterEnums.tokenWebp')}</option>
                </select>
              </label>
            </div>
            <p className="muted">{t('workspace.token.transparencyHelp')}</p>
            <button className="primary">{t('workspace.token.save')}</button>
          </form>
        </div>
      </section>
    </div>
  );
}
function StartupError({error}: {error: unknown}) {
  const {t} = useTranslation();
  return (
    <div role="alert">
      {t('workspace.startupError', {
        message: t('languageSettings.configFailed'),
        detail: interfaceError(error, 'languageSettings.invalidConfig'),
      })}
    </div>
  );
}
const root = document.getElementById('root');
if (root) {
  const reactRoot = createRoot(root);
  void (async () => {
    try {
      const config: unknown = await api('/frontend-config');
      if (!config || typeof config !== 'object' || !('frontend_language' in config))
        throw new InterfaceError('languageSettings.invalidConfig');
      const developerMode = configuredDeveloperMode(config);
      await applyFrontendDefault(config.frontend_language);
      reactRoot.render(<App developerMode={developerMode} />);
    } catch (error) {
      console.error(
        diagnosticsI18n.t('configFailed'),
        error instanceof InterfaceError ? {key: error.key, values: error.values} : error,
      );
      reactRoot.render(<StartupError error={error} />);
    }
  })();
}
