import {useRef, type Dispatch, type SetStateAction} from 'react';
import {api} from '../../shared/api';
import {startupPage} from '../../workspace/workspaceStartup';
import type {
  Project,
  ProjectField,
  ProjectSummary,
  ProviderInfo,
  StudioSettings,
  Workflow,
} from '../../workspace/workspaceTypes';

type Setter<T> = Dispatch<SetStateAction<T>>;
type Options = {
  project: Project | null;
  setProject: Setter<Project | null>;
  setProjects: Setter<ProjectSummary[]>;
  setPresets: Setter<Record<string, string>>;
  setWorkflows: Setter<Workflow[]>;
  setSettings: Setter<StudioSettings>;
  setProviders: Setter<ProviderInfo[]>;
  setLibraryStatus: Setter<'loading' | 'ready' | 'error'>;
  setLibraryError: Setter<unknown>;
  setError: Setter<unknown>;
  setNotice: Setter<unknown>;
  setShowCharacterLibrary: Setter<boolean>;
  setViewing: (value: null) => void;
  setSelected: Setter<string[]>;
  setSearchQuery: Setter<string>;
  setSearchAll: Setter<boolean>;
  setTabState: Setter<string>;
  leaveLayout: () => boolean;
  act: (fn: () => Promise<unknown>) => Promise<void>;
};

const lastCharacterKey = 'character-forge:last-character';

export function useProjectLifecycle({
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
}: Options) {
  const navigation = useRef(0),
    activeProject = useRef<string | null>(null),
    projectListRequest = useRef(0),
    projectListInvalidation = useRef(0),
    libraryInitRequest = useRef(0),
    openedTimestamps = useRef<Record<string, string>>({}),
    drafts = useRef(new Map<ProjectField, {id: string; value: string}>()),
    instructionRevision = useRef(0),
    instructionSave = useRef<Promise<void> | null>(null),
    linkedVersions = useRef<Record<string, string>>({}),
    characterRevision = useRef(0);
  function clearRemembered(id: string) {
    if (window.localStorage.getItem(lastCharacterKey) === id)
      window.localStorage.removeItem(lastCharacterKey);
  }
  function goHome(confirmed = false) {
    if (!confirmed && !leaveLayout()) return;
    setShowCharacterLibrary(false);
    navigation.current++;
    activeProject.current = null;
    drafts.current.clear();
    instructionRevision.current++;
    setProject(null);
    setViewing(null);
    setSelected([]);
    setSearchQuery('');
    setSearchAll(false);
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
        if (
          updated.linked_version &&
          !instructionSave.current &&
          revision === instructionRevision.current
        )
          linkedVersions.current[id] = updated.linked_version;
        if (version === navigation.current && activeProject.current === id)
          setProject((current) => {
            const fields = {...updated};
            if (current?.id === id && revision !== instructionRevision.current) {
              fields.instructions = current.instructions;
              fields.description = current.description;
              fields.personality = current.personality;
              fields.linked_fields = current.linked_fields;
              fields.linked_version = current.linked_version;
            }
            for (const [field, draft] of drafts.current)
              if (draft.id === id) fields[field] = draft.value;
            return {
              ...fields,
              linked_version:
                instructionSave.current && current?.id === id
                  ? current.linked_version
                  : fields.linked_version,
              ...(characterVersion !== characterRevision.current && current?.id === id
                ? {name: current.name, display_name: current.display_name}
                : {}),
            };
          });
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
  const latestRefresh = useRef<Promise<void> | null>(null);
  async function refresh(id = activeProject.current ?? undefined): Promise<void> {
    const version = navigation.current;
    const invalidation = projectListInvalidation.current;
    const run = async () => {
      while (
        version === navigation.current &&
        invalidation === projectListInvalidation.current &&
        (activeProject.current ?? undefined) === id
      ) {
        if ((await refreshOnce(id)) || invalidation !== projectListInvalidation.current) return;
        const newer = latestRefresh.current;
        if (newer && newer !== pending) {
          await newer;
          return;
        }
      }
    };
    const pending = run();
    latestRefresh.current = pending;
    try {
      await pending;
    } finally {
      if (latestRefresh.current === pending) latestRefresh.current = null;
    }
  }
  async function openProject(id: string, confirmed = false) {
    if (!confirmed && !leaveLayout()) return;
    setShowCharacterLibrary(false);
    const version = ++navigation.current;
    activeProject.current = id;
    drafts.current.clear();
    instructionRevision.current++;
    setViewing(null);
    setSelected([]);
    setTabState('board');
    setSearchQuery('');
    setSearchAll(false);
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
  function saveInstructions(current: Project, field: ProjectField) {
    const draft = drafts.current.get(field);
    if (!draft || draft.id !== current.id) return;
    const value = draft.value,
      previous = instructionSave.current;
    const save = (async () => {
      if (previous) await previous.catch(() => {});
      if (current.variant?.mode === 'linked') {
        try {
          const result: {version: string; provenance: {owner: string; mode: string}} = await api(
            '/projects/' + current.id + '/linked-fields/' + field,
            'POST',
            {
              expected_version: linkedVersions.current[current.id] || current.linked_version,
              action: 'override',
              value,
            },
          );
          linkedVersions.current[current.id] = result.version;
          setProject((existing) =>
            existing?.id === current.id
              ? {
                  ...existing,
                  linked_version: result.version,
                  linked_fields: {...existing.linked_fields, [field]: result.provenance},
                }
              : existing,
          );
        } catch (error) {
          try {
            const updated: Project = await api('/projects/' + current.id);
            if (updated.linked_version) linkedVersions.current[current.id] = updated.linked_version;
          } catch {
            // Keep the draft and the original save error if the refresh also fails.
          }
          throw error;
        }
      } else {
        await api('/projects/' + current.id + '/instructions', 'PATCH', {[field]: value});
      }
      if (drafts.current.get(field) === draft) drafts.current.delete(field);
      instructionRevision.current++;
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
  async function saveBeforeNavigation(): Promise<string | undefined> {
    while (instructionSave.current || drafts.current.size) {
      if (instructionSave.current) await instructionSave.current;
      else {
        const field = drafts.current.keys().next().value;
        if (!project || !field || drafts.current.get(field)?.id !== project.id) break;
        await saveInstructions(project, field);
      }
    }
    return project ? linkedVersions.current[project.id] || project.linked_version : undefined;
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
  const getActiveProject = () => activeProject.current;
  const invalidateNavigation = () => {
    navigation.current++;
  };
  const invalidateProjectList = () => {
    projectListInvalidation.current++;
    projectListRequest.current++;
  };
  const markCharactersChanged = () => {
    characterRevision.current++;
  };
  const forgetOpened = (ids: string[]) => {
    for (const id of ids) delete openedTimestamps.current[id];
  };
  const hasPendingInstructions = () => !!drafts.current.size || !!instructionSave.current;
  const updateInstructionDraft = (id: string, field: ProjectField, value: string) => {
    drafts.current.set(field, {id, value});
    setProject((current) => (current?.id === id ? {...current, [field]: value} : current));
  };
  return {
    clearRemembered,
    goHome,
    refresh,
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
  };
}
