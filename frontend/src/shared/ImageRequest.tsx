import {useTranslation} from 'react-i18next';
import i18n, {formatNumber} from '../i18n/i18n';
import {imageCost, type CostInputs} from './imageCost';
import {parameterEnumLabel} from '../workspace/workspaceCatalog';

export function PricingLink({provider}: {provider: string}) {
  const {t} = useTranslation(undefined, {i18n});
  if (provider !== 'google' && provider !== 'openai') return null;
  const google = provider === 'google';
  return (
    <a
      className="provider-pricing"
      target="_blank"
      rel="noopener noreferrer"
      href={
        google ? 'https://ai.google.dev/gemini-api/docs/pricing' : 'https://openai.com/api/pricing/'
      }
    >
      {t(google ? 'workspace.usage.google' : 'workspace.usage.openai')}
    </a>
  );
}

export function ImageRequest({provider, parameters = {}, schema}: CostInputs) {
  const {t} = useTranslation(undefined, {i18n});
  const parts: string[] = [];
  if (provider === 'google') {
    // Only Google fills in missing catalogue defaults when freezing a run.
    const size = parameters.image_size ?? schema?.image_size?.default;
    const ratio = parameters.aspect_ratio ?? schema?.aspect_ratio?.default;
    if (typeof size === 'string') parts.push(size);
    if (typeof ratio === 'string')
      parts.push(ratio === 'auto' ? t('workspace.usage.autoRatio') : ratio);
  } else if (provider === 'openai') {
    const {n, size, quality} = parameters;
    if (typeof n === 'number')
      parts.push(t('workspace.usage.images', {count: n, number: formatNumber(n)}));
    if (typeof size === 'string')
      parts.push(size === 'auto' ? t('workspace.usage.autoSize') : size);
    if (typeof quality === 'string')
      parts.push(t('workspace.usage.quality', {value: parameterEnumLabel(t, 'quality', quality)}));
  } else if (provider === 'comfyui') {
    // Declared workflow defaults describe the graph values used when a card sets none.
    const [n, width, height, steps] = ['n', 'width', 'height', 'steps'].map(
      (name) => parameters[name] ?? schema?.[name]?.default,
    );
    if (typeof n === 'number')
      parts.push(t('workspace.usage.images', {count: n, number: formatNumber(n)}));
    if (typeof width === 'number' && typeof height === 'number') parts.push(`${width}x${height}`);
    if (typeof steps === 'number')
      parts.push(t('workspace.usage.steps', {count: steps, number: formatNumber(steps)}));
  }
  return parts.length ? <span className="image-request">{parts.join(' · ')}</span> : null;
}

export function RelativeCost({explain = false, ...inputs}: CostInputs & {explain?: boolean}) {
  const {t} = useTranslation(undefined, {i18n});
  const band = imageCost(inputs);
  if (!band || band === 'fixed') return null;
  const variable = band === 'variable' || band === 'variableBatch';
  return (
    <span className="relative-cost" aria-live={explain ? 'polite' : undefined} aria-atomic="true">
      <strong>{t('workspace.usage.' + band)}</strong>
      {explain && !variable && (
        <span>
          {t(
            inputs.provider === 'google'
              ? 'workspace.usage.googleBasis'
              : 'workspace.usage.openaiBasis',
          )}
        </span>
      )}
    </span>
  );
}

export function RequestCost({provider}: {provider: string}) {
  const {t} = useTranslation(undefined, {i18n});
  if (provider !== 'google' && provider !== 'openai') return null;
  return (
    <p className="request-cost">
      {t('workspace.usage.charge')} <PricingLink provider={provider} />
    </p>
  );
}
