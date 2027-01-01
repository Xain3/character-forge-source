import {useTranslation} from 'react-i18next';
import type {ProviderSettings} from './types';

// Text, generation and editing are configured separately; describe each gap before submission.
export function Capabilities({settings}: {settings: ProviderSettings}) {
  const {t} = useTranslation();
  const text = settings.text_model.trim();
  const generation = settings.generation_model.trim();
  const editing = settings.editing_model.trim();
  return (
    <ul className="capabilities">
      <li>
        {text
          ? t('providerSetup.capabilities.text', {model: text})
          : t('providerSetup.capabilities.textMissing')}
      </li>
      {text && (
        <li>
          {settings.text_image_input
            ? t('providerSetup.capabilities.textImages')
            : t('providerSetup.capabilities.textNoImages')}
        </li>
      )}
      <li>
        {generation
          ? t('providerSetup.capabilities.generation', {model: generation})
          : t('providerSetup.capabilities.generationMissing')}
      </li>
      <li>
        {editing
          ? t('providerSetup.capabilities.editing', {model: editing})
          : t('providerSetup.capabilities.editingMissing')}
      </li>
    </ul>
  );
}
