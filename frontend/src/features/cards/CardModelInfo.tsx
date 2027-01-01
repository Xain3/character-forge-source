import {useContext} from 'react';
import {isCustomProvider, ModelContext} from '../../shared/modelChoices';
import {PricingLink, ImageRequest, RelativeCost} from '../../shared/ImageRequest';
import type {ModelInfo} from '../../workspace/workspaceTypes';
import {SettingHelp} from './SettingHelp';
import {Trans, useTranslation} from 'react-i18next';
import {formatList, formatNumber} from '../../i18n/i18n';

type Model = {
  id: string;
  label: string;
  alias?: string;
  catalogued?: boolean;
  capabilities?: Record<string, unknown>;
  parameters?: ModelInfo['parameters'];
};

export function CardModelInfo({
  model,
  modelId,
  override = false,
  provider,
  parameters,
}: {
  model?: Model;
  modelId?: string;
  override?: boolean;
  provider: string;
  parameters: Record<string, unknown> | null;
}) {
  const {t} = useTranslation();
  const capabilities = model?.capabilities || {};
  const {settings} = useContext(ModelContext);
  const ceiling = capabilities.max_reference_images;
  const maxReferences =
    typeof ceiling === 'number'
      ? Math.min(ceiling, settings.total_reference_limit ?? Infinity)
      : undefined;
  const formats: Record<string, string> = {png: 'png', jpeg: 'jpeg', webp: 'webp'};
  const summary = model?.catalogued
    ? formatList(
        [
          capabilities.text_to_image === true ? t('workspace.textToImage') : null,
          capabilities.image_editing === true ? t('workspace.imageEditing') : null,
          maxReferences !== undefined
            ? t('workspace.referenceImageCount', {
                count: maxReferences,
                number: formatNumber(maxReferences),
              })
            : null,
          Array.isArray(capabilities.output_formats) && capabilities.output_formats.length
            ? t('workspace.formats', {
                formats: formatList(
                  capabilities.output_formats.map((value: unknown) => {
                    const label = String(value);
                    return Object.prototype.hasOwnProperty.call(formats, label)
                      ? t('workspace.parameterEnums.' + formats[label])
                      : label;
                  }),
                ),
              })
            : null,
        ].filter((value): value is string => value !== null),
        {style: 'long', type: 'conjunction'},
      ) || t('workspace.noCapabilities')
    : t('workspace.noModelCapabilities');
  return (
    <>
      <div className="model-help-row">
        <span className="card-model-info">
          <Trans
            t={t}
            i18nKey="workspace.modelLabel"
            components={{
              model: (
                <strong>
                  {model?.alias ||
                    model?.label ||
                    modelId ||
                    t(
                      isCustomProvider(provider)
                        ? 'workspace.modelSelection.unavailable'
                        : 'workspace.openaiModelFallback',
                    )}
                </strong>
              ),
            }}
          />
          {override && <span className="model-override-badge">{t('workspace.override')}</span>}
        </span>
        <SettingHelp label={t('workspace.modelCapabilities')} text={summary} visibleLabel />
      </div>
      {model && (provider === 'google' || (model.parameters?.n && model.parameters?.quality)) ? (
        <div className="image-cost">
          {provider === 'openai' && parameters && (
            <ImageRequest provider={provider} parameters={parameters} />
          )}
          {parameters && (
            <RelativeCost
              provider={provider}
              parameters={parameters}
              schema={model.parameters}
              explain
            />
          )}
          {t(
            provider === 'google'
              ? model.parameters?.image_size
                ? 'workspace.usage.googleCost'
                : 'workspace.usage.fixed'
              : 'workspace.usage.openaiCost',
          )}{' '}
          <PricingLink provider={provider} />
        </div>
      ) : null}
    </>
  );
}
