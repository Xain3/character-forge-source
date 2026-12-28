import type {TFunction} from 'i18next';
import {api} from '../../shared/api';
import {formatList} from '../../i18n/i18n';
import type {Card, Project} from '../../workspace/workspaceTypes';
import type {MarkedCharacter} from '../projects/CharacterMarker';

export type CardPreservationPreview = {
  dependents: MarkedCharacter[];
  versions: Record<string, string>;
  branches: {
    id: string;
    name: string;
    visible: boolean;
    blockers: {
      id: string;
      name: string;
      reasons: ('local_changes' | 'active_connections' | 'archived_connections')[];
    }[];
  }[];
};
export type ReviewCardRemoval = (card: Card, preview: CardPreservationPreview) => Promise<boolean>;
export type CardRemovalChoice = 'preserve' | 'remove' | 'remove_preserving';

export async function removeSourceCard(
  project: Project,
  card: Card,
  t: TFunction,
  review?: ReviewCardRemoval,
): Promise<boolean> {
  if (!project.linked_children) {
    await api('/projects/' + project.id + '/cards/' + card.id, 'DELETE');
    return true;
  }
  const preview: CardPreservationPreview = await api(
    '/projects/' + project.id + '/cards/' + card.id + '/preservation',
  );
  if (review) return review(card, preview);
  if (
    !window.confirm(
      t('workspace.variant.preserveCardConfirm', {
        name: card.title,
        names: formatList(preview.dependents.map((item) => item.name)),
      }),
    )
  )
    return false;
  await api('/projects/' + project.id + '/cards/' + card.id + '/preserve-and-remove', 'POST', {
    expected_versions: preview.versions,
    confirmed: true,
  });
  return true;
}
