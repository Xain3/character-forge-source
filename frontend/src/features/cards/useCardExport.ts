import {useEffect, useState, type Dispatch, type SetStateAction} from 'react';
import {formatList, InterfaceError} from '../../i18n/i18n';
import {api} from '../../shared/api';
import type {Card, Project} from '../../workspace/workspaceTypes';
import type {ImageExportOptions} from '../assets/imageExport';
import {cardContent} from './savedCards';
import {downloadSelectedCardImages} from './selectedCardExport';

type Selection = {projectId: string; ids: string[]; restoreFocus: () => void};
type Editor = {options: ImageExportOptions; linkedVersion?: string};
type CardEditor = Editor & {
  projectId?: string;
  cardId: string | null;
  title: string;
  baseVersion?: string;
};
type BatchEditor = Editor & Selection & {baseVersions: Record<string, string>};

export function useCardExport({
  project,
  setProject,
  draft,
  setCard,
  selected,
  studioExportOptions,
  refresh,
  setBusy,
  setNotice,
}: {
  project: Project | null;
  setProject: Dispatch<SetStateAction<Project | null>>;
  draft: Card | null;
  setCard: Dispatch<SetStateAction<Card | null>>;
  selected: string[];
  studioExportOptions: ImageExportOptions;
  refresh: (id?: string) => Promise<void>;
  setBusy: (busy: boolean) => void;
  setNotice: (notice: unknown) => void;
}) {
  const [cardEditor, setCardEditor] = useState<CardEditor | null>(null);
  const [batchEditor, setBatchEditor] = useState<BatchEditor | null>(null);
  const [selectedExport, setSelectedExport] = useState<Selection | null>(null);
  useEffect(() => {
    setCardEditor((current) => (current?.projectId === project?.id ? current : null));
    setBatchEditor((current) => (current?.projectId === project?.id ? current : null));
    setSelectedExport((current) => (current?.projectId === project?.id ? current : null));
  }, [project?.id]);

  function openCardExportOptions(target: Card) {
    setCardEditor({
      projectId: project?.id,
      cardId: target.id || null,
      title: target.title,
      baseVersion: target.edit_version,
      linkedVersion: project?.linked_version,
      options: {...studioExportOptions, ...target.export_options},
    });
  }
  function editCardExportOptions(cardId: string) {
    const target = project?.cards.find((item) => item.id === cardId);
    if (target) openCardExportOptions(target);
  }
  async function saveCardExportOptions(options: ImageExportOptions) {
    if (!cardEditor || cardEditor.projectId !== project?.id)
      throw new InterfaceError('errors.requestFailed');
    const {cardId, baseVersion, linkedVersion} = cardEditor;
    if (!cardId || (project?.variant?.mode === 'linked' && draft?.id === cardId)) {
      setCard((current) => (current ? {...current, export_options: options} : current));
    } else if (!project) {
      throw new InterfaceError('errors.requestFailed');
    } else if (project.variant?.mode === 'linked') {
      const target = project.cards.find((item) => item.id === cardId);
      if (!target) throw new InterfaceError('errors.requestFailed');
      const path = `/projects/${project.id}/linked-cards/${cardId}`;
      if (target.linked?.inherited) {
        await api(path + '/fields/export_options', 'POST', {
          expected_version: linkedVersion,
          action: 'override',
          value: options,
        });
      } else {
        await api(path, 'PUT', {
          ...cardContent(target),
          export_options: options,
          expected_version: linkedVersion,
        });
      }
      await refresh(project.id);
    } else {
      const saved: Card = await api(
        `/projects/${project.id}/cards/${cardId}/export-options`,
        'PUT',
        {
          ...options,
          ...(baseVersion ? {base_version: baseVersion} : {}),
        },
      );
      const update = (item: Card) => ({
        ...item,
        export_options: saved.export_options || options,
        edit_version: saved.edit_version ?? item.edit_version,
      });
      setProject((current) =>
        current?.id === project.id
          ? {
              ...current,
              cards: current.cards.map((item) =>
                item.id === cardId
                  ? {...update(item), saved_status: saved.saved_status ?? item.saved_status}
                  : item,
              ),
            }
          : current,
      );
      setCard((current) =>
        current?.id === cardId && current.edit_version === baseVersion ? update(current) : current,
      );
      await refresh(project.id);
    }
    setCardEditor((current) => (current === cardEditor ? null : current));
  }

  async function applySelectedExportOptions(
    options: ImageExportOptions | null,
    editor?: BatchEditor,
  ) {
    if (!project || (editor && editor.projectId !== project.id))
      throw new InterfaceError('errors.requestFailed');
    setBusy(true);
    try {
      await api(`/projects/${project.id}/cards/batch-export-options`, 'POST', {
        card_ids: editor ? editor.ids : selected,
        export_options: options,
        ...(editor ? {base_versions: editor.baseVersions} : {}),
        ...(project.variant?.mode === 'linked'
          ? {expected_version: editor ? editor.linkedVersion : project.linked_version}
          : {}),
      });
      await refresh(project.id);
      setNotice(
        new InterfaceError(
          options ? 'workspace.selectedExportOptionsSaved' : 'workspace.selectedExportOptionsReset',
        ),
      );
      if (editor) setBatchEditor((current) => (current === editor ? null : current));
    } finally {
      setBusy(false);
    }
  }
  async function downloadSelectedCards() {
    if (!project) return;
    setNotice('');
    const skipped = await downloadSelectedCardImages(project, selected, studioExportOptions);
    if (skipped?.length)
      setNotice(
        new InterfaceError('workspace.selectedExportSkipped', {titles: formatList(skipped)}),
      );
  }

  return {
    openCardExportOptions,
    editCardExportOptions,
    cardEditor: cardEditor && {
      ...cardEditor,
      onSave: saveCardExportOptions,
      onClose: () => setCardEditor(null),
    },
    batchEditor: batchEditor && {
      ...batchEditor,
      onSave: (options: ImageExportOptions) => applySelectedExportOptions(options, batchEditor),
      onClose: () => setBatchEditor(null),
    },
    board: {
      downloadSelectedCards,
      applySelectedExportOptions,
      selectedExport,
      setSelectedExport,
      setSelectedExportEditor: setBatchEditor,
      studioExportOptions,
      selectedBatchExportOptions: () => ({
        ...studioExportOptions,
        ...project?.cards.find((item) => selected.includes(item.id))?.export_options,
      }),
    },
  };
}
