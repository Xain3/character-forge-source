import {useTranslation} from 'react-i18next';
import {formatList, formatNumber, interfaceError} from '../../i18n/i18n';
import {Capabilities} from './Capabilities';
import type {ConnectionCheck, CustomProvider} from './types';

export type CheckState = {pending?: boolean; result?: ConnectionCheck; error?: unknown};

export function ProviderItem({
  provider,
  check,
  pending,
  confirming,
  onCheck,
  onEdit,
  onToggle,
  onConfirm,
  onRemove,
}: {
  provider: CustomProvider;
  check?: CheckState;
  pending: boolean;
  confirming: boolean;
  onCheck: () => void;
  onEdit: () => void;
  onToggle: () => void;
  onConfirm: (confirming: boolean) => void;
  onRemove: () => void;
}) {
  const {t} = useTranslation();
  const result = check?.result;
  return (
    <li className="provider-panel" aria-labelledby={'name-' + provider.id}>
      <div className="provider-heading">
        <h3 id={'name-' + provider.id}>{provider.name}</h3>
        <span className="provider-state">
          {provider.enabled ? t('providerSetup.enabled') : t('providerSetup.disabled')}
        </span>
      </div>
      <p className="muted">
        {provider.network === 'local'
          ? t('providerSetup.network.local')
          : t('providerSetup.network.remote')}
        {' · ' + provider.base_url}
      </p>
      <p className="muted">
        {provider.auth === 'none'
          ? t('providerSetup.noAuth')
          : provider.has_key
            ? t('providerSetup.keySaved')
            : t('providerSetup.keyMissing')}
      </p>
      <Capabilities
        settings={provider}
        verification={result?.verification ?? provider.verification ?? {}}
      />
      {check?.pending && <p role="status">{t('providerSetup.checking')}</p>}
      {!!check?.error && (
        <p className="setup-error" role="alert">
          {interfaceError(check.error)}
        </p>
      )}
      {result && (
        <div role="status">
          <p className="setup-notice">
            {t('providerSetup.connected', {
              count: result.models.length,
              number: formatNumber(result.models.length),
            })}
          </p>
          {result.missing_models.length > 0 && (
            <p className="setup-warning">
              {t('providerSetup.missing', {models: formatList(result.missing_models)})}
            </p>
          )}
          {result.models.length > 0 && (
            <details>
              <summary>{t('providerSetup.listed')}</summary>
              <ul>
                {result.models.map((model) => (
                  <li key={model}>{model}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {confirming ? (
        <>
          <p className="setup-warning">{t('providerSetup.confirmRemove', {name: provider.name})}</p>
          <div className="form-actions">
            <button type="button" className="secondary" autoFocus onClick={() => onConfirm(false)}>
              {t('providerSetup.cancel')}
            </button>
            <button type="button" className="danger" disabled={pending} onClick={onRemove}>
              {t('providerSetup.remove')}
            </button>
          </div>
        </>
      ) : (
        <div className="form-actions">
          <button
            type="button"
            className="secondary"
            disabled={!provider.enabled || check?.pending}
            onClick={onCheck}
          >
            {t('providerSetup.check')}
          </button>
          <button type="button" className="secondary" id={'edit-' + provider.id} onClick={onEdit}>
            {t('providerSetup.edit')}
          </button>
          <button type="button" className="secondary" disabled={pending} onClick={onToggle}>
            {provider.enabled ? t('providerSetup.disable') : t('providerSetup.enable')}
          </button>
          <button type="button" className="danger" onClick={() => onConfirm(true)}>
            {t('providerSetup.remove')}
          </button>
        </div>
      )}
    </li>
  );
}
