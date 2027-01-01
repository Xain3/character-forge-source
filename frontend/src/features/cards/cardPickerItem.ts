import {file} from '../../shared/api';
import type {CardPickerItem} from '../../shared/CardPicker';
import {imageDefault} from '../../shared/modelChoices';
import type {Card, Project, ProviderInfo, StudioSettings} from '../../workspace/workspaceTypes';
import {cardMainImage} from '../generation/versions';

export function cardPickerItem(
  card: Card,
  workflows: {id: string; name: string}[],
  {providers, settings}: {providers: ProviderInfo[]; settings: Partial<StudioSettings>},
  project?: Partial<Pick<Project, 'runs' | 'assets'>>,
): CardPickerItem {
  const image = project?.runs && cardMainImage(card, project.runs, project.assets);
  const provider = providers.find((item) => item.id === card.provider);
  const model =
    card.provider === 'comfyui'
      ? workflows.find(
          (workflow) => workflow.id === (card.workflow_id || settings.comfyui_workflow),
        )?.name
      : card.model_override || imageDefault(provider, settings);
  return {
    id: card.id,
    title: card.title,
    tags: card.tags,
    model: [provider?.custom ? provider.name : card.provider, model].filter(Boolean).join(' · '),
    thumbnail: image ? file(image) : undefined,
  };
}
