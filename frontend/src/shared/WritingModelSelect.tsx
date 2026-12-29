import {useContext} from 'react';
import {useTranslation} from 'react-i18next';
import i18n from '../i18n/i18n';
import type {ModelChoice, ProviderInfo} from '../workspace/workspaceTypes';
import {ModelContext, choiceKey, writingSelection} from './modelChoices';

export function WritingModelSelect({
  providers,
  value,
  onChange,
  temporary = false,
  disabled = false,
}: {
  providers: ProviderInfo[];
  value?: ModelChoice | null;
  onChange: (value: ModelChoice | null) => void;
  temporary?: boolean;
  disabled?: boolean;
}) {
  const {t} = useTranslation(undefined, {i18n});
  const {developerMode} = useContext(ModelContext);
  const {choices, selected} = writingSelection(providers, value);
  const missing = !!value && !selected;
  const label = t('workspace.modelSelection.writing');
  if (!choices.length && !missing)
    return temporary ? null : (
      <div>
        <strong>{label}</strong>
        <p className="muted">{t('workspace.modelSelection.disabled')}</p>
      </div>
    );
  return (
    <div className="writing-choice">
      <label>
        {label}
        <select
          disabled={disabled}
          value={choiceKey(value)}
          onChange={(e) =>
            onChange(choices.find((c) => choiceKey(c.target) === e.target.value)?.target || null)
          }
        >
          {temporary && !value && (
            <option disabled value="">
              {t('workspace.modelSelection.unavailable')}
            </option>
          )}
          {!temporary && (
            <option value="">
              {t('workspace.modelSelection.server', {
                model:
                  choices.find((c) => c.server)?.label || t('workspace.modelSelection.unavailable'),
              })}
            </option>
          )}
          {missing && (
            <option disabled value={choiceKey(value)}>
              {t('workspace.modelSelection.missing', {model: value.provider + ' · ' + value.model})}
            </option>
          )}
          {choices.map((c) => (
            <option key={choiceKey(c.target)} value={choiceKey(c.target)} disabled={!!c.reason}>
              {c.reason ? t('workspace.modelSelection.missing', {model: c.label}) : c.label}
            </option>
          ))}
        </select>
      </label>
      <div aria-live="polite">
        {temporary && <small>{t('workspace.modelSelection.temporary')}</small>}
        {selected && !selected.reason && (
          <p className="muted">
            {t(
              selected.images
                ? 'workspace.modelSelection.describe'
                : 'workspace.modelSelection.textOnly',
            )}
          </p>
        )}
        {(missing || !selected || selected.reason) && (
          <p className="card-availability-warning">
            {selected?.reason || t('workspace.modelSelection.replace')}
          </p>
        )}
        {developerMode && selected && (
          <code>
            {selected.target.provider} / {selected.target.model}
          </code>
        )}
        {!temporary &&
          choices
            .filter((c) => c.reason && c !== selected)
            .map((c) => (
              <p className="muted" key={choiceKey(c.target)}>
                {c.label} · {c.reason}
              </p>
            ))}
      </div>
    </div>
  );
}
