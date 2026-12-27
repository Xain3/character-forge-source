import {PromptVariables} from '../cards/PromptVariables';
import React, {useEffect, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {formatNumber, interfaceError} from '../../i18n/i18n';
import {api} from '../../shared/api';

import {CharacterNameFields} from './CharacterNameFields';
import type {CharacterNames} from './characterNames';

type Template = {
  id: string;
  name: string;
  builtin: boolean;
  variable_labels?: string[];
  card_count: number;
};

export function CreateCharacterForm({
  busy,
  onCreate,
}: {
  busy: boolean;
  onCreate: (names: CharacterNames, templateId?: string, values?: Record<string, string>) => void;
}) {
  const {t} = useTranslation();
  const [names, setNames] = useState<CharacterNames>({name: ''});
  const [fromTemplate, setFromTemplate] = useState(false);
  const [templateId, setTemplateId] = useState('');
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [error, setError] = useState<unknown>();
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!fromTemplate) return;
    let active = true;
    api('/card-templates').then(
      (items) => {
        if (active) setTemplates(items);
      },
      (reason) => {
        if (active) setError(reason);
      },
    );
    return () => {
      active = false;
    };
  }, [fromTemplate, retry]);

  const [values, setValues] = useState<Record<string, string>>({});
  const labels = templates?.find((item) => item.id === templateId)?.variable_labels ?? [];
  const disabled = busy || !names.name.trim() || (fromTemplate && !templateId);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled) {
          if (labels.length) onCreate(names, templateId, values);
          else onCreate(names, fromTemplate ? templateId : undefined);
        }
      }}
    >
      <p className="muted">{t('workspace.projectIntro')}</p>
      <CharacterNameFields value={names} onChange={setNames} />
      <label>
        {t('workspace.startWith')}
        <select
          value={fromTemplate ? 'template' : 'blank'}
          disabled={busy}
          onChange={(event) => {
            setFromTemplate(event.target.value === 'template');
            setTemplateId('');
            setTemplates(null);
            setError(undefined);
          }}
        >
          <option value="blank">{t('workspace.blank')}</option>
          <option value="template">{t('workspace.fromTemplate')}</option>
        </select>
      </label>
      {fromTemplate &&
        (error ? (
          <div role="alert" className="alert">
            {t('workspace.templatesFailed', {
              detail: interfaceError(error, 'errors.requestFailed'),
            })}
            <button
              type="button"
              onClick={() => {
                setError(undefined);
                setRetry((value) => value + 1);
              }}
            >
              {t('workspace.retry')}
            </button>
          </div>
        ) : !templates?.length ? (
          <p role="status">
            {t(templates ? 'workspace.noTemplates' : 'workspace.loadingTemplates')}
          </p>
        ) : (
          <label>
            {t('workspace.layoutTemplate')}
            <select
              required
              disabled={busy}
              value={templateId}
              onChange={(event) => {
                setValues({});
                setTemplateId(event.target.value);
              }}
            >
              <option value="">{t('workspace.chooseTemplate')}</option>
              {templates.map((item) => (
                <option key={item.id} value={item.id}>
                  {t(
                    item.builtin ? 'workspace.builtInTemplateOption' : 'workspace.templateOption',
                    {
                      name:
                        item.builtin && item.id === 'basic'
                          ? t('components.layouts.basic')
                          : item.name,
                      count: item.card_count,
                      number: formatNumber(item.card_count),
                    },
                  )}
                </option>
              ))}
            </select>
          </label>
        ))}
      <PromptVariables labels={labels} values={values} change={setValues} busy={busy} />
      <button className="primary" disabled={disabled}>
        {t('workspace.createCharacter')}
      </button>
    </form>
  );
}
