import {useContext, useEffect, useState} from 'react';
import {useTranslation} from 'react-i18next';
import i18n, {interfaceError, formatList, formatNumber} from '../../i18n/i18n';
import {ImageRequest, RelativeCost, RequestCost} from '../../shared/ImageRequest';
import {api} from '../../shared/api';
import {choiceKey, ModelContext, providerLabel} from '../../shared/modelChoices';
import type {ModelChoice} from '../../workspace/workspaceTypes';

export type RevisionSelection = {review_version: string; replacement?: ModelChoice};
type Destination = {
  review_version: string | null;
  provider: string;
  label: string | null;
  parameters: Record<string, unknown>;
};
type Options = Destination & {
  provider_id?: string;
  hidden?: boolean;
  retiring?: boolean;
  roles: string[];
  reason: string | null;
  choices: (Destination & {target: ModelChoice})[];
};

function parameterValue(value: unknown) {
  if (typeof value === 'number') return formatNumber(value, {maximumFractionDigits: 12});
  if (typeof value === 'string') return value;
  return JSON.stringify(value) ?? '–';
}

export function useRevisionReview(run: string | undefined, requestOnly: boolean) {
  const {t} = useTranslation(undefined, {i18n});
  const {providers} = useContext(ModelContext);
  const enabled = !!run && providers.some((p) => p.operations);
  const [response, setResponse] = useState<{run: string; options?: Options; error?: string}>();
  const [key, setKey] = useState('');
  const [attempt, setAttempt] = useState(0);
  function reset() {
    setKey('');
    setResponse(undefined);
  }
  function refreshReview() {
    reset();
    setAttempt((a) => a + 1);
  }
  useEffect(() => {
    if (!enabled || !run) return;
    let current = true;
    api('/runs/' + run + '/edit-options?request_only=' + requestOnly).then(
      (options) => {
        if (current) setResponse({run, options});
      },
      (error) => {
        if (current) setResponse({run, error: interfaceError(error)});
      },
    );
    return () => {
      current = false;
    };
  }, [run, requestOnly, enabled, attempt]);
  const data = run === response?.run ? response : undefined;
  const options = data?.options;
  const selected = options?.choices.find((c) => choiceKey(c.target) === key);
  const version = options?.reason ? selected?.review_version : options?.review_version;
  const selection = version ? {review_version: version, replacement: selected?.target} : undefined;
  const blocked = enabled && !selection;
  const providerId = selected?.target.provider ?? options?.provider_id;
  // Custom providers also show their destination before anything is sent to it.
  function destinationName(id: string | undefined, name: string) {
    const custom = providers.find((p) => p.custom && p.id === id);
    return custom ? providerLabel(custom) : name;
  }
  const review = !enabled ? null : (
    <div className="revision-model" aria-live="polite">
      {data?.error ? (
        <>
          <p role="alert">{data.error}</p>
          <button type="button" onClick={refreshReview}>
            {t('components.assistance.retry')}
          </button>
        </>
      ) : !options ? (
        <p>{t('workspace.modelSelection.checking')}</p>
      ) : (
        <>
          <strong>
            {[destinationName(options.provider_id, options.provider), options.label]
              .filter(Boolean)
              .join(' · ')}
          </strong>
          {!options.reason && options.hidden && (
            <p>{t('workspace.modelSelection.hiddenRevision')}</p>
          )}
          {!options.reason && options.retiring && <p>{t('workspace.modelSelection.retiring')}</p>}
          {options.reason && (
            <>
              <p className="card-availability-warning">{options.reason}</p>
              {options.choices.length ? (
                <label>
                  {t('workspace.modelSelection.replacement')}
                  <select value={key} onChange={(e) => setKey(e.target.value)}>
                    <option value="">{t('workspace.modelSelection.choose')}</option>
                    {options.choices.map((c) => (
                      <option key={choiceKey(c.target)} value={choiceKey(c.target)}>
                        {destinationName(c.target.provider, c.provider)} · {c.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p>{t('workspace.modelSelection.noEdit')}</p>
              )}
            </>
          )}
          <p>
            {t(
              requestOnly ? 'workspace.modelSelection.source' : 'workspace.modelSelection.context',
              {
                roles: formatList(
                  options.roles.map((role) =>
                    t('workspace.modelSelection.roles.' + role.replace(/\d+$/, '')),
                  ),
                ),
              },
            )}
          </p>
          {!blocked && providerId && (
            <>
              <ImageRequest provider={providerId} parameters={(selected ?? options).parameters} />
              <RelativeCost
                provider={providerId}
                parameters={(selected ?? options).parameters}
                explain
              />
              <RequestCost provider={providerId} />
            </>
          )}
          {selected && (
            <>
              <p>
                {t('workspace.modelSelection.review', {
                  model: [
                    destinationName(selected.target.provider, selected.provider),
                    selected.label,
                  ].join(' · '),
                })}
              </p>
              <dl>
                {Array.from(
                  new Set([
                    ...Object.keys(options.parameters),
                    ...Object.keys(selected.parameters),
                  ]),
                )
                  .filter((name) => options.parameters[name] !== selected.parameters[name])
                  .map((name) => (
                    <div key={name}>
                      <dt>{name}</dt>
                      <dd>
                        {parameterValue(options.parameters[name])} →{' '}
                        {parameterValue(selected.parameters[name])}
                      </dd>
                    </div>
                  ))}
              </dl>
            </>
          )}
        </>
      )}
    </div>
  );
  return {review, blocked, reset, refreshReview, selection};
}
