import {useEffect, useRef, useState} from 'react';
import type {SavedCopy} from '../features/cards/savedCards';
import {api} from '../shared/api';

type Status = 'loading' | 'ready' | 'error';
type Libraries = {
  templates: {id: string; name: string; builtin: boolean; card_count: number}[];
  saved: SavedCopy[];
  archivedTags: string[];
};
type SavedEntry = {id: string; archived?: boolean; card: SavedCopy};
const emptyLibraries: Libraries = {templates: [], saved: [], archivedTags: []};

function validCards(value: unknown): value is SavedEntry[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        item &&
        typeof item.id === 'string' &&
        item.card &&
        typeof item.card.title === 'string' &&
        (item.card.tags == null ||
          (Array.isArray(item.card.tags) &&
            item.card.tags.every((tag: unknown) => typeof tag === 'string'))),
    )
  );
}

export function useWorkspaceCatalogs({
  projectId,
  needsImageSearchTags,
  searchAll,
  filterPanelOpen,
  tab,
}: {
  projectId?: string;
  needsImageSearchTags: boolean;
  searchAll: boolean;
  filterPanelOpen: boolean;
  tab: string;
}) {
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [imageTagRevision, setImageTagRevision] = useState(0);
  const imageCatalogProject = useRef<string | undefined>(undefined);
  const libraryCatalogProject = useRef<string | undefined>(undefined);
  const [imageSearchTags, setImageSearchTags] = useState<{id: string; name: string}[]>([]);
  const [imageSearchTagsStatus, setImageSearchTagsStatus] = useState<Status>('ready');
  const [searchLibraries, setSearchLibraries] = useState<Libraries>(emptyLibraries);
  const [searchLibraryStatus, setSearchLibraryStatus] = useState<Status>('loading');
  const includeArchived = filterPanelOpen || tab === 'saved-cards';
  const needsLibraries = includeArchived || searchAll;

  useEffect(() => {
    if (!projectId || !needsImageSearchTags) return;
    let active = true;
    if (imageCatalogProject.current !== projectId) {
      setImageSearchTags([]);
      setImageSearchTagsStatus('loading');
      imageCatalogProject.current = projectId;
    }
    void api('/image-tags')
      .then((tags) => {
        if (
          !Array.isArray(tags) ||
          !tags.every((tag) => tag && typeof tag.id === 'string' && typeof tag.name === 'string')
        )
          throw new Error('Invalid image tags');
        if (active) {
          setImageSearchTags(tags);
          setImageSearchTagsStatus('ready');
        }
      })
      .catch(() => {
        if (active) {
          setImageSearchTags([]);
          setImageSearchTagsStatus('error');
        }
      });
    return () => {
      active = false;
    };
  }, [projectId, catalogRevision, needsImageSearchTags, imageTagRevision]);

  useEffect(() => {
    if (!projectId || !needsLibraries) return;
    let active = true;
    if (libraryCatalogProject.current !== projectId) {
      setSearchLibraryStatus('loading');
      setSearchLibraries(emptyLibraries);
      libraryCatalogProject.current = projectId;
    }
    void Promise.allSettled([
      api('/card-templates'),
      api(includeArchived ? '/saved-cards?include_archived=true' : '/saved-cards'),
    ]).then(([templates, saved]) => {
      if (!active) return;
      const validTemplates =
        templates.status === 'fulfilled' &&
        Array.isArray(templates.value) &&
        templates.value.every(
          (item) => item && typeof item.id === 'string' && typeof item.name === 'string',
        );
      const entries: SavedEntry[] | null =
        saved.status === 'fulfilled' && validCards(saved.value) ? saved.value : null;
      setSearchLibraries({
        templates: validTemplates ? templates.value : [],
        saved: (entries || [])
          .filter((item) => !item.archived)
          .map((item) => ({...item.card, id: item.id})),
        archivedTags:
          includeArchived && entries ? entries.flatMap((item) => item.card.tags || []) : [],
      });
      setSearchLibraryStatus(validTemplates && entries ? 'ready' : 'error');
    });
    return () => {
      active = false;
    };
  }, [projectId, catalogRevision, needsLibraries, includeArchived]);

  return {
    imageTagRevision,
    imageSearchTags,
    imageSearchTagsStatus,
    searchLibraries,
    searchLibraryStatus,
    invalidateCatalogs: () => setCatalogRevision((value) => value + 1),
    invalidateImageTags: () => setImageTagRevision((value) => value + 1),
  };
}
