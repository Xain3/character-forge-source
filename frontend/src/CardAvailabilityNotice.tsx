import React from 'react';
import {useTranslation} from 'react-i18next';

type Props = {
  provider: string;
  modelOverride?: string | null;
  model?: {id: string; label: string; alias?: string; active?: boolean; catalogued?: boolean};
  modelsLoaded?: boolean;
  openaiConfigured?: boolean;
  missingWorkflow?: boolean;
};

export function CardAvailabilityNotice({
  provider,
  modelOverride,
  model,
  modelsLoaded,
  openaiConfigured,
  missingWorkflow,
}: Props) {
  const {t} = useTranslation();
  const override = modelOverride?.trim();
  return (
    <>
      {provider === 'openai' && override && model?.active === false && (
        <p className="card-availability-warning">
          {t('workspace.inactiveCardModel', {model: model.alias || model.label})}
        </p>
      )}
      {provider === 'openai' &&
        override &&
        modelsLoaded &&
        (!model || model.catalogued === false) && (
          <p className="card-availability-warning">
            {t('workspace.unknownCardModel', {model: override})}
          </p>
        )}
      {provider === 'openai' && openaiConfigured === false && (
        <p className="card-availability-warning">{t('workspace.openaiNotConfigured')}</p>
      )}
      {provider === 'comfyui' && missingWorkflow && (
        <p className="card-availability-warning">{t('workspace.missingCardWorkflow')}</p>
      )}
    </>
  );
}
