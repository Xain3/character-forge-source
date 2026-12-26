import {useTranslation} from 'react-i18next';
import {formatList} from '../../i18n/i18n';
import {PromptField} from '../../shared/PromptField';
import type {Project, ProjectField} from '../../workspace/workspaceTypes';

type Props = {
  project: Project;
  onChange: (id: string, field: ProjectField, value: string) => void;
  onSave: (project: Project, field: ProjectField) => void;
};

export function ProfileSummary({
  project,
  includeInstructions = false,
}: {
  project: Pick<Project, ProjectField>;
  includeInstructions?: boolean;
}) {
  const {t} = useTranslation();
  const fields: ProjectField[] = ['description', 'personality'];
  if (includeInstructions) fields.push('instructions');
  const filled = fields.filter((field) => project[field]?.trim());
  if (!filled.length) return null;
  return (
    <span className="profile-summary">
      {formatList(filled.map((field) => t('workspace.profile.' + field)))}
    </span>
  );
}

export function CharacterProfile({project, onChange, onSave}: Props) {
  const {t} = useTranslation();
  function editor(field: ProjectField) {
    return (
      <PromptField
        key={`${project.id}:${field}`}
        kind={field === 'instructions' ? 'shared' : field}
        sourceId={field}
        label={t(`workspace.profile.${field}`)}
        value={project[field] ?? ''}
        onChange={(value) => onChange(project.id, field, value)}
        onBlur={() => onSave(project, field)}
        onCommit={(value) => onSave({...project, [field]: value}, field)}
        placeholder={t(`workspace.profile.${field}Placeholder`)}
      />
    );
  }
  return (
    <div className="character-profile">
      <details>
        <summary>
          {t('workspace.profile.title')}
          <span>{t('workspace.profile.help')}</span>
          <ProfileSummary project={project} />
        </summary>
        {editor('description')}
        {editor('personality')}
      </details>
      {editor('instructions')}
      <p>{t('workspace.sharedInstructionsHelp')}</p>
    </div>
  );
}
