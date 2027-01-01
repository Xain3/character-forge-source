import {parseParameters, typedParameters} from '../../shared/modelParameters';
import {ParameterWarning} from './ParameterWarning';
import {PromptVariables} from './PromptVariables';
import {variableLabels} from './promptVariables';
import {useTranslation} from 'react-i18next';
import {formatList, formatNumber} from '../../i18n/i18n';
import {ImageParameters} from './ImageParameters';
import {Trash2} from '../../shared/icons';
import {PromptField} from '../../shared/PromptField';
import {SizeControl, supportsSize} from '../../shared/SizeControl';
import {CardModelChoices} from './CardModelChoices';
import {CardModelInfo} from './CardModelInfo';
import {ImageRequest} from '../../shared/ImageRequest';
import {CardAvailabilityNotice} from './CardAvailabilityNotice';
import {
  catalogKey,
  presetKeys,
  parameterEnumLabel,
  workflowRoleKeys,
} from '../../workspace/workspaceCatalog';
import type {ImageExportOptions} from '../assets/imageExport';
import type {PrimitivePreset} from './PrimitivePresets';
import type {
  Card,
  ModelInfo,
  Project,
  ProviderInfo,
  StudioSettings,
  Workflow,
} from '../../workspace/workspaceTypes';

type Props = {
  card: Card;
  setCard: (card: Card) => void;
  project: Project | null;
  params: string;
  setParams: (value: string) => void;
  preset: string;
  changeStartingPreset: (value: string) => void;
  presets: Record<string, string>;
  customPresets: PrimitivePreset[];
  models: ModelInfo[];
  openaiProvider: ProviderInfo | undefined;
  providers: ProviderInfo[];
  workflows: Workflow[];
  settings: StudioSettings;
  defaultModel: string;
  studioExportOptions: ImageExportOptions;
  openaiParameterDefaults: (model: string) => Record<string, unknown>;
  openCardExportOptions: (card: Card) => void;
  busy: boolean;
  onSave: () => void;
  onDelete: () => void;
  onCancel: () => void;
};

export function CardEditor({
  card,
  setCard,
  project,
  params,
  setParams,
  preset,
  changeStartingPreset,
  presets,
  customPresets,
  models,
  openaiProvider,
  providers,
  workflows,
  settings,
  defaultModel,
  studioExportOptions,
  openaiParameterDefaults,
  openCardExportOptions,
  busy,
  onSave,
  onDelete,
  onCancel,
}: Props) {
  const {t} = useTranslation();
  const cardExportOptions = {...studioExportOptions, ...card?.export_options};
  const cardExportDimensions =
    cardExportOptions.max_width === null
      ? cardExportOptions.max_height === null
        ? t('workspace.cardExportOriginalDimensions')
        : t('workspace.cardExportMaxHeight', {height: formatNumber(cardExportOptions.max_height)})
      : cardExportOptions.max_height === null
        ? t('workspace.cardExportMaxWidth', {width: formatNumber(cardExportOptions.max_width)})
        : t('workspace.cardExportMaxDimensions', {
            width: formatNumber(cardExportOptions.max_width),
            height: formatNumber(cardExportOptions.max_height),
          });
  const google = providers.find((p) => p.id === 'google');
  const imageModels = card.provider === 'google' ? google?.models || [] : models;
  const inherited =
    card.provider === 'google'
      ? settings.google_model || google?.default_model || ''
      : settings.openai_model || defaultModel;
  const selectedModel = imageModels.find(
    (model) => model.id === (card?.model_override?.trim() || inherited),
  );
  const workflowId = card?.workflow_id || settings.comfyui_workflow;
  const selectedWorkflow = providers
    .find((p) => p.id === 'comfyui')
    ?.workflows?.find((workflow) => workflow.id === workflowId);
  const workflowSchema = typedParameters(selectedWorkflow?.parameters);
  function presetLabel(value: string) {
    const key = catalogKey(presetKeys, value);
    return key ? t(key) : value;
  }
  function workflowRoleLabel(value: string) {
    const key = catalogKey(workflowRoleKeys, value);
    return key ? t(key) : value;
  }
  function setCardProvider(provider: string) {
    if (!card) return;
    const parameters =
      provider === 'openai' ? openaiParameterDefaults(settings.openai_model || defaultModel) : {};
    setCard({...card, provider, model_override: null, workflow_id: null, parameters});
    setParams(JSON.stringify(parameters, null, 2));
  }
  const parsed = parseParameters(params);
  const cardParameterValues = parsed ?? card.parameters;
  const schema =
    card.provider === 'comfyui'
      ? selectedWorkflow?.parameters
      : (selectedModel?.parameters ??
        (card.provider === 'openai' ? openaiProvider?.custom_model_parameters : undefined));
  const sizeDefinition = card?.provider === 'openai' ? schema?.size : undefined;
  const friendlySize =
    supportsSize(sizeDefinition) &&
    (!sizeDefinition?.requires ||
      sizeDefinition.requires.values.includes(
        cardParameterValues[sizeDefinition.requires.parameter],
      ));
  const otherOverrides =
    card.provider === 'openai'
      ? Object.entries(schema || {})
          .filter(
            ([name, definition]) =>
              (name !== 'size' || !friendlySize) &&
              Object.prototype.hasOwnProperty.call(cardParameterValues, name) &&
              cardParameterValues[name] !== definition.default,
          )
          .map(([name]) => `${name}: ${parameterEnumLabel(t, name, cardParameterValues[name])}`)
      : [];
  const advancedOverrides: string[] = [];
  if (parsed) {
    for (const [name, value] of Object.entries(parsed))
      if (
        !Object.prototype.hasOwnProperty.call(
          (card.provider === 'comfyui' ? workflowSchema : schema) || {},
          name,
        )
      )
        advancedOverrides.push(
          `${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
        );
  } else {
    advancedOverrides.push(t('workspace.overrideInvalidJson'));
  }
  function overrideBadge(items: string[]) {
    const description = items.join('\n');
    return (
      items.length > 0 && (
        <span
          role="img"
          className="settings-override-badge"
          tabIndex={0}
          title={description}
          aria-label={t('workspace.overrideDetails', {details: description})}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') e.preventDefault();
            e.stopPropagation();
          }}
        >
          {t('workspace.overrides', {count: items.length})}
        </span>
      )
    );
  }
  function setParameters(parameters: Record<string, unknown>) {
    setCard({...card, parameters});
    setParams(JSON.stringify(parameters, null, 2));
  }
  function updateCardParameter(name: string, value: unknown) {
    const parameters = {...cardParameterValues};
    if (value === undefined) delete parameters[name];
    else parameters[name] = value;
    setParameters(parameters);
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!e.currentTarget.reportValidity()) return;
        onSave();
      }}
    >
      <div className="two-col">
        {!card.id && (
          <label>
            {t('workspace.startPreset')}
            <select
              value={preset}
              disabled={card.linked?.inherited}
              onChange={(e) => changeStartingPreset(e.target.value)}
            >
              {preset.startsWith('original:') && (
                <option value={preset}>
                  {card.preset_source
                    ? t('workspace.originalPresetVersion', {
                        number: formatNumber(card.preset_source.revision),
                      })
                    : t('workspace.originalNoPreset')}
                </option>
              )}
              <optgroup label={t('workspace.builtinPresetGroup')}>
                {Object.keys(presets).map((p) => {
                  const title =
                    customPresets.find((item) => item.builtin && item.id === 'builtin:' + p)?.preset
                      .title || p;
                  return (
                    <option key={p} value={p}>
                      {title === p ? presetLabel(p) : title}
                    </option>
                  );
                })}
              </optgroup>
              <optgroup label={t('workspace.customPresetGroup')}>
                {customPresets
                  .filter((item) => !item.builtin && !item.archived)
                  .map((item) => (
                    <option key={item.id} value={'custom:' + item.id}>
                      {item.preset.title}
                    </option>
                  ))}
              </optgroup>
            </select>
            {preset.startsWith('original:') &&
              card.preset_source &&
              customPresets.some(
                (item) => item.id === card.preset_source?.preset_id && item.archived,
              ) && <span className="muted">{t('workspace.originalPresetArchived')}</span>}
          </label>
        )}
        <label>
          {t('workspace.cardTitle')}
          <input
            required
            value={card.title}
            onChange={(e) => setCard({...card, title: e.target.value})}
          />
        </label>
      </div>
      <section className="card-settings-group" aria-labelledby="card-generation-settings-heading">
        <h3 id="card-generation-settings-heading">{t('workspace.cardGenerationSettings')}</h3>
        <CardModelChoices
          card={card}
          context={{
            models: imageModels,
            defaultModel: inherited,
            workflows,
            defaultWorkflow: settings.comfyui_workflow,
          }}
          onProvider={setCardProvider}
          onModel={(model_override) => {
            const parameters =
              card.provider === 'google'
                ? {}
                : openaiParameterDefaults(model_override || inherited);
            setCard({...card, model_override, parameters});
            setParams(JSON.stringify(parameters, null, 2));
          }}
          onWorkflow={(workflow_id) => setCard({...card, workflow_id})}
        />
        {card.provider !== 'comfyui' ? (
          <CardModelInfo
            provider={card.provider}
            parameters={parsed}
            model={selectedModel}
            modelId={card.model_override || inherited}
            override={!!card.model_override?.trim()}
          />
        ) : (
          <div className="settings-info">
            <strong>{selectedWorkflow?.label || t('workspace.comfyuiWorkflow')}</strong>
            <p>{t('workspace.comfyuiDestination', {url: settings.comfyui_url})}</p>
            <p>
              <ImageRequest
                provider="comfyui"
                parameters={parsed ?? {}}
                schema={selectedWorkflow?.parameters}
              />
            </p>
            <p>
              {t('workspace.referenceRoles', {
                roles: Array.isArray(selectedWorkflow?.capabilities.reference_roles)
                  ? formatList(
                      selectedWorkflow.capabilities.reference_roles.map((role: string) =>
                        workflowRoleLabel(role),
                      ),
                    ) || t('workspace.none')
                  : t('workspace.selectWorkflowMappings'),
              })}
            </p>
            <p>
              {t('workspace.mappedParameters', {
                parameters: selectedWorkflow
                  ? formatList(Object.keys(selectedWorkflow.parameters)) || t('workspace.none')
                  : t('workspace.selectWorkflowMappings'),
              })}
            </p>
          </div>
        )}
        <CardAvailabilityNotice
          provider={card.provider}
          modelOverride={card.model_override}
          model={selectedModel}
          modelsLoaded={!!openaiProvider}
          openaiConfigured={openaiProvider?.configured}
          missingWorkflow={
            !!workflowId && !workflows.some((workflow) => workflow.id === workflowId)
          }
        />
        <ParameterWarning
          provider={card.provider}
          schema={schema}
          parameters={parsed}
          onChange={setParameters}
        />
        {card.provider === 'google' && selectedModel && (
          <ImageParameters
            schema={schema}
            parameters={cardParameterValues}
            knownModel
            updateCardParameter={updateCardParameter}
          />
        )}
        {card.provider === 'comfyui' && Object.keys(workflowSchema).length > 0 && (
          <ImageParameters
            schema={workflowSchema}
            parameters={cardParameterValues}
            knownModel
            updateCardParameter={updateCardParameter}
          />
        )}
        <PromptField
          key={card.id || preset}
          sourceId={card.id}
          label={t('workspace.messagePrompt')}
          rows={5}
          value={card.prompt}
          onChange={(prompt) => setCard({...card, prompt})}
        />
        <small className="muted">{t('components.variables.hint')}</small>
        <PromptVariables
          labels={variableLabels([card])}
          prompt={card.prompt}
          values={card.prompt_values}
          change={(prompt_values) => setCard({...card, prompt_values})}
        />
        <label>
          {t('workspace.baseThisOn')}
          <select
            value={card.parent_id || ''}
            onChange={(e) => setCard({...card, parent_id: e.target.value || null})}
          >
            <option value="">{t('workspace.projectReferences')}</option>
            {project?.cards
              .filter((c) => c.id !== card.id)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
          </select>
        </label>
        {friendlySize && sizeDefinition && (
          <>
            <SizeControl
              key={`${card.id}:${selectedModel?.id}`}
              definition={sizeDefinition}
              value={cardParameterValues.size}
              onChange={(value) => updateCardParameter('size', value)}
            />
            <hr className="generation-settings-divider" />
          </>
        )}
        {card.provider === 'openai' && (
          <details
            className="advanced-settings"
            onInvalidCapture={(e) => {
              e.currentTarget.open = true;
            }}
          >
            <summary>
              {t('workspace.otherParameters')} {overrideBadge(otherOverrides)}
            </summary>
            <ImageParameters
              schema={schema}
              parameters={cardParameterValues}
              friendlySize={friendlySize}
              knownModel={!!selectedModel}
              updateCardParameter={updateCardParameter}
            />
          </details>
        )}
        <details
          className="advanced-settings"
          onInvalidCapture={(e) => {
            e.currentTarget.open = true;
          }}
        >
          <summary>
            {t('workspace.advanced')} {overrideBadge(advancedOverrides)}
          </summary>
          <label>
            {t('workspace.additionalParameters')}
            <textarea
              aria-label={t('workspace.additionalParameters')}
              className="code"
              rows={4}
              value={params}
              onChange={(e) => setParams(e.target.value)}
            />
          </label>
          {card.provider === 'comfyui' && (
            <p className="muted">{t('workspace.parameterMappingsHelp')}</p>
          )}
        </details>
      </section>
      <section className="card-settings-group" aria-labelledby="card-other-settings-heading">
        <h3 id="card-other-settings-heading">{t('workspace.cardOtherSettings')}</h3>
        <section
          className="card-export-options-entry"
          aria-labelledby="card-export-options-heading"
        >
          <div className="card-export-options-content">
            <h3 id="card-export-options-heading">{t('workspace.cardExportOptions')}</h3>
            <p className="card-export-options-help">{t('workspace.cardExportSettingsHelp')}</p>
            <p className="card-export-options-summary">
              {t('workspace.cardExportOptionsSummary', {
                format: t(
                  cardExportOptions.format === 'original'
                    ? 'workspace.cardExportOriginalFormat'
                    : `imageExport.${cardExportOptions.format}`,
                ),
                dimensions: cardExportDimensions,
              })}
            </p>
          </div>
          <button type="button" className="secondary" onClick={() => openCardExportOptions(card)}>
            {t('workspace.editExportOptions')}
          </button>
        </section>
      </section>
      <div className="form-actions">
        {card.id && (
          <button type="button" className="danger" onClick={() => onDelete()}>
            <Trash2 size={16} />
            {t(card.linked?.inherited ? 'workspace.variant.hideCard' : 'workspace.delete')}
          </button>
        )}
        <button type="button" disabled={busy} onClick={onCancel}>
          {t('common.cancel')}
        </button>
        <button className="primary" disabled={busy}>
          {t('workspace.saveCard')}
        </button>
      </div>
    </form>
  );
}
