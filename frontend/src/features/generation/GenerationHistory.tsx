import {useTranslation} from 'react-i18next';
import {matchesSearch, type WorkspaceSearchFields} from '../../workspace/WorkspaceSearch';
import type {Run} from '../../workspace/workspaceTypes';

export function GenerationHistory({
  runs,
  searchQuery,
  searchFields,
  statusLabel,
  onRunAction,
}: {
  runs: Run[];
  searchQuery: string;
  searchFields: WorkspaceSearchFields;
  statusLabel: (status: string) => string;
  onRunAction: (id: string, action: 'retry' | 'cancel') => void;
}) {
  const {t} = useTranslation();
  return (
    <div className="history">
      {!runs.length && <div className="empty">{t('workspace.noGenerations')}</div>}
      {searchQuery.trim() &&
        !runs.some((r) => matchesSearch(r.title, [], searchQuery, searchFields)) && (
          <p className="muted">{t('workspace.search.noResults')}</p>
        )}
      {[...runs]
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
                <button onClick={() => onRunAction(r.id, 'retry')}>{t('workspace.retry')}</button>
              )}
              {['queued', 'running', 'waiting', 'blocked'].includes(r.status) && (
                <button onClick={() => onRunAction(r.id, 'cancel')}>{t('workspace.cancel')}</button>
              )}
            </div>
          </article>
        ))}
    </div>
  );
}
