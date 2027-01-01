import {parseParameters} from '../../shared/modelParameters';
import {ParameterWarning} from './ParameterWarning';
import {parameterLabel} from '../../workspace/workspaceCatalog';
import {ModelContext} from '../../shared/modelChoices';
import React, {useContext, useEffect, useState} from 'react';
import {Info} from '../../shared/icons';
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

const enumKeys: Record<string, Record<string, string>> = {
  quality: {auto: 'auto', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max'},
  complexity: {low: 'low', medium: 'medium', high: 'high'},
  background: {auto: 'auto', transparent: 'transparent', opaque: 'opaque'},
  output_format: {png: 'png', jpeg: 'jpeg', webp: 'webp'},
  size: {auto: 'auto', '1024x1024': 'square', '1536x1024': 'landscape', '1024x1536': 'portrait'},
};
const descriptions: Record<string, string> = {
  'Number of images to generate (Character Forge limits this to 4).': 'imageCountLimited',
  'Number of images to generate.': 'imageCount',
  'auto or dimensions in multiples of 16 with an aspect ratio between 1:3 and 3:1.':
    'dimensionsFlexible',
  'Requested image dimensions.': 'dimensions',
  'Rendering detail.': 'renderingDetail',
  'Image generation quality.': 'generationQuality',
  'How much the model plans before rendering.': 'complexity',
  'Requested background treatment.': 'background',
  "Output format supported by Character Forge's image pipeline.": 'outputFormat',
  'Compression level; only applicable to JPEG and WebP output.': 'compression',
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
  const friendlySize =
    draft.provider === 'openai' &&
    supportsSize(size) &&
    (!size?.requires || size.requires.values.includes(parameters[size.requires.parameter]));
  const enumLabel = (name: string, value: unknown) => {
    const values = Object.prototype.hasOwnProperty.call(enumKeys, name)
      ? enumKeys[name]
      : undefined;
    const key =
      values && Object.prototype.hasOwnProperty.call(values, String(value))
        ? values[String(value)]
        : undefined;
    return key ? t('workspace.parameterEnums.' + key) : String(value);
  };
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
          schema={model?.parameters ?? choices?.customParameters}
          parameters={parsed}
          onChange={setParameters}
        />
        {!templateDraft && (
          <PromptField
            key={draft.id}
            label={t('workspace.messagePrompt')}
            rows={5}
            value={draft.prompt}
            onChange={(prompt) => change({prompt})}
          />
        )}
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
          {draft.provider !== 'comfyui' && (
            <details
              className="advanced-settings"
              onInvalidCapture={(e) => {
                e.currentTarget.open = true;
              }}
            >
              <summary>{t('workspace.otherParameters')}</summary>
              <div className="parameter-fields">
                {Object.entries(schema)
                  .filter(
                    ([name, definition]) =>
                      (name !== 'size' || !friendlySize) &&
                      (!definition.requires ||
                        definition.requires.values.includes(
                          parameters[definition.requires.parameter],
                        )),
                  )
                  .map(([name, definition]) => {
                    const label = parameterLabel(t, name, definition.type);
                    const value = parameters[name] ?? definition.default ?? '';
                    return (
                      <div className="parameter-field" key={name}>
                        <span className="parameter-label">
                          {label}
                          {definition.description && (
                            <button
                              type="button"
                              className="parameter-info"
                              aria-label={t('workspace.parameterInformation', {parameter: name})}
                              title={
                                Object.prototype.hasOwnProperty.call(
                                  descriptions,
                                  definition.description,
                                )
                                  ? t(
                                      'workspace.parameterDescriptions.' +
                                        descriptions[definition.description],
                                    )
                                  : definition.description
                              }
                            >
                              <Info size={14} />
                            </button>
                          )}
                        </span>
                        {definition.type === 'enum' && Array.isArray(definition.values) ? (
                          <select
                            aria-label={label}
                            value={String(value)}
                            onChange={(e) => updateParameter(name, e.target.value)}
                          >
                            {!definition.values.some(
                              (option) => String(option) === String(value),
                            ) &&
                              value !== '' && (
                                <option value={String(value)}>
                                  {t('workspace.customValue', {value: String(value)})}
                                </option>
                              )}
                            {definition.values.map((option) => (
                              <option key={String(option)} value={String(option)}>
                                {enumLabel(name, option)}
                              </option>
                            ))}
                          </select>
                        ) : definition.type === 'boolean' ? (
                          <input
                            aria-label={label}
                            type="checkbox"
                            checked={value === true}
                            onChange={(e) => updateParameter(name, e.target.checked)}
                          />
                        ) : (
                          <input
                            aria-label={label}
                            type={
                              definition.type === 'integer' || definition.type === 'number'
                                ? 'number'
                                : 'text'
                            }
                            step={
                              definition.type === 'integer'
                                ? 1
                                : definition.type === 'number'
                                  ? 'any'
                                  : undefined
                            }
                            min={definition.minimum}
                            max={definition.maximum}
                            value={String(value)}
                            onChange={(e) =>
                              updateParameter(
                                name,
                                e.target.value === ''
                                  ? undefined
                                  : definition.type === 'integer'
                                    ? Number.parseInt(e.target.value, 10)
                                    : definition.type === 'number'
                                      ? Number(e.target.value)
                                      : e.target.value,
                              )
                            }
                          />
                        )}
                      </div>
                    );
                  })}
                {!Object.keys(schema).length && (
                  <p className="muted">
                    {t(
                      model
                        ? 'workspace.noParameterMetadata'
                        : 'workspace.noModelParameterMetadata',
                    )}
                  </p>
                )}
              </div>
            </details>
          )}
        </fieldset>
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
