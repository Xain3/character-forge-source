import {useContext, useRef} from 'react';
import {PricingLink} from '../../shared/ImageRequest';
import {ModelContext} from '../../shared/modelChoices';
import {useTranslation} from 'react-i18next';
import {CustomProviderOptions} from '../../shared/CustomProviderOptions';
import {WritingModelSelect} from '../../shared/WritingModelSelect';
import {Plus} from '../../shared/icons';
import {PromptField} from '../../shared/PromptField';
import {LanguageSettings} from './LanguageSettings';
import {ThemeSettings} from './ThemeSettings';
import type {ImageExportOptions} from '../assets/imageExport';
import type {
  ModelInfo,
  ProviderInfo,
  StudioSettings,
  Workflow,
} from '../../workspace/workspaceTypes';
import {startupPage} from '../../workspace/workspaceStartup';

type Props = {
  settingsDraft: StudioSettings;
  setSettingsDraft: (settings: StudioSettings) => void;
  setError: (error: unknown) => void;
  defaultModel: string;
  catalogModels: ModelInfo[];
  providers: ProviderInfo[];
  workflows: Workflow[];
  busy: boolean;
  onSave: () => void;
  onOpen: (modal: 'models' | 'presets' | 'workflow') => void;
  onValidateWorkflow: (id: string) => void;
};

export function StudioSettingsForm({
  settingsDraft,
  setSettingsDraft,
  setError,
  defaultModel,
  catalogModels,
  providers,
  workflows,
  busy,
  onSave,
  onOpen,
  onValidateWorkflow,
}: Props) {
  const {t} = useTranslation();
  const {developerMode} = useContext(ModelContext);
  const google = providers.find((p) => p.id === 'google');
  const unavailableGoogle =
    !!settingsDraft.google_model &&
    !google?.models?.some((m) => m.id === settingsDraft.google_model && m.active !== false);
  const models = useRef<HTMLHeadingElement>(null);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!unavailableGoogle) onSave();
      }}
    >
      <button
        type="button"
        className="studio-model-jump secondary"
        onClick={() => {
          models.current?.focus();
          models.current?.scrollIntoView({block: 'start'});
        }}
      >
        {t('workspace.modelSelection.jump')}
      </button>
      <div className="studio-settings-grid">
        <div className="studio-settings-column">
          <LanguageSettings onError={setError} />
          <ThemeSettings />
          <section className="settings-info">
            <label>
              {t('workspace.onStartup')}
              <select
                value={startupPage(settingsDraft)}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value === 'home' || value === 'last_opened' || value === 'last_edited')
                    setSettingsDraft({
                      ...settingsDraft,
                      startup_page: value,
                      open_character_on_startup: value !== 'home',
                    });
                }}
              >
                <option value="last_opened">{t('workspace.lastOpened')}</option>
                <option value="last_edited">{t('workspace.lastEdited')}</option>
                <option value="home">{t('workspace.homePage')}</option>
              </select>
            </label>
            <label>
              {t('workspace.defaultExportFormat')}
              <select
                value={settingsDraft.default_export_format || 'original'}
                onChange={(e) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    default_export_format: e.target.value as ImageExportOptions['format'],
                  })
                }
              >
                <option value="original">{t('workspace.originalExportFormat')}</option>
                <option value="png">{t('imageExport.png')}</option>
                <option value="jpeg">{t('imageExport.jpeg')}</option>
                <option value="webp">{t('imageExport.webp')}</option>
              </select>
            </label>
            <label>
              {t('workspace.sidebarOrder')}
              <select
                value={settingsDraft.sidebar_order ?? 'hybrid'}
                onChange={(e) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    sidebar_order: e.target.value as StudioSettings['sidebar_order'],
                  })
                }
              >
                <option value="images_first">{t('workspace.imagesFirst')}</option>
                <option value="instructions_first">{t('workspace.instructionsFirst')}</option>
                <option value="hybrid">{t('workspace.hybridOrder')}</option>
              </select>
            </label>
            <label>
              {t('workspace.templateCountPlacement')}
              <select
                value={settingsDraft.template_count_placement || 'right'}
                onChange={(e) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    template_count_placement: e.target.value as 'right' | 'below',
                  })
                }
              >
                <option value="right">{t('workspace.templateCountRight')}</option>
                <option value="below">{t('workspace.templateCountBelow')}</option>
              </select>
            </label>
            <PromptField
              kind="shared"
              label={t('workspace.applicationInstructions')}
              rows={5}
              value={settingsDraft.instructions}
              onChange={(instructions) => setSettingsDraft({...settingsDraft, instructions})}
            />
          </section>
        </div>
        <div className="studio-settings-column">
          <section className="settings-info studio-models">
            <h3 ref={models} tabIndex={-1}>
              {t('workspace.modelSelection.models')}
            </h3>
            <p className="muted">{t('workspace.modelSelection.status')}</p>
            <WritingModelSelect
              providers={providers}
              value={settingsDraft.prompt_target}
              onChange={(prompt_target) => setSettingsDraft({...settingsDraft, prompt_target})}
            />
            <label>
              {t('workspace.modelSelection.newProvider')}
              <select
                value={settingsDraft.new_card_provider || 'openai'}
                onChange={(e) =>
                  setSettingsDraft({...settingsDraft, new_card_provider: e.target.value})
                }
              >
                <option value="openai">{t('workspace.openaiImages')}</option>
                {google && <option value="google">{t('workspace.googleImages')}</option>}
                <option value="comfyui">{t('workspace.comfyui')}</option>
                <CustomProviderOptions
                  providers={providers}
                  current={settingsDraft.new_card_provider}
                />
              </select>
            </label>
            <p className="muted">
              {t('workspace.modelSelection.newOnly')} {t('workspace.usage.defaults')}
            </p>
            <strong>{t('workspace.openaiImages')}</strong>
            <label>
              {t('workspace.defaultOpenaiModel')}
              <select
                required={!!defaultModel}
                value={settingsDraft.openai_model || defaultModel}
                onChange={(e) => setSettingsDraft({...settingsDraft, openai_model: e.target.value})}
              >
                {!defaultModel && <option value="">{t('workspace.noOpenaiDefault')}</option>}
                {catalogModels
                  .filter((model) => model.active !== false)
                  .map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.alias || model.label}
                    </option>
                  ))}
              </select>
            </label>
            {settingsDraft.openai_model && (
              <button
                type="button"
                onClick={() => setSettingsDraft({...settingsDraft, openai_model: null})}
              >
                {t('workspace.modelSelection.reset')}
              </button>
            )}
            <p>
              {t('workspace.defaultModelHelp')} <PricingLink provider="openai" />
            </p>
            <p>
              {t(
                providers.find((p) => p.id === 'openai')?.configured
                  ? 'workspace.apiKeyConfigured'
                  : 'workspace.credentialsDeferred',
              )}
            </p>
            <p>{t('workspace.apiKeysHelp')}</p>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => onOpen('models')}
            >
              {t('workspace.manageModels')}
            </button>
            {(google || unavailableGoogle) && (
              <>
                <strong>{t('workspace.googleImages')}</strong>
                <label>
                  {t('workspace.googleDefault')}
                  <select
                    value={settingsDraft.google_model || ''}
                    onChange={(e) =>
                      setSettingsDraft({...settingsDraft, google_model: e.target.value || null})
                    }
                  >
                    <option value="">
                      {t('workspace.modelSelection.server', {
                        model:
                          google?.models?.find((m) => m.id === google?.default_model)?.label ||
                          t('workspace.modelSelection.unavailable'),
                      })}
                    </option>
                    {unavailableGoogle && (
                      <option disabled value={settingsDraft.google_model || ''}>
                        {settingsDraft.google_model} — {t('workspace.modelSelection.unavailable')}
                      </option>
                    )}
                    {google?.models
                      ?.filter((m) => m.active !== false)
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.alias || m.label}
                        </option>
                      ))}
                  </select>
                </label>
                <p>
                  {t(google?.configured ? 'workspace.apiKeyConfigured' : 'workspace.googleSetup')}{' '}
                  <PricingLink provider="google" />
                </p>
              </>
            )}
            {developerMode && (
              <details>
                <summary>{t('workspace.modelSelection.diagnostics')}</summary>
                {providers.map((provider) => (
                  <div key={provider.id}>
                    <strong>{provider.name}</strong> <code>{provider.id}</code>
                    <ul>
                      {Object.entries(provider.operations || {}).map(([operation, status]) => (
                        <li key={operation}>
                          <code>{operation}</code> ·{' '}
                          {status.reason ||
                            t(
                              status.available
                                ? 'workspace.modelSelection.available'
                                : 'workspace.modelSelection.unavailable',
                            )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </details>
            )}
          </section>
          <section className="settings-info">
            <h3>{t('providerSetup.settings.heading')}</h3>
            <p>{t('providerSetup.settings.help')}</p>
            <a className="button secondary" href="/provider-setup.html">
              {t('providerSetup.settings.open')}
            </a>
          </section>
          <section className="settings-info">
            <h3>{t('components.primitivePresets.heading')}</h3>
            <p>{t('components.primitivePresets.explanation')}</p>
            <button type="button" className="secondary" onClick={() => onOpen('presets')}>
              {t('components.primitivePresets.heading')}
            </button>
          </section>
          <section className="settings-info">
            <h3>{t('workspace.comfyuiWorkflows')}</h3>
            <label>
              {t('workspace.comfyuiServerUrl')}
              <input
                value={settingsDraft.comfyui_url}
                onChange={(e) => setSettingsDraft({...settingsDraft, comfyui_url: e.target.value})}
              />
            </label>
            <label>
              {t('workspace.modelSelection.workflow')}
              <select
                value={settingsDraft.comfyui_workflow || ''}
                onChange={(e) =>
                  setSettingsDraft({...settingsDraft, comfyui_workflow: e.target.value || null})
                }
              >
                <option value="">{t('workspace.modelSelection.perCard')}</option>
                {settingsDraft.comfyui_workflow &&
                  !workflows.some((w) => w.id === settingsDraft.comfyui_workflow) && (
                    <option disabled value={settingsDraft.comfyui_workflow}>
                      {t('workspace.modelSelection.missing', {
                        model: settingsDraft.comfyui_workflow,
                      })}
                    </option>
                  )}
                {workflows.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
            {(!settingsDraft.comfyui_url || !workflows.length) && (
              <p className="muted">{t('workspace.modelSelection.workflowSetup')}</p>
            )}
            {workflows.map((w) => (
              <div className="workflow-row" key={w.id}>
                <span>{w.name}</span>
                <button type="button" onClick={() => onValidateWorkflow(w.id)}>
                  {t('workspace.validateConnection')}
                </button>
              </div>
            ))}
            <button type="button" className="secondary" onClick={() => onOpen('workflow')}>
              <Plus size={16} />
              {t('workspace.importMapWorkflow')}
            </button>
          </section>
        </div>
      </div>
      <div className="studio-settings-actions">
        <button className="primary" disabled={busy || unavailableGoogle}>
          {t('workspace.saveSettings')}
        </button>
      </div>
    </form>
  );
}
