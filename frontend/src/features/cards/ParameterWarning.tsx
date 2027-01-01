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
  if (!parameters)
    return (
      <p role="status" className="card-availability-warning">
        {t('errors.invalidParameters')}
      </p>
    );
  const invalid = incompatibleParameters(provider, schema, parameters);
  if (!invalid.length) return null;
  const names = invalid.map((name) =>
    provider === 'google' && (name === 'image_size' || name === 'aspect_ratio')
      ? parameterLabel(t, name)
      : name,
  );
  return (
    <div className="card-availability-warning">
      <p role="status">{t('workspace.incompatibleParameters', {names: formatList(names)})}</p>
      <button
        type="button"
        className="secondary"
        onClick={() => {
          const next = {...parameters};
          for (const key of invalid) delete next[key];
          onChange(next);
        }}
      >
        {t('workspace.clearIncompatible')}
      </button>
    </div>
  );
}
