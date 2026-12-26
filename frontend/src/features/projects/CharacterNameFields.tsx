import {useTranslation} from 'react-i18next';
import type {CharacterNames} from './characterNames';

export function CharacterNameFields({
  value,
  onChange,
}: {
  value: CharacterNames;
  onChange: (value: CharacterNames) => void;
}) {
  const {t} = useTranslation();
  return (
    <>
      <label>
        {t('workspace.characterName')}
        <input
          autoFocus
          required
          maxLength={120}
          value={value.name}
          onChange={(event) => onChange({...value, name: event.target.value})}
          placeholder={t('workspace.characterNamePlaceholder')}
        />
      </label>
      <label>
        {t('workspace.characterDisplayName')}
        <input
          maxLength={30}
          value={value.display_name ?? ''}
          onChange={(event) => onChange({...value, display_name: event.target.value})}
          placeholder={value.name}
        />
      </label>
    </>
  );
}
