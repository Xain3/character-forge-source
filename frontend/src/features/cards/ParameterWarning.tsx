import {useState, useCallback} from 'react';
import {useTranslation} from 'react-i18next';
import {parameterLabel} from '../../workspace/workspaceCatalog';
import {formatList} from '../../i18n/i18n';
import {incompatibleParameters} from '../../shared/modelParameters';
import type {ModelInfo} from '../../workspace/workspaceTypes';

export function ParameterWarning({
  provider,
  schema,
  parameters,
  onChange,
}: {
  provider: string;
  schema?: ModelInfo['parameters'];
  parameters: Record<string, unknown> | null;
  onChange: (parameters: Record<string, unknown>) => void;
}) {
  const {t} = useTranslation();
  const [cleared, setCleared] = useState(false);
  const focusMessage = useCallback((el: HTMLParagraphElement | null) => {
    el?.focus();
  }, []);
  if (!parameters)
    return (
      <p role="status" className="card-availability-warning">
        {t('errors.invalidParameters')}
      </p>
    );
  const invalid = incompatibleParameters(provider, schema, parameters);
  if (!invalid.length) {
    return cleared ? (
      <p className="muted" tabIndex={-1} ref={focusMessage} onBlur={() => setCleared(false)}>
        {t('workspace.usage.cleared')}
      </p>
    ) : null;
  }
  const names = invalid.map((name) =>
    (schema && Object.hasOwn(schema, name)) ||
    (provider === 'google' && (name === 'image_size' || name === 'aspect_ratio'))
      ? parameterLabel(t, name, schema?.[name]?.type)
      : name,
  );
  return (
    <div className="card-availability-warning">
      <p role="status">{t('workspace.incompatibleParameters', {names: formatList(names)})}</p>
      <ul>
        {invalid.map((key, index) => {
          const field = schema?.[key];
          const requirement = field?.requires;
          return (
            <li key={key}>
              {names[index]} · <code>{JSON.stringify(parameters[key])}</code>
              {requirement && !requirement.values.includes(parameters[requirement.parameter]) && (
                <>
                  {' '}
                  {t('workspace.usage.requires', {
                    field: parameterLabel(t, requirement.parameter),
                    values: formatList(requirement.values.map(String), {type: 'disjunction'}),
                  })}
                </>
              )}
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        className="secondary"
        onClick={() => {
          const next = {...parameters};
          for (const key of invalid) delete next[key];
          setCleared(true);
          onChange(next);
        }}
      >
        {t('workspace.clearIncompatible')}
      </button>
    </div>
  );
}
