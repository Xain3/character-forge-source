import type {TFunction} from 'i18next';
import {api, file} from '../shared/api';
import {formatNumber} from '../i18n/i18n';
import {cardMainImage} from '../features/generation/versions';
import type {SavedCopy} from '../features/cards/savedCards';
import type {Project} from './workspaceTypes';
import {isClearedHistoryRun} from '../features/generation/historyVisibility';
import type {WorkspaceSearchItem, WorkspaceSection} from './WorkspaceSearch';

export function workspaceSearchResults({
  searchAll,
  hasSearchQuery,
  project,
  searchLibraries,
  statusLabel,
  imageSearchTags,
  t,
}: {
  searchAll: boolean;
  hasSearchQuery: boolean;
  project: Project | null;
  searchLibraries: {
    templates: {id: string; name: string; builtin: boolean; card_count: number}[];
    saved: SavedCopy[];
  };
  statusLabel: (status: string) => string;
  imageSearchTags: {id: string; name: string}[];
  t: TFunction;
}): Record<WorkspaceSection, WorkspaceSearchItem[]> {
  return searchAll && hasSearchQuery
    ? {
        board: (project?.cards || []).map((item) => {
          const imageId = cardMainImage(item, project?.runs || [], project?.assets || []);
          return {
            id: item.id,
            name: item.title,
            tags: item.tags,
            preview: {
              description: item.prompt,
              metadata: item.provider,
              imageUrl: imageId ? file(imageId) : undefined,
            },
          };
        }),
        templates: searchLibraries.templates.map((item) => ({
          id: item.id,
          name: item.builtin && item.id === 'basic' ? t('components.layouts.basic') : item.name,
          preview: {
            metadata: t('workspace.search.templateCardCount', {
              count: item.card_count,
              number: formatNumber(item.card_count),
            }),
          },
          loadPreview: async () => {
            const detail: {cards?: {title?: string; prompt?: string}[]} = await api(
              '/card-templates/' + encodeURIComponent(item.id),
            );
            const cards = Array.isArray(detail?.cards) ? detail.cards : [];
            const firstCard = cards[0];
            return {
              metadata: t('workspace.search.templateCardCount', {
                count: cards.length,
                number: formatNumber(cards.length),
              }),
              description: firstCard
                ? [firstCard.title, firstCard.prompt].filter(Boolean).join(': ')
                : t('workspace.search.emptyTemplate'),
            };
          },
        })),
        'saved-cards': searchLibraries.saved.map((item) => ({
          id: item.id,
          name: item.title,
          tags: item.tags,
          preview: {description: item.prompt, metadata: item.provider},
        })),
        gallery: (project?.assets || [])
          .filter((item) => ['output', 'finished', 'source'].includes(item.role))
          .map((item) => ({
            id: item.id,
            name: item.name,
            tagsKnown: (item.image_tag_ids || []).every((id) =>
              imageSearchTags.some((tag) => tag.id === id),
            ),
            tags: imageSearchTags
              .filter((tag) => item.image_tag_ids?.includes(tag.id))
              .map((tag) => tag.name),
            preview: {imageUrl: file(item.id), metadata: item.role},
          })),
        history: (project?.runs || [])
          .filter((item) => !isClearedHistoryRun(item, project?.cleared_run_ids || []))
          .map((item) => {
            const imageId = item.selected || item.outputs[0];
            return {
              id: item.id,
              name: item.title,
              preview: {
                description: item.message,
                metadata: statusLabel(item.status),
                imageUrl:
                  imageId && project?.assets.some((asset) => asset.id === imageId)
                    ? file(imageId)
                    : undefined,
              },
            };
          }),
      }
    : {board: [], templates: [], 'saved-cards': [], gallery: [], history: []};
}
