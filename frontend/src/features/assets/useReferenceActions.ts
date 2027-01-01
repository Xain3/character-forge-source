import {imageDefault} from '../../shared/modelChoices';
import {useEffect, useMemo, useState} from 'react';
import {InterfaceError} from '../../i18n/i18n';
import {projectReferences, referenceImage} from './projectReferences';
import {api} from '../../shared/api';
import type {
  Asset,
  Card,
  Project,
  ProjectSummary,
  ProviderInfo,
  StudioSettings,
  Workflow,
} from '../../workspace/workspaceTypes';
import type {ReferencePreview} from '../cards/ReferencePreservationDialog';
import {cardPickerItem} from '../cards/cardPickerItem';
import {
  effectiveReferences,
  referenceCapacityAfterAdd,
  referencePolicy,
  type ReferenceRole,
} from './referenceCapacity';

type Review = {asset: Asset; preview: ReferencePreview; projectId: string; replacementFile?: File};
type Selection = {asset: Asset; defaultTargetCardId?: string; projectId: string};

export function useReferenceActions({
  project,
  projects,
  settings,
  providers,
  workflows,
  saveBeforeNavigation,
  getActiveProject,
  refresh,
  setBusy,
  setNotice,
}: {
  project: Project | null;
  projects: ProjectSummary[];
  settings: StudioSettings;
  providers: ProviderInfo[];
  workflows: Workflow[];
  saveBeforeNavigation: () => Promise<string | undefined>;
  getActiveProject: () => string | null;
  refresh: (id?: string) => Promise<void>;
  setBusy: (value: boolean) => void;
  setNotice: (value: unknown) => void;
}) {
  const [review, setReview] = useState<Review | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  useEffect(() => {
    setReview(null);
    setSelection(null);
  }, [project?.id]);
  const {referenceLimitForCard, supportedReferenceRolesForCard, totalLimitForCard} = useMemo(
    () => referencePolicy(project?.cards || [], settings, providers, workflows),
    [project?.cards, settings, providers, workflows],
  );
  const references = useMemo(() => (project ? projectReferences(project) : []), [project]);
  const totalLimit = settings.total_reference_limit ?? Infinity;
  const path = `/projects/${project?.id}`;
  const linked = project?.variant?.mode === 'linked';
  function linkedVersion(saved: string | undefined) {
    const version = saved ?? project?.linked_version;
    if (!version) throw new InterfaceError('workspace.variant.versionUnavailable');
    return version;
  }
  function targetCard(card: Card) {
    const provider = providers.find((item) => item.id === card.provider);
    return cardPickerItem(
      card.provider === 'comfyui' && !card.workflow_id
        ? {...card, workflow_id: settings.comfyui_workflow || null}
        : card,
      workflows,
      imageDefault(provider, settings),
      project ?? undefined,
    );
  }
  function uploadNeedsRemoval(role: ReferenceRole) {
    if (!project) return false;
    const capacity = referenceCapacityAfterAdd({
      references,
      cardIds: project.cards.map((card) => card.id),
      targetCardId: null,
      role,
      projectLimits: settings.reference_limits,
      limitForCard: referenceLimitForCard,
      totalLimitForCard,
      totalLimit,
    });
    return capacity.roleOverflow > 0 || capacity.totalOverflow > 0;
  }
  async function upload(role: string, file: File) {
    if (!project) throw new InterfaceError('errors.requestFailed');
    const body = new FormData();
    body.append('file', file);
    body.append('role', role);
    if (linked) {
      const saved = await saveBeforeNavigation();
      if (getActiveProject() !== project.id) return;
      body.append('expected_version', linkedVersion(saved));
    }
    await api(path + '/assets', 'POST', body);
    await refresh(project.id);
  }
  async function reviewChange(asset: Asset, replacementFile?: File) {
    if (!project) throw new InterfaceError('errors.requestFailed');
    const saved = await saveBeforeNavigation();
    if (getActiveProject() !== project.id) return;
    const hasChildren =
      project.linked_children ||
      projects.some(
        (item) =>
          (item.id === project.id && item.linked_children) ||
          (item.variant?.mode === 'linked' && item.variant.parent_id === project.id),
      );
    if (hasChildren || replacementFile) {
      const action = replacementFile ? 'replacement' : 'preservation';
      const preview: ReferencePreview = await api(`${path}/references/${asset.id}/${action}`);
      if (getActiveProject() !== project.id) return;
      setReview({asset, preview, projectId: project.id, replacementFile});
      return;
    }
    if (linked) {
      const expected_version = linkedVersion(saved);
      if (asset.linked?.inherited) {
        await api(path + '/linked-items/references/visibility', 'POST', {
          expected_version,
          origin_id: asset.linked.origin_id,
          hidden: true,
        });
      } else {
        await api(`${path}/linked-references/${asset.id}/remove`, 'POST', {
          expected_version,
        });
      }
    } else {
      await api(`/assets/${asset.id}/reference`, 'DELETE');
    }
    await refresh(project.id);
  }
  async function confirmReview(choices: Record<string, 'preserve' | 'remove'>) {
    if (!review || review.projectId !== project?.id)
      throw new InterfaceError('errors.requestFailed');
    const target = `${path}/references/${review.asset.id}`;
    const decision = {expected_versions: review.preview.versions, confirmed: true, choices};
    if (review.replacementFile) {
      const body = new FormData();
      body.append('file', review.replacementFile);
      body.append('review', JSON.stringify(decision));
      await api(target + '/replace', 'POST', body);
    } else {
      await api(target + '/preserve-and-remove', 'POST', decision);
    }
    await refresh(review.projectId);
    setReview((current) => (current === review ? null : current));
  }
  async function reuse(
    role: ReferenceRole,
    targetCardId: string | null,
    removeReferenceIds: string[],
  ) {
    if (!selection || selection.projectId !== project?.id)
      throw new InterfaceError('errors.requestFailed');
    setBusy(true);
    try {
      const saved = linked ? await saveBeforeNavigation() : undefined;
      if (getActiveProject() !== project.id) return;
      await api(`${path}/assets/${encodeURIComponent(selection.asset.id)}/reference`, 'POST', {
        role,
        target_card_id: targetCardId,
        remove_reference_ids: removeReferenceIds,
        ...(linked ? {expected_version: linkedVersion(saved)} : {}),
      });
      await refresh(project.id);
      if (getActiveProject() !== project.id) return;
      setNotice(
        new InterfaceError(
          targetCardId
            ? 'generationDetails.referenceAdded'
            : 'generationDetails.sharedReferenceAdded',
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  return {
    upload,
    uploadNeedsRemoval,
    sharedReferences: references.filter((asset) => !asset.card_id),
    referencesForCard: (id: string) => effectiveReferences(references, id, referenceLimitForCard),
    supportsSharedComposition:
      settings.reference_limits?.composition !== 0 &&
      project?.cards.every((card) => referenceLimitForCard(card.id, 'composition') > 0),
    removeReference: (asset: Asset) => reviewChange(asset),
    replaceReference: (asset: Asset, file: File) => reviewChange(asset, file),
    selectReference: (source: Asset | string, defaultTargetCardId?: string) => {
      if (!project) return;
      const asset = typeof source === 'string' ? referenceImage(project, source) : source;
      if (!asset) {
        setNotice(new InterfaceError('generationDetails.referenceImageMissing'));
        return;
      }
      setSelection({asset, defaultTargetCardId, projectId: project.id});
    },
    referenceReview: review &&
      review.projectId === project?.id && {
        name: review.asset.name,
        replacementName: review.replacementFile?.name,
        preview: review.preview,
        onClose: () => setReview(null),
        onConfirm: confirmReview,
      },
    referenceSelection: selection &&
      selection.projectId === project?.id && {
        asset: selection.asset,
        cards: project.cards.map(targetCard),
        archivedCards: project.archived_cards?.map(targetCard),
        references,
        defaultTargetCardId: selection.defaultTargetCardId,
        projectRoleLimits: settings.reference_limits,
        supportedRolesForCard: supportedReferenceRolesForCard,
        referenceLimitForCard,
        totalLimitForCard,
        totalLimit,
        onClose: () => setSelection((current) => (current === selection ? null : current)),
        onConfirm: reuse,
      },
  };
}
