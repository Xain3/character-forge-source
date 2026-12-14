import {useEffect, useRef, type Dispatch, type SetStateAction} from 'react';
import diagnosticsI18n from '../../i18n/diagnosticsI18n';
import type {Project, Run} from '../../workspace/workspaceTypes';

type Progress = Pick<Run, 'id' | 'message' | 'preview_version'> & {
  preview?: string | null;
  percent?: number | null;
};

function isProgress(value: unknown): value is Progress {
  if (!value || typeof value !== 'object') return false;
  return (
    'id' in value &&
    typeof value.id === 'string' &&
    'message' in value &&
    typeof value.message === 'string' &&
    (!('percent' in value) || value.percent === null || typeof value.percent === 'number') &&
    (!('preview' in value) || value.preview === null || typeof value.preview === 'string') &&
    (!('preview_version' in value) || typeof value.preview_version === 'number')
  );
}

export function useGenerationSync(
  projectId: string | undefined,
  actions: {
    getActiveProject: () => string | null;
    refresh: (id: string) => Promise<void>;
    refreshDeveloperMode: () => Promise<void>;
    setProject: Dispatch<SetStateAction<Project | null>>;
  },
) {
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => {
    if (!projectId) return;
    const stream = new EventSource('/api/events/' + projectId + '?compact=true');
    let closed = false;
    const active = () => !closed && latest.current.getActiveProject() === projectId;
    let revision = 0;
    let refresh = Promise.resolve();
    let needsRefresh = false;
    stream.onopen = () => {
      if (active()) void latest.current.refreshDeveloperMode();
    };
    stream.onmessage = async (event) => {
      if (!active()) return;
      const current = ++revision;
      try {
        const data: unknown = event?.data ? JSON.parse(event.data) : [];
        if (Array.isArray(data) || needsRefresh) {
          needsRefresh = false;
          refresh = latest.current.refresh(projectId);
          await refresh;
          return;
        }
        if (
          !data ||
          typeof data !== 'object' ||
          !('progress' in data) ||
          !Array.isArray(data.progress) ||
          !data.progress.every(isProgress)
        ) {
          throw new Error('Invalid generation progress event');
        }
        const updates = new Map(data.progress.map((item) => [item.id, item]));
        // A structural refresh may still be loading the newly started run.
        await refresh;
        if (!active() || revision !== current) return;
        latest.current.setProject((project) => {
          if (project?.id !== projectId) return project;
          const runs = project.runs.map((run) => {
            const change = updates.get(run.id);
            if (!change || run.status !== 'running') return run;
            return {
              ...run,
              message: change.message,
              percent: change.percent ?? undefined,
              preview: change.preview ?? undefined,
              preview_version: change.preview_version,
            };
          });
          return {...project, runs};
        });
      } catch (error) {
        if (revision === current) needsRefresh = true;
        console.error(diagnosticsI18n.t('projectRefreshFailed'), error);
      }
    };
    return () => {
      closed = true;
      stream.close();
    };
  }, [projectId]);
}
