import {PromptVariables} from './PromptVariables';
import {variableLabels} from './promptVariables';
import {useTranslation} from 'react-i18next';
import {formatList, formatNumber} from '../../i18n/i18n';
import {Info, Trash2} from '../../shared/icons';
import {PromptField} from '../../shared/PromptField';
import {SizeControl, supportsSize} from '../../shared/SizeControl';
import {CardModelInfo} from './CardModelInfo';
import {CardAvailabilityNotice} from './CardAvailabilityNotice';
import {
  catalogKey,
  presetKeys,
  parameterEnumKeys,
  parameterDescriptionKeys,
  parameterTypeKeys,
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
  const selectedModel = models.find(
    (model) => model.id === (card?.model_override?.trim() || settings.openai_model || defaultModel),
  );
  const modelDefaultBackend =
    selectedModel && openaiProvider ? 'openai' : card?.provider || 'openai';
  const modelDefaultBackendName =
    providers.find((provider) => provider.id === modelDefaultBackend)?.name ||
    t('workspace.openaiImages');
  const selectedWorkflow = providers
    .find((p) => p.id === 'comfyui')
    ?.workflows?.find((workflow) => workflow.id === card?.workflow_id);
  function presetLabel(value: string) {
    const key = catalogKey(presetKeys, value);
    return key ? t(key) : value;
  }
  function parameterEnumLabel(parameter: string, value: unknown) {
    const label = String(value);
    const values = Object.prototype.hasOwnProperty.call(parameterEnumKeys, parameter)
      ? parameterEnumKeys[parameter]
      : undefined;
    const key = values ? catalogKey(values, label) : undefined;
    return key ? t(key) : label;
  }
  function parameterDescription(value: string) {
    const key = catalogKey(parameterDescriptionKeys, value);
    return key ? t(key) : value;
  }
  function workflowRoleLabel(value: string) {
    const key = catalogKey(workflowRoleKeys, value);
    return key ? t(key) : value;
  }
  function setCardProvider(provider: string) {
    if (!card) return;
    const modelId = card.model_override?.trim() || settings.openai_model || defaultModel;
    const parameters = provider === 'comfyui' ? {} : openaiParameterDefaults(modelId);
    setCard({...card, provider, parameters});
    setParams(JSON.stringify(parameters, null, 2));
  }
  const cardParameterValues = (() => {
    try {
      const parsed: unknown = JSON.parse(params);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : card?.parameters || {};
    } catch {
      return card?.parameters || {};
    }
  })();
  const sizeDefinition = card?.provider === 'openai' ? selectedModel?.parameters.size : undefined;
  const friendlySize =
    supportsSize(sizeDefinition) &&
    (!sizeDefinition?.requires ||
      sizeDefinition.requires.values.includes(
        cardParameterValues[sizeDefinition.requires.parameter],
      ));
  const otherOverrides =
    card?.provider === 'openai'
      ? Object.entries(selectedModel?.parameters || {})
          .filter(
            ([name, definition]) =>
              (name !== 'size' || !friendlySize) &&
              Object.prototype.hasOwnProperty.call(cardParameterValues, name) &&
              cardParameterValues[name] !== definition.default,
          )
          .map(([name]) => `${name}: ${parameterEnumLabel(name, cardParameterValues[name])}`)
      : [];
  const advancedOverrides: string[] = [];
  if (card && card.provider !== modelDefaultBackend)
    advancedOverrides.push(
      t('workspace.overrideBackend', {
        value: providers.find((provider) => provider.id === card.provider)?.name || card.provider,
      }),
    );
  if (card?.provider === 'openai' && card.model_override?.trim())
    advancedOverrides.push(
      t('workspace.overrideModel', {
        value: selectedModel?.alias || selectedModel?.label || card.model_override,
      }),
    );
  if (card?.provider === 'comfyui' && card.workflow_id)
    advancedOverrides.push(
      t('workspace.overrideWorkflow', {
        value:
          selectedWorkflow?.label ||
          workflows.find((workflow) => workflow.id === card.workflow_id)?.name ||
          card.workflow_id,
      }),
    );
  try {
    const parsed: unknown = JSON.parse(params);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    for (const [name, value] of Object.entries(parsed))
      if (
        card &&
        (card.provider !== 'openai' ||
          !Object.prototype.hasOwnProperty.call(selectedModel?.parameters || {}, name))
      )
        advancedOverrides.push(
          `${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
        );
  } catch {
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
  function updateCardParameter(name: string, value: unknown) {
    if (!card) return;
    let parameters: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(params);
      parameters =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? {...(parsed as Record<string, unknown>)}
          : {...card.parameters};
    } catch {
      parameters = {...card.parameters};
    }
    if (value === undefined) delete parameters[name];
    else parameters[name] = value;
    setCard({...card, parameters});
    setParams(JSON.stringify(parameters, null, 2));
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
        {card.provider === 'openai' ? (
          <CardModelInfo model={selectedModel} override={!!card.model_override?.trim()} />
        ) : (
          <div className="settings-info">
            <strong>{selectedWorkflow?.label || t('workspace.comfyuiWorkflow')}</strong>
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
            !!card.workflow_id && !workflows.some((workflow) => workflow.id === card.workflow_id)
          }
        />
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
            <div className="parameter-fields">
              {selectedModel &&
                Object.entries(selectedModel.parameters)
                  .filter(
                    ([parameter, definition]) =>
                      (parameter !== 'size' || !friendlySize) &&
                      (!definition.requires ||
                        definition.requires.values.includes(
                          cardParameterValues[definition.requires.parameter],
                        )),
                  )
                  .map(([parameter, definition]) => {
                    const type = definition.type || 'string';
                    const label = t('workspace.parameterLabel', {
                      parameter,
                      type: parameterTypeKeys[type] ? t(parameterTypeKeys[type]) : type,
                    });
                    const value = cardParameterValues[parameter] ?? definition.default ?? '';
                    const change = (next: unknown) => updateCardParameter(parameter, next);
                    return (
                      <div className="parameter-field" key={parameter}>
                        <span className="parameter-label">
                          {label}
                          {definition.description && (
                            <button
                              type="button"
                              className="parameter-info"
                              aria-label={t('workspace.parameterInformation', {
                                parameter,
                              })}
                              title={parameterDescription(definition.description)}
                            >
                              <Info size={14} />
                            </button>
                          )}
                        </span>
                        {definition.type === 'enum' && Array.isArray(definition.values) ? (
                          <select
                            aria-label={label}
                            value={String(value)}
                            onChange={(e) => change(e.target.value)}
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
                                {parameterEnumLabel(parameter, option)}
                              </option>
                            ))}
                          </select>
                        ) : definition.type === 'boolean' ? (
                          <input
                            aria-label={label}
                            type="checkbox"
                            checked={value === true}
                            onChange={(e) => change(e.target.checked)}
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
                            onChange={(e) => {
                              if (e.target.value === '') change(undefined);
                              else if (definition.type === 'integer')
                                change(Number.parseInt(e.target.value, 10));
                              else if (definition.type === 'number') change(Number(e.target.value));
                              else change(e.target.value);
                            }}
                          />
                        )}
                      </div>
                    );
                  })}
              {(!selectedModel || !Object.keys(selectedModel.parameters).length) && (
                <p className="muted">
                  {t(
                    selectedModel
                      ? 'workspace.noParameterMetadata'
                      : 'workspace.noModelParameterMetadata',
                  )}
                </p>
              )}
            </div>
          </details>
        )}
        {card.provider === 'comfyui' && (
          <label>
            {t('workspace.workflow')}
            <select
              required
              value={card.workflow_id || ''}
              onChange={(e) => setCard({...card, workflow_id: e.target.value})}
            >
              <option value="">{t('workspace.chooseImportedWorkflow')}</option>
              {card.workflow_id && !workflows.some((w) => w.id === card.workflow_id) && (
                <option value={card.workflow_id}>{card.workflow_id}</option>
              )}
              {workflows.map((w) => (
                <option value={w.id} key={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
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
            {t('workspace.backendOverride')}
            <select
              aria-label={t('workspace.backendOverride')}
              value={card.provider === modelDefaultBackend ? '' : card.provider}
              onChange={(e) => setCardProvider(e.target.value || modelDefaultBackend)}
            >
              <option value="">
                {t('workspace.useModelDefault', {backend: modelDefaultBackendName})}
              </option>
              {modelDefaultBackend !== 'openai' && (
                <option value="openai">
                  {t('workspace.openaiBackendOverride', {
                    credential: openaiProvider?.configured ? '' : t('workspace.keyNeeded'),
                  })}
                </option>
              )}
              {modelDefaultBackend !== 'comfyui' && (
                <option value="comfyui">{t('workspace.comfyuiBackendOverride')}</option>
              )}
            </select>
          </label>
          {card.provider === 'openai' && (
            <label>
              {t('workspace.openaiModelOverride')}
              <select
                aria-label={t('workspace.openaiModelOverride')}
                value={card.model_override || ''}
                onChange={(e) => {
                  const model_override = e.target.value || null;
                  const modelId = model_override || settings.openai_model || defaultModel;
                  const parameters = openaiParameterDefaults(modelId);
                  setCard({...card, model_override, parameters});
                  setParams(JSON.stringify(parameters, null, 2));
                }}
              >
                <option value="">
                  {t('workspace.useStudioDefault', {
                    model:
                      models.find((model) => model.id === settings.openai_model)?.alias ||
                      models.find((model) => model.id === settings.openai_model)?.label ||
                      settings.openai_model ||
                      defaultModel,
                  })}
                </option>
                {models
                  .filter(
                    (model) =>
                      model.active !== false ||
                      model.id === card.model_override ||
                      model.id === settings.openai_model ||
                      model.id === defaultModel,
                  )
                  .map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.alias || model.label}
                    </option>
                  ))}
              </select>
            </label>
          )}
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
