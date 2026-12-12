import type {Asset} from '../../workspace/workspaceTypes';

export type ReferenceRole = 'source' | 'character' | 'style';
export const referenceRoles: ReferenceRole[] = ['source', 'character', 'style'];
type CardLimit = (cardId: string, role: ReferenceRole) => number;
type ProjectLimits = Partial<Record<ReferenceRole, number | null>>;

export function effectiveReferences(references: Asset[], cardId: string, limitForCard: CardLimit) {
  return referenceRoles.flatMap((role) => {
    const shared = references.filter((ref) => ref.role === role && !ref.card_id);
    const overrides = references.filter((ref) => ref.role === role && ref.card_id === cardId);
    if (role === 'character' && limitForCard(cardId, role) !== 1) return [...shared, ...overrides];
    return overrides.length ? overrides : shared;
  });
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
  removals = [],
}: {
  references: Asset[];
  cardIds: string[];
  targetCardId: string | null;
  role: ReferenceRole;
  projectLimits?: ProjectLimits;
  limitForCard: CardLimit;
  totalLimit: number;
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

  function overflow(items: Asset[], limit: (item: ReferenceRole) => number) {
    return {
      role: Math.max(0, items.filter((ref) => ref.role === role).length - limit(role)),
      total: Math.max(0, items.length - totalLimit),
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
    ...affected.map((id) =>
      overflow(effectiveReferences(after, id, limitForCard), (item) => limitForCard(id, item)),
    ),
  ];
  return {
    projectOverCapacity: project.exceedsAnyRole || project.total > 0,
    roleOverflow: Math.max(...rows.map((row) => row.role)),
    totalOverflow: Math.max(...rows.map((row) => row.total)),
    fits: rows.every((row) => !row.exceedsAnyRole && row.total === 0),
  };
}
