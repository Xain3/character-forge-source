import {RunTimestamp} from './GenerationControls';
import {statusKeys} from '../../workspace/workspaceCatalog';
import '../../styles/generation-history.css';
import {useState} from 'react';
import {formatNumber} from '../../i18n/i18n';
import {finishedHistoryStatuses, isClearedHistoryRun} from './historyVisibility';
import {useTranslation} from 'react-i18next';
import {matchesSearch, type WorkspaceSearchFields} from '../../workspace/WorkspaceSearch';
import type {Run} from '../../workspace/workspaceTypes';

export function GenerationHistory({
  runs,
  projectName,
  clearedIds,
  busy,
  onVisibilityChange,
  searchQuery,
  searchFields,
  statusLabel,
  onRunAction,
}: {
  runs: Run[];
  projectName: string;
  clearedIds: string[];
  busy: boolean;
  onVisibilityChange: (action: 'clear' | 'restore', ids: string[]) => void;
  searchQuery: string;
  searchFields: WorkspaceSearchFields;
  statusLabel: (status: string) => string;
  onRunAction: (id: string, action: 'retry' | 'cancel') => void;
}) {
  const {t} = useTranslation();
  const [showCleared, setShowCleared] = useState(false);
  const [status, setStatus] = useState('');
  const cleared = runs.filter((run) => isClearedHistoryRun(run, clearedIds));
  const visible = runs.filter((run) => !isClearedHistoryRun(run, clearedIds));
  const eligible = visible.filter((run) => finishedHistoryStatuses.includes(run.status));
  const displayed = showCleared ? cleared : visible;
  const results = displayed
    .filter(
      (run) =>
        (!status || run.status === status) &&
        matchesSearch(run.title, [], searchQuery, searchFields),
    )
    .reverse();
  return (
    <section className="history">
      <div className="history-toolbar">
        <h2>
          {t(showCleared ? 'workspace.history.cleared' : 'workspace.runHistory')}{' '}
          <span>{formatNumber(results.length)}</span>
        </h2>
        <select
          aria-label={t('workspace.history.filter')}
          value={status}
          onChange={(event) => setStatus(event.target.value)}
        >
          <option value="">{t('workspace.history.all')}</option>
          {Object.keys(statusKeys)
            .filter((key) => !showCleared || finishedHistoryStatuses.includes(key))
            .map((key) => (
              <option key={key} value={key}>
                {statusLabel(key)}
              </option>
            ))}
        </select>
        <div className="history-actions">
          <button
            onClick={() => {
              setShowCleared(!showCleared);
              setStatus('');
            }}
            aria-pressed={showCleared}
          >
            {t(showCleared ? 'workspace.history.showCurrent' : 'workspace.history.showCleared')}
          </button>
          {showCleared ? (
            <button
              disabled={busy || !clearedIds.length}
              onClick={() => onVisibilityChange('restore', clearedIds)}
            >
              {t('workspace.history.restoreAll')}
            </button>
          ) : (
            <button
              disabled={busy || !eligible.length}
              onClick={() => {
                const ids = eligible.map((run) => run.id);
                if (
                  window.confirm(
                    t('workspace.history.confirmClear', {
                      project: projectName,
                      count: ids.length,
                      number: formatNumber(ids.length),
                    }),
                  )
                )
                  onVisibilityChange('clear', ids);
              }}
            >
              {t('workspace.history.clear')}
            </button>
          )}
        </div>
      </div>
      {!displayed.length && (
        <div className="empty">
          {t(showCleared ? 'workspace.history.emptyCleared' : 'workspace.noGenerations')}
        </div>
      )}
      {displayed.length > 0 && !results.length && (
        <p className="muted">{t('workspace.search.noResults')}</p>
      )}
      {results.map((r) => (
        <article key={r.id}>
          <span className={'status ' + r.status}>{statusLabel(r.status)}</span>
          <div className="history-description">
            <h3>{r.title}</h3>
            {r.origin === 'upload' ? (
              <p>{t('components.generation.uploaded')}</p>
            ) : (
              r.message && <p>{r.message}</p>
            )}
          </div>
          <RunTimestamp created={r.created} />
          <div className="history-action">
            {showCleared && (
              <button disabled={busy} onClick={() => onVisibilityChange('restore', [r.id])}>
                {t('workspace.history.restore')}
              </button>
            )}
            {!showCleared && ['failed', 'cancelled', 'interrupted'].includes(r.status) && (
              <button onClick={() => onRunAction(r.id, 'retry')}>{t('workspace.retry')}</button>
            )}
            {!showCleared && ['queued', 'running', 'waiting', 'blocked'].includes(r.status) && (
              <button onClick={() => onRunAction(r.id, 'cancel')}>{t('workspace.cancel')}</button>
            )}
          </div>
          {r.origin !== 'upload' && (
            <details>
              <summary>{t('workspace.savedSnapshot')}</summary>
              <pre>{JSON.stringify(r.snapshot, null, 2)}</pre>
            </details>
          )}
        </article>
      ))}
    </section>
  );
}
