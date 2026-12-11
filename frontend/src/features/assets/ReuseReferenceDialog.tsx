import {useEffect, useId, useRef, useState, type FormEvent} from 'react';
import {useTranslation} from 'react-i18next';
import i18n, {interfaceError} from '../../i18n/i18n';
import {X} from '../../shared/icons';
import {file} from '../../shared/api';
import type {Asset} from '../../workspace/workspaceTypes';
import '../../styles/reference-reuse.css';

export type ReferenceRole = 'source' | 'character' | 'style';
const referenceRoles: ReferenceRole[] = ['source', 'character', 'style'];

function effectiveReferences(
  references: Asset[],
  cardId: string,
  limitForCard: (cardId: string, role: ReferenceRole) => number,
) {
  const general = references.filter((reference) => !reference.card_id);
  const local = references.filter((reference) => reference.card_id === cardId);
  return referenceRoles.flatMap((role) => {
    const shared = general.filter((reference) => reference.role === role);
    const overrides = local.filter((reference) => reference.role === role);
    return role !== 'character' || limitForCard(cardId, role) === 1
      ? overrides.length
        ? overrides
        : shared
      : [...shared, ...overrides];
  });
}

export function ReuseReferenceDialog({
  asset,
  cards,
  references,
  defaultTargetCardId,
  fixedRole,
  previewSrc,
  projectRoleLimits,
  supportedRolesForCard,
  referenceLimitForCard,
  totalLimit,
  onClose,
  onConfirm,
}: {
  asset: Asset;
  cards: {id: string; title: string}[];
  references: Asset[];
  defaultTargetCardId?: string;
  fixedRole?: ReferenceRole;
  previewSrc?: string;
  projectRoleLimits?: Partial<Record<ReferenceRole, number | null>>;
  supportedRolesForCard: (cardId: string) => ReferenceRole[];
  referenceLimitForCard: (cardId: string, role: ReferenceRole) => number;
  totalLimit: number;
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
  const [targetCardId, setTargetCardId] = useState(
    defaultTargetCardId && cards.some((card) => card.id === defaultTargetCardId)
      ? defaultTargetCardId
      : cards[0]?.id || '',
  );
  const [scope, setScope] = useState<'project' | 'card'>(fixedRole ? 'project' : 'card');
  const projectRoles = fixedRole
    ? [fixedRole]
    : cards.length
      ? cards.reduce<ReferenceRole[]>(
          (supported, card) =>
            supported.filter((role) => supportedRolesForCard(card.id).includes(role)),
          referenceRoles,
        )
      : [];
  const [role, setRole] = useState<ReferenceRole>(() => {
    if (fixedRole) return fixedRole;
    const supported = supportedRolesForCard(targetCardId);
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
  const roleLimit =
    activeCards.length > 0
      ? Math.min(...activeCards.map((card) => referenceLimitForCard(card.id, role)))
      : scope === 'project'
        ? (projectRoleLimits?.[role] ?? Infinity)
        : 0;
  // Mirror the server's automatic replacement before evaluating each card.
  // A project-wide singleton replaces only a project-wide reference; a
  // card-scoped override may still coexist on a card with a larger limit.
  function resultingCounts(removals: string[]) {
    const remaining = references.filter(
      (reference) =>
        !removals.includes(reference.id) &&
        !(
          roleLimit === 1 &&
          reference.role === role &&
          (scope === 'project' ? !reference.card_id : reference.card_id === targetCardId)
        ),
    );
    const added: Asset = {
      id: '__pending_reference__',
      role,
      name: '',
      path: '',
      ...(scope === 'card' ? {card_id: targetCardId} : {}),
    };
    const after = [...remaining, added];
    return activeCards.length
      ? activeCards.map((card) => {
          const effective = effectiveReferences(after, card.id, referenceLimitForCard);
          return {
            role: effective.filter((reference) => reference.role === role).length,
            total: effective.length,
            limit: referenceLimitForCard(card.id, role),
          };
        })
      : scope === 'project'
        ? [
            {
              role: after.filter((reference) => !reference.card_id && reference.role === role)
                .length,
              total: after.filter((reference) => !reference.card_id).length,
              limit: roleLimit,
            },
          ]
        : [];
  }
  const countRows = resultingCounts([]);
  const requiredRoleRemovals = Math.max(0, ...countRows.map((count) => count.role - count.limit));
  const requiredTotalRemovals = Math.max(0, ...countRows.map((count) => count.total - totalLimit));
  const minimumRemovalCount = Math.max(requiredRoleRemovals, requiredTotalRemovals);
  const needsRemovalPrompt = minimumRemovalCount > 0;

  const candidateReferences = (() => {
    const candidates = activeCards.length
      ? activeCards.flatMap((card) => [
          ...effectiveReferences(references, card.id, referenceLimitForCard),
          ...effectiveReferences(
            references.filter((reference) => !selectedRemovalIds.includes(reference.id)),
            card.id,
            referenceLimitForCard,
          ),
          ...references.filter((reference) => selectedRemovalIds.includes(reference.id)),
        ])
      : scope === 'project'
        ? references.filter((reference) => !reference.card_id)
        : [];
    return candidates.filter(
      (reference, index) => candidates.findIndex((item) => item.id === reference.id) === index,
    );
  })();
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
  const enoughSelections = resultingCounts(selectedRemovalIds).every(
    (count) => count.role <= count.limit && count.total <= totalLimit,
  );
  const overSelection =
    enoughSelections &&
    selectedRemovalIds.some((id) =>
      resultingCounts(selectedRemovalIds.filter((item) => item !== id)).every(
        (count) => count.role <= count.limit && count.total <= totalLimit,
      ),
    );

  useEffect(() => {
    if (!needsRemovalPrompt) return;
    const key = `${scope}:${scope === 'project' ? 'project' : targetCardId}:${role}`;
    if (defaultSelectionKey.current === key) return;
    defaultSelectionKey.current = key;
    const hasGeneral = references.some(
      (reference) => reference.role === role && !reference.card_id,
    );
    const ownReference = references.find(
      (reference) =>
        reference.role === role &&
        (scope === 'project'
          ? !!reference.card_id && cards.some((card) => card.id === reference.card_id)
          : reference.card_id === targetCardId),
    );
    if (!hasGeneral && ownReference) setSelectedRemovalIds([ownReference.id]);
  }, [scope, targetCardId, role, needsRemovalPrompt, references, cards]);

  useEffect(() => {
    dialog.current
      ?.querySelector<HTMLElement>('input[name="reference-role"]:checked')
      ?.focus({preventScroll: true});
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
    const supported = nextScope === 'project' ? projectRoles : supportedRolesForCard(targetCardId);
    if (!supported.includes(role)) setRole(supported[0] || 'character');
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

  const roles = referenceRoles
    .map((value) => ({
      value,
      title: t(
        value === 'source'
          ? 'generationDetails.referenceSourceRole'
          : value === 'character'
            ? 'generationDetails.referenceCharacterRole'
            : 'generationDetails.referenceStyleRole',
      ),
      help: t(
        value === 'source'
          ? 'generationDetails.referenceSourceHelp'
          : value === 'character'
            ? 'generationDetails.referenceCharacterHelp'
            : 'generationDetails.referenceStyleHelp',
        value === 'character' ? {count: roleLimit === Infinity ? '∞' : roleLimit} : undefined,
      ),
      limit: activeCards.length
        ? Math.min(...activeCards.map((card) => referenceLimitForCard(card.id, value)))
        : scope === 'project'
          ? (projectRoleLimits?.[value] ?? Infinity)
          : 0,
    }))
    .filter((item) =>
      scope === 'project'
        ? projectRoles.includes(item.value)
        : supportedRolesForCard(targetCardId).includes(item.value),
    )
    .filter((item) => item.limit > 0 && (!fixedRole || item.value === fixedRole));
  const canSubmit =
    !pending &&
    (scope === 'project'
      ? cards.length > 0 || !!fixedRole
      : cards.some((card) => card.id === targetCardId)) &&
    roles.some((item) => item.value === role) &&
    (!needsRemovalPrompt || enoughSelections);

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
          if (event.key === 'Tab') {
            const targets = Array.from(
              dialog.current?.querySelectorAll<HTMLElement>(
                'button:not(:disabled), select:not(:disabled), input:not(:disabled)',
              ) || [],
            );
            if (event.shiftKey && document.activeElement === targets[0]) {
              event.preventDefault();
              targets[targets.length - 1]?.focus();
            } else if (!event.shiftKey && document.activeElement === targets[targets.length - 1]) {
              event.preventDefault();
              targets[0]?.focus();
            }
          }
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
            {!fixedRole && (
              <label
                className="reference-reuse-target"
                style={scope === 'card' ? undefined : {visibility: 'hidden'}}
              >
                {t('generationDetails.referenceTargetCard')}
                <select
                  value={targetCardId}
                  disabled={pending || scope !== 'card' || !cards.length}
                  onChange={(event) => {
                    const nextTarget = event.target.value;
                    setTargetCardId(nextTarget);
                    const supported = supportedRolesForCard(nextTarget);
                    if (!supported.includes(role)) setRole(supported[0] || 'character');
                    setSelectedRemovalIds([]);
                  }}
                >
                  {cards.map((card) => (
                    <option key={card.id} value={card.id}>
                      {card.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>
        {!cards.length && !fixedRole && (
          <p className="muted">{t('generationDetails.noReferenceTarget')}</p>
        )}
        {cards.length > 0 && !roles.length && (
          <p className="muted" role="status">
            {t('generationDetails.noSupportedReferenceRole')}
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
              {roles.map((item) => (
                <label key={item.value}>
                  <input
                    type="radio"
                    name="reference-role"
                    value={item.value}
                    autoFocus={role === item.value}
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
          {needsRemovalPrompt && (
            <section className="reference-removal" aria-labelledby={titleId + '-removals'}>
              <div className="reference-removal-heading">
                <h3 id={titleId + '-removals'}>{t('generationDetails.referencesToRemove')}</h3>
                <p className="muted">
                  {requiredRoleRemovals > 0
                    ? t('generationDetails.referenceRoleRemovalRequired', {
                        role: t(
                          role === 'source'
                            ? 'generationDetails.referenceSourceRole'
                            : role === 'character'
                              ? 'generationDetails.referenceCharacterRole'
                              : 'generationDetails.referenceStyleRole',
                        ),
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
                      {t(
                        gallery.role === 'source'
                          ? 'generationDetails.referenceSourceRole'
                          : gallery.role === 'character'
                            ? 'generationDetails.referenceCharacterRole'
                            : 'generationDetails.referenceStyleRole',
                      )}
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
                              <img src={file(reference.id)} alt="" />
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
