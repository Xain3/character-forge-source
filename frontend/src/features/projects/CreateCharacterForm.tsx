import React, {useEffect, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {interfaceError} from '../../i18n/i18n';
import {api} from '../../shared/api';

type Template = {id: string; name: string; builtin: boolean};

export function CreateCharacterForm({
  busy,
  onCreate,
}: {
  busy: boolean;
  onCreate: (name: string, templateId?: string) => void;
}) {
  const {t} = useTranslation();
  const [name, setName] = useState('');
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

  const disabled = busy || (fromTemplate && !templateId);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled) onCreate(name, fromTemplate ? templateId : undefined);
      }}
    >
      <p className="muted">{t('workspace.projectIntro')}</p>
      <label>
        {t('workspace.characterName')}
        <input
          autoFocus
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={t('workspace.characterNamePlaceholder')}
        />
      </label>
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
              onChange={(event) => setTemplateId(event.target.value)}
            >
              <option value="">{t('workspace.chooseTemplate')}</option>
              {templates.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.builtin && item.id === 'basic' ? t('components.layouts.basic') : item.name}
                </option>
              ))}
            </select>
          </label>
        ))}
      <button className="primary" disabled={disabled}>
        {t('workspace.createCharacter')}
      </button>
    </form>
  );
}
