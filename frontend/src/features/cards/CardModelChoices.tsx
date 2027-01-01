import {useContext} from 'react';
import {useTranslation} from 'react-i18next';
import {ModelContext} from '../../shared/modelChoices';
import type {Card} from '../../workspace/workspaceTypes';
import type {CardSettingsContext} from './SavedCardSettings';

type Props = {
  card: Pick<Card, 'provider' | 'model_override' | 'workflow_id'>;
  context?: Pick<CardSettingsContext, 'models' | 'defaultModel' | 'workflows' | 'defaultWorkflow'>;
  disabled?: boolean;
  onProvider: (provider: string) => void;
  onModel: (model: string | null) => void;
  onWorkflow: (workflow: string | null) => void;
};

export function CardModelChoices({
  card,
  context,
  disabled,
  onProvider,
  onModel,
  onWorkflow,
}: Props) {
  const {t} = useTranslation();
  const {developerMode, providers} = useContext(ModelContext);
  const workflow = card.provider === 'comfyui';
  const current = workflow ? card.workflow_id : card.model_override;
  const inherited = workflow ? context?.defaultWorkflow : context?.defaultModel;
  const options = workflow
    ? (context?.workflows || []).map((w) => ({id: w.id, name: w.name}))
    : (context?.models || [])
        .filter((model) => model.active !== false || model.id === current)
        .map((m) => ({id: m.id, name: m.alias || m.label}));
  const fallback = options.find((o) => o.id === inherited);
  const target = providers.find((p) => p.id === card.provider);
  const selectedId = current || inherited;
  const selected = (workflow ? target?.workflows : target?.models)?.find(
    (m) => m.id === selectedId,
  );
  return (
    <>
      <div className="card-model-choices">
        <label>
          {t('components.layouts.provider')}
          <select
            value={card.provider}
            disabled={disabled}
            onChange={(e) => onProvider(e.target.value)}
          >
            <option value="openai">{t('workspace.openaiImages')}</option>
            {providers.some((p) => p.id === 'google') && (
              <option value="google">{t('workspace.googleImages')}</option>
            )}
            <option value="comfyui">{t('workspace.comfyui')}</option>
          </select>
        </label>
        <label>
          {t(
            workflow
              ? 'workspace.workflow'
              : card.provider === 'google'
                ? 'workspace.googleOverride'
                : 'workspace.openaiModelOverride',
          )}
          <select
            value={current || ''}
            required={workflow && !fallback}
            disabled={disabled}
            onChange={(e) => (workflow ? onWorkflow : onModel)(e.target.value || null)}
          >
            <option value="">
              {fallback
                ? t('workspace.useStudioDefault', {model: fallback.name})
                : t(
                    workflow
                      ? 'workspace.chooseImportedWorkflow'
                      : 'components.layouts.defaultModel',
                  )}
            </option>
            {current && !options.some((o) => o.id === current) && (
              <option value={current}>{current}</option>
            )}
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {card.provider !== 'comfyui' && (
        <p className="model-reset-hint">{t('workspace.usage.reset')}</p>
      )}
      {card.provider === 'google' && !target?.configured && (
        <p className="card-availability-warning">{t('workspace.googleSetup')}</p>
      )}
      {card.provider === 'google' && !selected && (
        <p className="card-availability-warning">{t('workspace.modelSelection.replace')}</p>
      )}
      {selected?.status === 'retiring' && (
        <p className="card-availability-warning">{t('workspace.modelSelection.retiring')}</p>
      )}
      {developerMode && selectedId && (
        <code>
          {card.provider} / {selectedId}
        </code>
      )}
    </>
  );
}
