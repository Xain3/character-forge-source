import {useEffect, useId, useRef, useState, type FormEvent} from 'react';
import {useTranslation} from 'react-i18next';
import i18n, {formatNumber, interfaceError} from '../../i18n/i18n';
import {CardPicker, type CardPickerItem} from '../../shared/CardPicker';
import {X} from '../../shared/icons';
import {file} from '../../shared/api';
import {trapDialogTab} from '../../shared/dialogFocus';
import type {Asset} from '../../workspace/workspaceTypes';
import {referenceHelpKeys, referenceRoleKeys} from '../../workspace/workspaceCatalog';
import '../../styles/reference-reuse.css';

import {
  effectiveReferences,
  referenceCapacityAfterAdd,
  referenceRoles,
  sharedRoleLimit,
  type ReferenceRole,
} from './referenceCapacity';

type TargetCard = Pick<CardPickerItem, 'id' | 'title' | 'model' | 'tags' | 'thumbnail'>;

export function ReuseReferenceDialog({
  asset,
  cards,
  archivedCards = [],
  references,
  defaultTargetCardId,
  fixedRole,
  previewSrc,
  projectRoleLimits,
  supportedRolesForCard,
  referenceLimitForCard,
  totalLimit,
  totalLimitForCard,
  onClose,
  onConfirm,
}: {
  asset: Asset;
  cards: TargetCard[];
  archivedCards?: TargetCard[];
  references: Asset[];
  defaultTargetCardId?: string;
  fixedRole?: ReferenceRole;
  previewSrc?: string;
  projectRoleLimits?: Partial<Record<ReferenceRole, number | null>>;
  supportedRolesForCard: (cardId: string) => ReferenceRole[];
  referenceLimitForCard: (cardId: string, role: ReferenceRole) => number;
  totalLimit: number;
  totalLimitForCard?: (id: string) => number;
  onClose: () => void;
  onConfirm: (
    role: ReferenceRole,
    targetCardId: string | null,
    removeReferenceIds: string[],
  ) => Promise<void>;
}) {
  const {t} = useTranslation(undefined, {i18n});
  const titleId = useId();
  const dialog = useRef<HTMLElement>(null);
  const defaultSelectionKey = useRef('');
  const restoreFocus = useRef(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  function supports(id: string, value: ReferenceRole) {
    return (
      supportedRolesForCard(id).includes(value) &&
      referenceLimitForCard(id, value) > 0 &&
      Math.min(totalLimit, totalLimitForCard?.(id) ?? Infinity) > 0
    );
  }
  const [targetCardId, setTargetCardId] = useState(() => {
    if (fixedRole) return '';
    const target = cards.find(
      (card) =>
        (defaultTargetCardId === undefined || card.id === defaultTargetCardId) &&
        referenceRoles.some((value) => supports(card.id, value)),
    );
    return target?.id ?? '';
  });
  const [scope, setScope] = useState<'project' | 'card'>(fixedRole ? 'project' : 'card');
  const projectRoles = fixedRole
    ? [fixedRole]
    : cards.length
      ? cards.reduce<ReferenceRole[]>(
          (supported, card) =>
            supported.filter((role) => supportedRolesForCard(card.id).includes(role)),
          [...referenceRoles],
        )
      : [];
  const [role, setRole] = useState<ReferenceRole>(() => {
    if (fixedRole) return fixedRole;
    const supported = referenceRoles.filter((value) =>
      targetCardId ? supports(targetCardId, value) : cards.some((card) => supports(card.id, value)),
    );
    if (!targetCardId)
      return supported.includes('character') ? 'character' : (supported[0] ?? 'character');
    const characterLimit = referenceLimitForCard(targetCardId, 'character');
    const characterCount = effectiveReferences(
      references,
      targetCardId,
      referenceLimitForCard,
    ).filter((reference) => reference.role === 'character').length;
    return supported.includes('character') && characterCount < characterLimit
      ? 'character'
      : supported[0] || 'character';
  });
  const [selectedRemovalIds, setSelectedRemovalIds] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{value: unknown} | null>(null);

  const activeCards =
    scope === 'project' ? cards : cards.filter((card) => card.id === targetCardId);
  const cardIds = cards.map((card) => card.id);
  function roleLimit(value: ReferenceRole) {
    return scope === 'project'
      ? sharedRoleLimit(value, references, cardIds, referenceLimitForCard, projectRoleLimits)
      : targetCardId
        ? referenceLimitForCard(targetCardId, value)
        : 0;
  }
  function capacity(
    removals: string[],
    target = scope === 'card' ? targetCardId : null,
    selectedRole = role,
  ) {
    return referenceCapacityAfterAdd({
      references,
      cardIds: target ? [target] : cardIds,
      targetCardId: target,
      role: selectedRole,
      projectLimits: projectRoleLimits,
      limitForCard: referenceLimitForCard,
      totalLimit,
      totalLimitForCard,
      removals,
    });
  }
  const target = activeCards[0];
  const alreadyLinked =
    !fixedRole &&
    references.some(
      (ref) =>
        (ref.asset_id ?? ref.id) === asset.id &&
        ref.role === role &&
        (scope === 'project' ? !ref.card_id : ref.card_id === targetCardId),
    );
  const initialCapacity = capacity([]);
  const {roleOverflow: requiredRoleRemovals, totalOverflow: requiredTotalRemovals} =
    initialCapacity;
  const minimumRemovalCount = Math.max(requiredRoleRemovals, requiredTotalRemovals);
  const needsRemovalPrompt =
    !alreadyLinked && (scope === 'project' || !!targetCardId) && minimumRemovalCount > 0;

  const removableReferences = references.filter((ref) => ref.id !== asset.id);
  const remaining = removableReferences.filter((ref) => !selectedRemovalIds.includes(ref.id));
  const candidates = [
    ...activeCards.flatMap((card) => [
      ...effectiveReferences(removableReferences, card.id, referenceLimitForCard),
      ...effectiveReferences(remaining, card.id, referenceLimitForCard),
    ]),
    ...(scope === 'project' && (!activeCards.length || initialCapacity.projectOverCapacity)
      ? removableReferences.filter((ref) => !ref.card_id)
      : []),
  ];
  const candidateIds = new Set([...selectedRemovalIds, ...candidates.map((ref) => ref.id)]);
  // The reused image counts toward capacity but cannot be explicitly removed.
  const candidateReferences = references.filter(
    (ref) => ref.id !== asset.id && candidateIds.has(ref.id),
  );
  const galleries =
    requiredTotalRemovals > 0
      ? referenceRoles.map((item) => ({
          role: item,
          items: candidateReferences.filter((reference) => reference.role === item),
        }))
      : [
          {
            role,
            items: candidateReferences.filter((reference) => reference.role === role),
          },
        ];
  const enoughSelections = capacity(selectedRemovalIds).fits;
  const overSelection =
    enoughSelections &&
    selectedRemovalIds.some(
      (id) => capacity(selectedRemovalIds.filter((item) => item !== id)).fits,
    );

  useEffect(() => {
    // Project-wide additions should not preselect a card-specific override.
    if (!needsRemovalPrompt || scope === 'project') return;
    const key = `${scope}:${targetCardId}:${role}`;
    if (defaultSelectionKey.current === key) return;
    defaultSelectionKey.current = key;
    const hasGeneral = references.some(
      (reference) => reference.role === role && !reference.card_id,
    );
    const ownReference = references.find(
      (reference) =>
        reference.id !== asset.id && reference.role === role && reference.card_id === targetCardId,
    );
    if (!hasGeneral && ownReference) setSelectedRemovalIds([ownReference.id]);
  }, [scope, targetCardId, role, needsRemovalPrompt, references, asset.id]);

  useEffect(() => {
    const initial = dialog.current?.querySelector<HTMLElement>(
      '.card-picker input, input[name="reference-role"]:checked, .form-actions button',
    );
    initial?.focus({preventScroll: true});
    if (dialog.current) dialog.current.scrollTop = 0;
    const opener = restoreFocus.current;
    return () => opener?.focus();
  }, []);

  function toggleRemoval(id: string) {
    setSelectedRemovalIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  function changeScope(nextScope: 'project' | 'card') {
    setScope(nextScope);
    if (nextScope === 'project') {
      if (!projectRoles.includes(role)) setRole(projectRoles[0] || 'character');
    } else if (targetCardId && !supports(targetCardId, role)) {
      setTargetCardId('');
    }
    setSelectedRemovalIds([]);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setError(null);
    setPending(true);
    try {
      await onConfirm(role, scope === 'project' ? null : targetCardId, selectedRemovalIds);
      onClose();
    } catch (value) {
      setError({value});
    } finally {
      setPending(false);
    }
  }

  const characterLimit =
    roleLimit('character') ||
    Math.max(0, ...cards.map((card) => referenceLimitForCard(card.id, 'character')));
  const roleTitles: Record<ReferenceRole, string> = {
    source: t(referenceRoleKeys.source),
    character: t(referenceRoleKeys.character),
    style: t(referenceRoleKeys.style),
    composition: t(referenceRoleKeys.composition),
  };
  const roles = referenceRoles.map((value) => ({
    value,
    title: roleTitles[value],
    help:
      value === 'character'
        ? t(referenceHelpKeys[value], {
            count: characterLimit === Infinity ? '∞' : characterLimit,
          })
        : t(referenceHelpKeys[value]),
    limit: roleLimit(value),
  }));
  const roleTitle = roleTitles[role];
  function roleForTarget(id: string) {
    if (supports(id, role)) return role;
    if (!fixedRole) return referenceRoles.find((value) => supports(id, value));
  }
  function pickerCard(card: TargetCard) {
    const nextRole = roleForTarget(card.id);
    if (!nextRole) {
      return {
        ...card,
        disabled: true,
        status: t('generationDetails.referenceUnsupported', {role: roleTitle}),
      };
    }
    const limit = referenceLimitForCard(card.id, nextRole);
    const used = effectiveReferences(references, card.id, referenceLimitForCard).filter(
      (ref) => ref.role === nextRole,
    ).length;
    const {fits, roleOverflow, totalOverflow} = capacity([], card.id, nextRole);
    const disabled = !fits && !roleOverflow && !totalOverflow;
    const status = t(
      disabled
        ? 'generationDetails.referenceUnavailable'
        : roleOverflow
          ? 'generationDetails.referenceFull'
          : totalOverflow
            ? 'generationDetails.referenceTotalFull'
            : limit === 1 && used
              ? 'generationDetails.referenceReplacement'
              : 'generationDetails.referenceCapacity',
      {role: roleTitles[nextRole], used: formatNumber(used), limit: formatNumber(limit)},
    );
    return {...card, status, disabled, incompatible: !fits};
  }
  const availableRoles = roles.filter((item) =>
    scope === 'project'
      ? projectRoles.includes(item.value) && item.limit > 0
      : target
        ? supports(target.id, item.value)
        : cards.some((card) => supports(card.id, item.value)),
  );
  const canSubmit =
    !pending &&
    !alreadyLinked &&
    (scope === 'project'
      ? cards.length > 0 || !!fixedRole
      : cards.some((card) => card.id === targetCardId && supports(card.id, role))) &&
    availableRoles.some((item) => item.value === role) &&
    enoughSelections;

  return (
    <div className="overlay">
      <section
        ref={dialog}
        className="modal reference-reuse-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !pending) onClose();
          if (event.key === 'Tab') trapDialogTab(event, dialog.current);
        }}
      >
        <div className="modal-heading">
          <h2 id={titleId}>{t('generationDetails.referenceDialogTitle', {title: asset.name})}</h2>
          <button
            type="button"
            className="icon"
            aria-label={t('generationDetails.close')}
            disabled={pending}
            onClick={onClose}
          >
            <X />
          </button>
        </div>
        <div className="reference-reuse-preview">
          <img src={previewSrc || file(asset.id)} alt={asset.name} />
          <div className="reference-reuse-options">
            <p className="muted">
              {t(
                scope === 'project'
                  ? 'generationDetails.referenceDialogProjectHelp'
                  : 'generationDetails.referenceDialogHelp',
              )}
            </p>
            {!fixedRole && (
              <fieldset className="reference-reuse-scope" disabled={pending}>
                <legend>{t('generationDetails.referenceScope')}</legend>
                <label title={t('generationDetails.referenceProjectScopeHelp')}>
                  <input
                    type="radio"
                    name="reference-scope"
                    checked={scope === 'project'}
                    onChange={() => changeScope('project')}
                  />
                  <span>{t('generationDetails.referenceProjectScope')}</span>
                </label>
                <label title={t('generationDetails.referenceCardScopeHelp')}>
                  <input
                    type="radio"
                    name="reference-scope"
                    checked={scope === 'card'}
                    onChange={() => changeScope('card')}
                  />
                  <span>{t('generationDetails.referenceCardScope')}</span>
                </label>
              </fieldset>
            )}
          </div>
        </div>
        {scope === 'card' && (cards.length > 0 || archivedCards.length > 0) && (
          <CardPicker
            selectionMode="single"
            label={t('generationDetails.referenceTargetCard')}
            cards={[
              ...cards.map(pickerCard),
              ...archivedCards.map((card) => ({
                ...card,
                archived: true,
                disabled: true,
                status: t('generationDetails.referenceRestoreCard'),
              })),
            ]}
            selectedIds={targetCardId ? [targetCardId] : []}
            disabled={pending}
            onChange={([id]) => {
              if (id === targetCardId) return;
              const next = roleForTarget(id);
              if (!next) return;
              setRole(next);
              setTargetCardId(id);
              setSelectedRemovalIds([]);
            }}
          />
        )}
        {scope === 'card' && targetCardId && !target && (
          <p role="alert">{t('generationDetails.referenceTargetMissing')}</p>
        )}
        {!cards.length && !fixedRole && (
          <p className="muted">{t('generationDetails.noReferenceTarget')}</p>
        )}
        {cards.length > 0 && !availableRoles.length && (
          <p className="muted" role="status">
            {t('generationDetails.noSupportedReferenceRole')}
          </p>
        )}
        {cards.length > 0 &&
          !fixedRole &&
          !availableRoles.some((item) => item.value === 'composition') && (
            <p className="muted" role="status">
              {t(
                scope === 'project'
                  ? 'generationDetails.compositionProjectUnsupported'
                  : 'generationDetails.compositionCardUnsupported',
              )}
            </p>
          )}
        {error && (
          <div role="alert" className="alert">
            {interfaceError(error.value, 'generationDetails.referenceFailed')}
          </div>
        )}
        <form onSubmit={(event) => void submit(event)}>
          {fixedRole ? null : (
            <fieldset className="reference-reuse-roles" disabled={pending}>
              <legend>{t('generationDetails.referenceRole')}</legend>
              {availableRoles.map((item) => (
                <label key={item.value}>
                  <input
                    type="radio"
                    name="reference-role"
                    value={item.value}
                    checked={role === item.value}
                    onChange={() => {
                      setRole(item.value);
                      setSelectedRemovalIds([]);
                    }}
                  />
                  <span>
                    <strong>{item.title}</strong>
                    <small className="muted">{item.help}</small>
                    {item.limit === 1 &&
                      candidateReferences.some((reference) => reference.role === item.value) && (
                        <small className="reference-replace-cue">
                          {t('generationDetails.referenceReplaceCue')}
                        </small>
                      )}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {needsRemovalPrompt && availableRoles.length > 0 && (
            <section className="reference-removal" aria-labelledby={titleId + '-removals'}>
              <div className="reference-removal-heading">
                <h3 id={titleId + '-removals'}>{t('generationDetails.referencesToRemove')}</h3>
                <p className="muted">
                  {requiredRoleRemovals > 0
                    ? t('generationDetails.referenceRoleRemovalRequired', {
                        role: roleTitle,
                        count: minimumRemovalCount,
                      })
                    : t('generationDetails.referenceRemovalRequired', {
                        count: minimumRemovalCount,
                      })}
                </p>
              </div>
              <div className="reference-removal-galleries">
                {galleries.map((gallery) => (
                  <section
                    className="reference-removal-gallery"
                    key={gallery.role}
                    aria-labelledby={titleId + '-role-' + gallery.role}
                  >
                    <h4 id={titleId + '-role-' + gallery.role}>
                      {roleTitles[gallery.role]}
                      {requiredRoleRemovals > 0 && gallery.role === role && (
                        <span className="reference-required-label">
                          {t('generationDetails.requiredRemoval')}
                        </span>
                      )}
                    </h4>
                    {gallery.items.length ? (
                      <div className="reference-removal-grid">
                        {gallery.items.map((reference) => {
                          const selected = selectedRemovalIds.includes(reference.id);
                          const scopeLabel = reference.linked?.inherited
                            ? t('generationDetails.referenceInheritedBadge')
                            : reference.card_id
                              ? t('generationDetails.referenceCardOverrideBadge')
                              : t('generationDetails.referenceProjectBadge');
                          const className = [
                            'reference-removal-card',
                            reference.linked?.inherited ? 'is-inherited' : '',
                            reference.card_id ? 'is-card-scoped' : 'is-project-scoped',
                            selected ? 'is-selected' : '',
                          ]
                            .filter(Boolean)
                            .join(' ');
                          return (
                            <button
                              key={reference.id}
                              type="button"
                              className={className}
                              aria-pressed={selected}
                              disabled={pending}
                              onClick={() => toggleRemoval(reference.id)}
                            >
                              <img src={file(reference.asset_id ?? reference.id)} alt="" />
                              <span className="reference-removal-card-title">{reference.name}</span>
                              <span className="reference-removal-scope">{scopeLabel}</span>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="muted">{t('generationDetails.noReferencesInRole')}</p>
                    )}
                  </section>
                ))}
              </div>
              {selectedRemovalIds.length === 0 && (
                <p className="reference-removal-status" role="status">
                  {t('generationDetails.selectReferencesToRemove')}
                </p>
              )}
              {overSelection && (
                <p className="reference-removal-warning" role="status">
                  {t('generationDetails.moreReferencesThanNeeded', {
                    selected: selectedRemovalIds.length,
                    needed: minimumRemovalCount,
                  })}
                </p>
              )}
            </section>
          )}
          {!fixedRole && target && availableRoles.length > 0 && (
            <div className="reference-summary" role="status">
              {alreadyLinked ? (
                t('generationDetails.referenceAlreadyLinked')
              ) : (
                <>
                  <strong>
                    {t('generationDetails.referenceSelectionSummary', {
                      image: asset.name,
                      role: roleTitle,
                      target:
                        scope === 'project'
                          ? t('generationDetails.referenceProjectScope')
                          : target.title,
                    })}
                  </strong>
                  <small>{t('generationDetails.referenceOriginalSafe')}</small>
                </>
              )}
            </div>
          )}
          <div className="form-actions">
            <button type="button" disabled={pending} onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button className="primary" disabled={!canSubmit}>
              {t('generationDetails.referenceConfirm')}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
