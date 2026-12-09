import type {Run} from '../../workspace/workspaceTypes';

export const finishedHistoryStatuses = ['completed', 'failed', 'cancelled', 'interrupted'];

export function isClearedHistoryRun(run: Run, clearedIds: string[]) {
  return clearedIds.includes(run.id) && finishedHistoryStatuses.includes(run.status);
}
