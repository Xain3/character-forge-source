import React from 'react';
import {Info} from '../../shared/icons';
import {Trans, useTranslation} from 'react-i18next';
import {formatList, formatNumber} from '../../i18n/i18n';

type Model = {
  id: string;
  label: string;
  alias?: string;
  catalogued?: boolean;
  capabilities?: Record<string, unknown>;
};

export function CardModelInfo({
  model,
  modelId,
  override = false,
}: {
  model?: Model;
  modelId?: string;
  override?: boolean;
}) {
  const {t} = useTranslation();
  const capabilities = model?.capabilities || {};
  const formats: Record<string, string> = {png: 'png', jpeg: 'jpeg', webp: 'webp'};
  const summary = model?.catalogued
    ? formatList(
        [
          capabilities.text_to_image === true ? t('workspace.textToImage') : null,
          capabilities.image_editing === true ? t('workspace.imageEditing') : null,
          typeof capabilities.max_reference_images === 'number'
            ? t('workspace.referenceImageCount', {
                count: capabilities.max_reference_images,
                number: formatNumber(capabilities.max_reference_images),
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
        {style: 'narrow', type: 'unit'},
      ) || t('workspace.noCapabilities')
    : t('workspace.noModelCapabilities');
  return (
    <div className="card-model-info">
      <span>
        <Trans
          t={t}
          i18nKey="workspace.modelLabel"
          components={{
            model: (
              <strong>
                {model?.alias || model?.label || modelId || t('workspace.openaiModelFallback')}
              </strong>
            ),
          }}
        />
        {override && <span className="model-override-badge">{t('workspace.override')}</span>}
      </span>
      <button
        type="button"
        className="model-capability-info"
        aria-label={t('workspace.modelCapabilities')}
        title={summary}
      >
        <Info size={15} />
      </button>
    </div>
  );
}
