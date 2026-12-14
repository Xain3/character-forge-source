import {useTranslation} from 'react-i18next';
import type {Project, ProjectField} from '../../workspace/workspaceTypes';

type Props = {
  project: Project;
  onChange: (id: string, field: ProjectField, value: string) => void;
  onSave: (project: Project, field: ProjectField) => void;
};

export function CharacterProfile({project, onChange, onSave}: Props) {
  const {t} = useTranslation();
  function editor(field: ProjectField) {
    return (
      <label>
        {t(`workspace.profile.${field}`)}
        <textarea
          value={project[field] ?? ''}
          onChange={(event) => onChange(project.id, field, event.target.value)}
          onBlur={() => onSave(project, field)}
          placeholder={t(`workspace.profile.${field}Placeholder`)}
        />
      </label>
    );
  }
  return (
    <div className="shared character-profile">
      <details>
        <summary>
          {t('workspace.profile.title')}
          <span>{t('workspace.profile.help')}</span>
        </summary>
        {editor('description')}
        {editor('personality')}
      </details>
      {editor('instructions')}
      <p>{t('workspace.sharedInstructionsHelp')}</p>
    </div>
  );
}
