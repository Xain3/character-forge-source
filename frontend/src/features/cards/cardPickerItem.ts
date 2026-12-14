import {file} from '../../shared/api';
import type {CardPickerItem} from '../../shared/CardPicker';
import type {Card, Project} from '../../workspace/workspaceTypes';
import {cardMainImage} from '../generation/versions';

export function cardPickerItem(
  card: Card,
  workflows: {id: string; name: string}[],
  defaultModel?: string,
  project?: Partial<Pick<Project, 'runs' | 'assets'>>,
): CardPickerItem {
  const image = project?.runs && cardMainImage(card, project.runs, project.assets);
  const model =
    card.provider === 'comfyui'
      ? workflows.find((workflow) => workflow.id === card.workflow_id)?.name
      : card.model_override || defaultModel;
  return {
    id: card.id,
    title: card.title,
    tags: card.tags,
    model: [card.provider, model].filter(Boolean).join(' · '),
    thumbnail: image ? file(image) : undefined,
  };
}
