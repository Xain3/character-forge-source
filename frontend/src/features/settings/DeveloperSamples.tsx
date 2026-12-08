import {useEffect, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {interfaceError, InterfaceError} from '../../i18n/i18n';

type SampleStatus = {
  seeded: boolean;
  count: number;
  total: number;
  project_ids: string[];
  version: string;
};
type SampleToggleResult = SampleStatus & {changed: number};
type Api = (
  path: string,
  method?: string,
  body?: unknown,
) => Promise<SampleStatus | SampleToggleResult>;

export function DeveloperSamples({
  api,
  onBeforeRemove,
  onChanged,
  onPendingChange,
}: {
  api: Api;
  onBeforeRemove: (ids: string[]) => Promise<boolean>;
  onChanged: (removedIds: string[]) => Promise<void>;
  onPendingChange: (pending: boolean) => void;
}) {
  const {t} = useTranslation();
  const [status, setStatus] = useState<SampleStatus | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let current = true;
    void api('/developer/sample-characters')
      .then((value) => {
        if (
          typeof value.seeded !== 'boolean' ||
          !Number.isInteger(value.count) ||
          !Number.isInteger(value.total) ||
          !Array.isArray(value.project_ids) ||
          !value.project_ids.every((id) => typeof id === 'string') ||
          typeof value.version !== 'string'
        )
          throw new InterfaceError('workspace.developerSamples.invalidStatus');
        if (current) setStatus(value);
      })
      .catch((reason) => {
        if (current) setError(reason);
      });
    return () => {
      current = false;
    };
  }, [api]);

  async function toggle() {
    if (!status) return;
    if (
      status.count &&
      !window.confirm(t('workspace.developerSamples.confirmRemove', {count: status.count}))
    )
      return;
    setPending(true);
    onPendingChange(true);
    setError(null);
    setNotice('');
    try {
      if (status.count && !(await onBeforeRemove(status.project_ids))) return;
      const next = await api('/developer/sample-characters/toggle', 'POST', {
        action: status.count ? 'remove' : 'seed',
        expected_version: status.version,
      });
      if (
        typeof next.seeded !== 'boolean' ||
        !Number.isInteger(next.count) ||
        !Number.isInteger(next.total) ||
        !Array.isArray(next.project_ids) ||
        !next.project_ids.every((id) => typeof id === 'string') ||
        typeof next.version !== 'string' ||
        !('changed' in next) ||
        !Number.isInteger(next.changed)
      )
        throw new InterfaceError('workspace.developerSamples.invalidStatus');
      setStatus(next);
      await onChanged(next.seeded ? [] : status.project_ids);
      setNotice(
        t(
          next.seeded ? 'workspace.developerSamples.seeded' : 'workspace.developerSamples.removed',
          {count: next.changed, number: next.changed},
        ),
      );
    } catch (reason) {
      setError(reason);
    } finally {
      setPending(false);
      onPendingChange(false);
    }
  }

  return (
    <section className="settings-info">
      <h3>{t('workspace.developerSamples.heading')}</h3>
      <p>{t('workspace.developerSamples.description')}</p>
      {status ? (
        <p role="status">
          {t(
            status.count ? 'workspace.developerSamples.status' : 'workspace.developerSamples.empty',
            {count: status.count, number: status.count, total: status.total},
          )}
        </p>
      ) : (
        <p role="status">{t('workspace.developerSamples.loading')}</p>
      )}
      {notice && <p role="status">{notice}</p>}
      {error !== null && <p role="alert">{interfaceError(error)}</p>}
      <button
        type="button"
        className={status?.count ? 'danger' : 'secondary'}
        disabled={!status || pending}
        onClick={() => void toggle()}
      >
        {t(
          status?.count ? 'workspace.developerSamples.remove' : 'workspace.developerSamples.seed',
          {count: status?.count || 0, number: status?.count || 0, total: status?.total || 10},
        )}
      </button>
    </section>
  );
}
