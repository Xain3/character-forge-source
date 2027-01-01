import {imageDefault, isCustomProvider} from '../../shared/modelChoices';
import type {
  Asset,
  Card,
  ProviderInfo,
  StudioSettings,
  Workflow,
} from '../../workspace/workspaceTypes';

export const referenceRoles = ['source', 'character', 'style', 'composition'] as const;
export type ReferenceRole = (typeof referenceRoles)[number];
export function isReferenceRole(role: unknown): role is ReferenceRole {
  return referenceRoles.some((item) => item === role);
}
type CardLimit = (cardId: string, role: ReferenceRole) => number;
type ProjectLimits = Partial<Record<ReferenceRole, number | null>>;

export function referencePolicy(
  cards: Pick<Card, 'id' | 'provider' | 'workflow_id' | 'model_override'>[],
  settings: Pick<
    StudioSettings,
    'reference_limits' | 'google_model' | 'openai_model' | 'comfyui_workflow'
  >,
  providers: ProviderInfo[],
  workflows: Workflow[],
) {
  const byId = new Map(cards.map((card) => [card.id, card]));
  function capabilities(id: string) {
    const card = byId.get(id);
    if (!card || card.provider === 'comfyui') return;
    const provider = providers.find((p) => p.id === card.provider);
    // Reference limits describe editing requests.
    const modelId = card.model_override || imageDefault(provider, settings, true);
    return provider?.models?.find((model) => model.id === modelId)?.capabilities;
  }
  function totalLimitForCard(id: string) {
    const max = capabilities(id)?.max_reference_images;
    return typeof max === 'number' ? max : Infinity;
  }
  function referenceLimitForCard(id: string, role: ReferenceRole) {
    const card = byId.get(id);
    let limit = 0;
    if (card?.provider === 'comfyui') {
      const mappings = workflows.find(
        (workflow) => workflow.id === (card.workflow_id || settings.comfyui_workflow),
      )?.mappings;
      if (role === 'character') {
        for (const slot of ['character1', 'character2', 'character3']) {
          if (!mappings?.[slot]?.length) break;
          limit++;
        }
      } else if (mappings?.[role]?.length) limit = 1;
    } else if (
      (card?.provider === 'openai' ||
        card?.provider === 'google' ||
        (isCustomProvider(card?.provider) && capabilities(id)?.image_editing)) &&
      capabilities(id)?.image_editing !== false &&
      totalLimitForCard(id) > 0
    ) {
      limit = role === 'character' ? 3 : 1;
    }
    return Math.min(limit, settings.reference_limits?.[role] ?? Infinity);
  }
  function supportedReferenceRolesForCard(id: string) {
    return referenceRoles.filter((role) => referenceLimitForCard(id, role) > 0);
  }
  return {referenceLimitForCard, totalLimitForCard, supportedReferenceRolesForCard};
}

export function effectiveReferences(references: Asset[], cardId: string, limitForCard: CardLimit) {
  const overrides = new Set(
    references.filter((ref) => ref.card_id === cardId).map((ref) => ref.role),
  );
  if (limitForCard(cardId, 'character') !== 1) overrides.delete('character');
  return references.filter(
    (ref) =>
      isReferenceRole(ref.role) &&
      (ref.card_id === cardId || (!ref.card_id && !overrides.has(ref.role))),
  );
}

export function sharedRoleLimit(
  role: ReferenceRole,
  references: Asset[],
  cardIds: string[],
  limitForCard: CardLimit,
  projectLimits?: ProjectLimits,
) {
  const overrides = new Set(
    references.filter((ref) => ref.role === role).map((ref) => ref.card_id),
  );
  const limits = cardIds.flatMap((id) => {
    const limit = limitForCard(id, role);
    return role === 'character' && limit === 1 && overrides.has(id) ? [] : [limit];
  });
  return Math.min(projectLimits?.[role] ?? Infinity, ...limits);
}

export function referenceCapacityAfterAdd({
  references,
  cardIds,
  targetCardId,
  role,
  projectLimits,
  limitForCard,
  totalLimit,
  totalLimitForCard,
  removals = [],
}: {
  references: Asset[];
  cardIds: string[];
  targetCardId: string | null;
  role: ReferenceRole;
  projectLimits?: ProjectLimits;
  limitForCard: CardLimit;
  totalLimit: number;
  totalLimitForCard?: (id: string) => number;
  removals?: string[];
}) {
  const affected = targetCardId === null ? cardIds : cardIds.filter((id) => id === targetCardId);
  const projectLimit = (item: ReferenceRole) => projectLimits?.[item] ?? Infinity;
  const replacementLimit =
    targetCardId === null
      ? sharedRoleLimit(role, references, cardIds, limitForCard, projectLimits)
      : limitForCard(targetCardId, role);
  const remaining = references.filter(
    (ref) =>
      !removals.includes(ref.id) &&
      !(replacementLimit === 1 && ref.role === role && (ref.card_id || null) === targetCardId),
  );
  const added: Asset = {
    id: '__pending_reference__',
    role,
    name: '',
    path: '',
    ...(targetCardId === null ? {} : {card_id: targetCardId}),
  };
  const after = [...remaining, added];

  function overflow(items: Asset[], limit: (item: ReferenceRole) => number, total = totalLimit) {
    return {
      role: Math.max(0, items.filter((ref) => ref.role === role).length - limit(role)),
      total: Math.max(0, items.length - total),
      exceedsAnyRole: referenceRoles.some(
        (item) => items.filter((ref) => ref.role === item).length > limit(item),
      ),
    };
  }

  const project = overflow(
    after.filter((ref) => !ref.card_id),
    projectLimit,
  );
  const rows = [
    project,
    ...affected.map((id) => {
      const items = effectiveReferences(after, id, limitForCard);
      const total = items.includes(added)
        ? Math.min(totalLimit, totalLimitForCard?.(id) ?? Infinity)
        : totalLimit;
      return overflow(items, (item) => limitForCard(id, item), total);
    }),
  ];
  return {
    projectOverCapacity: project.exceedsAnyRole || project.total > 0,
    roleOverflow: Math.max(...rows.map((row) => row.role)),
    totalOverflow: Math.max(...rows.map((row) => row.total)),
    fits: rows.every((row) => !row.exceedsAnyRole && row.total === 0),
  };
}
