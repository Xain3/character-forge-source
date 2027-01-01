import {parseParameters, typedParameters} from '../../shared/modelParameters';
import {ParameterWarning} from './ParameterWarning';
import {ImageParameters} from './ImageParameters';
import {ModelContext} from '../../shared/modelChoices';
import React, {useContext, useEffect, useState} from 'react';

import {PromptField} from '../../shared/PromptField';
import {useTranslation} from 'react-i18next';
import i18n from '../../i18n/i18n';
import {SizeControl, supportsSize} from '../../shared/SizeControl';
import {CardExportOptionsDialog} from '../assets/ImageExport';
import {defaultExportOptions, type ImageExportOptions} from '../assets/imageExport';
import {CardModelChoices} from './CardModelChoices';
import {CardModelInfo} from './CardModelInfo';
import {CardAvailabilityNotice} from './CardAvailabilityNotice';
import type {SavedCopy} from './savedCards';

export type ParameterDefinition = {
  type?: string;
  format?: string;
  pattern?: string;
  default?: unknown;
  minimum?: number;
  maximum?: number;
  values?: unknown[];
  description?: string;
  requires?: {parameter: string; values: unknown[]};
};
export type CardSettingsContext = {
  models: {
    id: string;
    label: string;
    alias?: string;
    active?: boolean;
    catalogued?: boolean;
    capabilities?: Record<string, unknown>;
    parameters: Record<string, ParameterDefinition>;
  }[];
  defaultModel: string;
  defaultWorkflow?: string | null;
  newCardProvider?: string;
  workflows: {id: string; name: string}[];
  customParameters?: Record<string, ParameterDefinition>;
  exportDefaults?: ImageExportOptions;
  modelsLoaded?: boolean;
  openaiConfigured?: boolean;
};

const serializeTags = (tags: string[], separator = ', ') =>
  tags.map((tag) => tag.replace(/\\/g, '\\\\').replace(/,/g, '\\,')).join(separator);
function parseTags(text: string) {
  const tags: string[] = [];
  let tag = '',
    escaped = false;
  for (const char of text) {
    if (escaped) {
      tag += char;
      escaped = false;
    } else if (char === '\\') escaped = true;
    else if (char === ',') {
      if (tag.trim()) tags.push(tag.trim());
      tag = '';
    } else tag += char;
  }
  if (escaped) tag += '\\';
  if (tag.trim()) tags.push(tag.trim());
  return tags;
}

type Props = {
  draft: SavedCopy;
  change: (patch: Partial<SavedCopy>) => void;
  parametersText: string;
  setParametersText: (value: string) => void;
  context?: CardSettingsContext;
  templateDraft?: boolean;
};
export function SavedCardSettings({
  draft,
  change,
  parametersText,
  setParametersText,
  context,
  templateDraft = false,
}: Props) {
  const {t} = useTranslation(undefined, {i18n});
  const [exportOpen, setExportOpen] = useState(false);
  const [tagsText, setTagsText] = useState(() =>
    serializeTags(draft.tags || [], templateDraft ? ',' : ', '),
  );
  useEffect(() => {
    const tags = draft.tags || [];
    setTagsText((current) => {
      const parsed = parseTags(current);
      return parsed.length === tags.length && parsed.every((tag, index) => tag === tags[index])
        ? current
        : serializeTags(tags, templateDraft ? ',' : ', ');
    });
  }, [draft.tags, templateDraft]);
  const {providers, settings} = useContext(ModelContext);
  const google = providers.find((p) => p.id === 'google');
  const choices =
    draft.provider === 'google'
      ? {
          ...context,
          models: google?.models || [],
          defaultModel: settings.google_model || google?.default_model || '',
          workflows: context?.workflows || [],
          customParameters: undefined,
        }
      : context;
  const workflowId = draft.workflow_id || context?.defaultWorkflow;
  const modelId = draft.model_override || choices?.defaultModel || '';
  const model = choices?.models.find((item) => item.id === modelId);
  const schema = model?.parameters || choices?.customParameters || {};
  const parsed = parseParameters(parametersText);
  const parameters = parsed ?? draft.parameters;
  const parametersValid = !!parsed;
  const size = schema.size;
  const workflowParameters = providers
    .find((p) => p.id === 'comfyui')
    ?.workflows?.find((item) => item.id === workflowId)?.parameters;
  const workflowSchema = typedParameters(workflowParameters);
  const friendlySize =
    draft.provider === 'openai' &&
    supportsSize(size) &&
    (!size?.requires || size.requires.values.includes(parameters[size.requires.parameter]));
  function setParameters(next: Record<string, unknown>) {
    change({parameters: next});
    setParametersText(JSON.stringify(next, null, 2));
  }
  function updateParameter(name: string, value: unknown) {
    if (templateDraft && !parametersValid) return;
    const next = {...parameters};
    if (value === undefined) delete next[name];
    else next[name] = value;
    setParameters(next);
  }
  function defaults(id: string) {
    const definitions =
      context?.models.find((item) => item.id === id)?.parameters || context?.customParameters || {};
    return Object.fromEntries(
      Object.entries(definitions)
        .filter(([, definition]) => definition.default !== undefined)
        .map(([name, definition]) => [name, definition.default]),
    );
  }
  function switchProvider(provider: string) {
    const next = provider === 'openai' ? defaults(context?.defaultModel || '') : {};
    change({provider, model_override: null, workflow_id: null, parameters: next});
    setParametersText(JSON.stringify(next, null, 2));
  }
  const exportDefaults = context?.exportDefaults || defaultExportOptions;
  return (
    <>
      <section className="card-settings-group" aria-label={t('workspace.cardGenerationSettings')}>
        <h3>{t('workspace.cardGenerationSettings')}</h3>
        <CardModelChoices
          card={draft}
          context={choices}
          disabled={templateDraft && !parametersValid}
          onProvider={switchProvider}
          onModel={(model_override) => {
            const next =
              draft.provider === 'google'
                ? {}
                : defaults(model_override || context?.defaultModel || '');
            change({model_override, parameters: next});
            setParametersText(JSON.stringify(next, null, 2));
          }}
          onWorkflow={(workflow_id) => change({workflow_id})}
        />
        {draft.provider !== 'comfyui' && (
          <CardModelInfo
            provider={draft.provider}
            parameters={parsed}
            model={model}
            modelId={modelId}
            override={!!draft.model_override?.trim()}
          />
        )}
        <CardAvailabilityNotice
          provider={draft.provider}
          modelOverride={draft.model_override}
          model={model}
          modelsLoaded={context?.modelsLoaded ?? !!context}
          openaiConfigured={context?.openaiConfigured}
          missingWorkflow={
            !!context && !!workflowId && !context.workflows.some((item) => item.id === workflowId)
          }
        />
        <ParameterWarning
          provider={draft.provider}
          schema={
            draft.provider === 'comfyui'
              ? workflowParameters
              : (model?.parameters ?? choices?.customParameters)
          }
          parameters={parsed}
          onChange={setParameters}
        />
        {draft.provider === 'google' && model && (
          <fieldset
            className="layout-parameter-controls"
            disabled={templateDraft && !parametersValid}
          >
            <ImageParameters
              schema={schema}
              parameters={parameters}
              knownModel
              updateCardParameter={updateParameter}
            />
          </fieldset>
        )}
        {draft.provider === 'comfyui' && Object.keys(workflowSchema).length > 0 && (
          <fieldset
            className="layout-parameter-controls"
            disabled={templateDraft && !parametersValid}
          >
            <ImageParameters
              schema={workflowSchema}
              parameters={parameters}
              knownModel
              updateCardParameter={updateParameter}
            />
          </fieldset>
        )}
        {!templateDraft && (
          <PromptField
            key={draft.id}
            label={t('workspace.messagePrompt')}
            rows={5}
            value={draft.prompt}
            onChange={(prompt) => change({prompt})}
          />
        )}
        {draft.provider === 'openai' && (
          <fieldset
            className={templateDraft ? 'layout-parameter-controls' : undefined}
            disabled={templateDraft && !parametersValid}
          >
            {friendlySize && size && (
              <>
                <SizeControl
                  key={modelId}
                  definition={size}
                  value={parameters.size}
                  onChange={(value) => updateParameter('size', value)}
                />
                <hr className="generation-settings-divider" />
              </>
            )}
            <details
              className="advanced-settings"
              onInvalidCapture={(e) => {
                e.currentTarget.open = true;
              }}
            >
              <summary>{t('workspace.otherParameters')}</summary>
              <ImageParameters
                schema={schema}
                parameters={parameters}
                friendlySize={friendlySize}
                knownModel={!!model}
                updateCardParameter={updateParameter}
              />
            </details>
          </fieldset>
        )}
        <details
          className="advanced-settings"
          onInvalidCapture={(e) => {
            e.currentTarget.open = true;
          }}
        >
          <summary>{t('workspace.advanced')}</summary>
          <label>
            {t('workspace.additionalParameters')}
            <textarea
              className="code"
              rows={4}
              value={parametersText}
              onChange={(e) => setParametersText(e.target.value)}
            />
          </label>
          {templateDraft && !parametersValid && (
            <p className="muted" role="status">
              {t('components.layouts.invalidParameterJson')}
            </p>
          )}
          {draft.provider === 'comfyui' && (
            <p className="muted">{t('workspace.parameterMappingsHelp')}</p>
          )}
        </details>
      </section>
      <section className="card-settings-group">
        <h3>{t('workspace.cardOtherSettings')}</h3>
        <label>
          {t('components.layouts.tags')}
          <input
            value={tagsText}
            onChange={(e) => {
              setTagsText(e.target.value);
              change({tags: parseTags(e.target.value)});
            }}
          />
        </label>
        <div className="card-export-options-entry">
          <div>
            <h3>{t('workspace.cardExportOptions')}</h3>
            <p className="card-export-options-help">{t('workspace.cardExportSettingsHelp')}</p>
          </div>
          <button type="button" className="secondary" onClick={() => setExportOpen(true)}>
            {t('workspace.editExportOptions')}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => change({export_options: null})}
          >
            {t('components.layouts.defaultExportOptions')}
          </button>
        </div>
      </section>
      {exportOpen && (
        <CardExportOptionsDialog
          title={draft.title}
          options={{...exportDefaults, ...draft.export_options}}
          resetOptions={exportDefaults}
          onClose={() => setExportOpen(false)}
          onSave={async (options) => change({export_options: options})}
        />
      )}
    </>
  );
}
