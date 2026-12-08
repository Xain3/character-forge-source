import type {TFunction} from 'i18next';
import {api} from './api';
import {formatList} from './i18n';
import type {Card, Project} from './workspaceTypes';

export async function removeSourceCard(
  project: Project,
  card: Card,
  t: TFunction,
): Promise<boolean> {
  if (!project.linked_children) {
    await api('/cards/' + card.id, 'DELETE');
    return true;
  }
  const preview: {dependents: {name: string}[]; versions: Record<string, string>} = await api(
    '/cards/' + card.id + '/preservation',
  );
  if (
    !window.confirm(
      t('workspace.variant.preserveCardConfirm', {
        name: card.title,
        names: formatList(preview.dependents.map((item) => item.name)),
      }),
    )
  )
    return false;
  await api('/cards/' + card.id + '/preserve-and-remove', 'POST', {
    expected_versions: preview.versions,
    confirmed: true,
  });
  return true;
}
