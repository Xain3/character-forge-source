import {useTranslation} from 'react-i18next';
import type {ProviderSettings, Verification} from './types';

// Text, generation and editing are configured separately; describe each gap before submission.
export function Capabilities({
  settings,
  verification,
}: {
  settings: ProviderSettings;
  verification?: Verification;
}) {
  const {t} = useTranslation();
  function status(operation: keyof Verification) {
    if (!verification) return null;
    const value = verification[operation] ?? 'unchecked';
    return (
      <span className={value === 'unsupported' ? 'setup-warning' : 'muted'}>
        {' '}
        {t('providerSetup.' + value)}
      </span>
    );
  }
  const text = settings.text_model.trim();
  const generation = settings.generation_model.trim();
  const editing = settings.editing_model.trim();
  return (
    <ul className="capabilities">
      <li>
        {text
          ? t('providerSetup.capabilities.text', {model: text})
          : t('providerSetup.capabilities.textMissing')}
        {text && status('text_output')}
      </li>
      {text && (
        <li>
          {settings.text_image_input
            ? t('providerSetup.capabilities.textImages')
            : t('providerSetup.capabilities.textNoImages')}
          {settings.text_image_input && status('text_with_image_input')}
        </li>
      )}
      <li>
        {generation
          ? t('providerSetup.capabilities.generation', {model: generation})
          : t('providerSetup.capabilities.generationMissing')}
        {generation && status('image_generation')}
      </li>
      <li>
        {editing
          ? t('providerSetup.capabilities.editing', {model: editing})
          : t('providerSetup.capabilities.editingMissing')}
        {editing && status('image_editing')}
      </li>
    </ul>
  );
}
