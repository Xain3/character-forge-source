import {useState} from 'react';
import {useTranslation} from 'react-i18next';
import i18n from '../../i18n/i18n';
import {trapDialogTab, useDialogFocus} from '../../shared/dialogFocus';
import {previewPrompt, variableLabels, type PromptValues} from './promptVariables';

export function PromptVariables({
  labels,
  values = {},
  change,
  busy,
  prompt,
}: {
  labels: string[];
  values?: PromptValues;
  change: (values: PromptValues) => void;
  busy?: boolean;
  prompt?: string;
}) {
  const {t} = useTranslation(undefined, {i18n});
  if (!labels.length) return null;
  return (
    <fieldset disabled={busy}>
      <legend>{t('components.variables.title')}</legend>
      <p className="muted">{t('components.variables.help')}</p>
      {labels.map((label) => (
        <label key={label}>
          {label}
          <input
            value={Object.hasOwn(values, label) ? values[label] : ''}
            onChange={(event) => change({...values, [label]: event.target.value})}
          />
        </label>
      ))}
      {prompt && (
        <p style={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>
          {previewPrompt({prompt, prompt_values: values})}
        </p>
      )}
      <button type="button" onClick={() => change({})}>
        {t('components.variables.reset')}
      </button>
    </fieldset>
  );
}

export function VariableDialog({
  prompt,
  busy,
  cancel,
  confirm,
}: {
  prompt: string;
  busy: boolean;
  cancel: () => void;
  confirm: (values: PromptValues) => void;
}) {
  const {t} = useTranslation(undefined, {i18n});
  const [values, setValues] = useState<PromptValues>({});
  const dialog = useDialogFocus('input');
  return (
    <div className="overlay">
      <section
        ref={dialog}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={t('components.variables.title')}
        onKeyDown={(event) => {
          if (event.key === 'Tab') trapDialogTab(event, dialog.current);
          if (event.key === 'Escape') {
            event.stopPropagation();
            if (!busy) cancel();
          }
        }}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) confirm(values);
          }}
        >
          <PromptVariables
            labels={variableLabels([{prompt}])}
            values={values}
            change={setValues}
            busy={busy}
            prompt={prompt}
          />
          <div className="form-actions">
            <button type="button" disabled={busy} onClick={cancel}>
              {t('common.cancel')}
            </button>
            <button className="primary" disabled={busy}>
              {t('components.variables.add')}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
