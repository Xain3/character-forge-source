import {useEffect, useId, useRef, useState, type FormEvent} from 'react';
import {useTranslation} from 'react-i18next';
import i18n, {interfaceError} from '../../i18n/i18n';
import {X} from '../../shared/icons';
import {file} from '../../shared/api';
import type {Asset} from '../../workspace/workspaceTypes';
import '../../styles/reference-reuse.css';

export type ReferenceRole = 'source' | 'character' | 'style';

export function ReuseReferenceDialog({
  asset,
  cards,
  references,
  defaultTargetCardId,
  supportedRolesForCard,
  characterLimitForCard,
  onClose,
  onConfirm,
}: {
  asset: Asset;
  cards: {id: string; title: string}[];
  references: Asset[];
  defaultTargetCardId?: string;
  supportedRolesForCard: (cardId: string) => ReferenceRole[];
  characterLimitForCard: (cardId: string) => number;
  onClose: () => void;
  onConfirm: (role: ReferenceRole, targetCardId: string | null) => Promise<void>;
}) {
  const {t} = useTranslation(undefined, {i18n});
  const titleId = useId();
  const dialog = useRef<HTMLElement>(null);
  const restoreFocus = useRef(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  const [targetCardId, setTargetCardId] = useState(
    defaultTargetCardId && cards.some((card) => card.id === defaultTargetCardId)
      ? defaultTargetCardId
      : cards[0]?.id || '',
  );
  const [scope, setScope] = useState<'project' | 'card'>('card');
  const projectRoles = cards.length
    ? cards.reduce<ReferenceRole[]>(
        (supported, card) =>
          supported.filter((role) => supportedRolesForCard(card.id).includes(role)),
        ['source', 'character', 'style'],
      )
    : [];
  const counts = Object.fromEntries(
    (['source', 'character', 'style'] as const).map((role) => [
      role,
      references.filter(
        (reference) =>
          reference.role === role &&
          (scope === 'project'
            ? !reference.card_id
            : !reference.card_id || reference.card_id === targetCardId),
      ).length,
    ]),
  ) as Record<ReferenceRole, number>;
  const characterLimit =
    scope === 'project'
      ? cards.length
        ? Math.min(...cards.map((card) => characterLimitForCard(card.id)))
        : 0
      : characterLimitForCard(targetCardId);
  const [role, setRole] = useState<ReferenceRole>(() => {
    const supported = supportedRolesForCard(targetCardId);
    return (
      (supported.includes('character') && counts.character < characterLimit
        ? 'character'
        : undefined) ||
      supported.find((item) => item !== 'character' || counts.character < characterLimit) ||
      'source'
    );
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{value: unknown} | null>(null);

  useEffect(() => () => restoreFocus.current?.focus(), []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setError(null);
    setPending(true);
    try {
      await onConfirm(role, scope === 'project' ? null : targetCardId);
      onClose();
    } catch (value) {
      setError({value});
    } finally {
      setPending(false);
    }
  }

  const roles = (
    [
      {
        value: 'source',
        title: t('generationDetails.referenceSourceRole'),
        help: t('generationDetails.referenceSourceHelp'),
      },
      {
        value: 'character',
        title: t('generationDetails.referenceCharacterRole'),
        help: t('generationDetails.referenceCharacterHelp', {count: characterLimit}),
        disabled: counts.character >= characterLimit,
      },
      {
        value: 'style',
        title: t('generationDetails.referenceStyleRole'),
        help: t('generationDetails.referenceStyleHelp'),
      },
    ] satisfies {value: ReferenceRole; title: string; help: string; disabled?: boolean}[]
  ).filter((item) =>
    scope === 'project'
      ? projectRoles.includes(item.value)
      : supportedRolesForCard(targetCardId).includes(item.value),
  );
  const canSubmit =
    !pending &&
    (scope === 'project' ? cards.length > 0 : cards.some((card) => card.id === targetCardId)) &&
    roles.some((item) => item.value === role && !item.disabled);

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
          <img src={file(asset.id)} alt={asset.name} />
          <p className="muted">
            {t(
              scope === 'project'
                ? 'generationDetails.referenceDialogProjectHelp'
                : 'generationDetails.referenceDialogHelp',
            )}
          </p>
        </div>
        <fieldset className="reference-reuse-scope" disabled={pending}>
          <legend>{t('generationDetails.referenceScope')}</legend>
          <label>
            <input
              type="radio"
              name="reference-scope"
              checked={scope === 'project'}
              onChange={() => setScope('project')}
            />
            <span>
              <strong>{t('generationDetails.referenceProjectScope')}</strong>
              <small className="muted">{t('generationDetails.referenceProjectScopeHelp')}</small>
            </span>
          </label>
          <label>
            <input
              type="radio"
              name="reference-scope"
              checked={scope === 'card'}
              onChange={() => setScope('card')}
            />
            <span>
              <strong>{t('generationDetails.referenceCardScope')}</strong>
              <small className="muted">{t('generationDetails.referenceCardScopeHelp')}</small>
            </span>
          </label>
        </fieldset>
        {scope === 'card' && (
          <label className="reference-reuse-target">
            {t('generationDetails.referenceTargetCard')}
            <select
              value={targetCardId}
              disabled={pending || !cards.length}
              onChange={(event) => {
                const nextTarget = event.target.value;
                setTargetCardId(nextTarget);
                const nextCharacterCount = references.filter(
                  (reference) =>
                    reference.role === 'character' &&
                    (!reference.card_id || reference.card_id === nextTarget),
                ).length;
                const nextCharacterLimit = characterLimitForCard(nextTarget);
                const supported = supportedRolesForCard(nextTarget);
                if (
                  !supported.includes(role) ||
                  (role === 'character' && nextCharacterCount >= nextCharacterLimit)
                ) {
                  setRole(
                    supported.find(
                      (item) => item !== 'character' || nextCharacterCount < nextCharacterLimit,
                    ) || 'source',
                  );
                }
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
        {!cards.length && <p className="muted">{t('generationDetails.noReferenceTarget')}</p>}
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
                  disabled={item.disabled}
                  onChange={() => setRole(item.value)}
                />
                <span>
                  <strong>{item.title}</strong>
                  <small className="muted">{item.help}</small>
                </span>
              </label>
            ))}
          </fieldset>
          {counts.character >= characterLimit && characterLimit > 0 && (
            <p className="muted" role="status">
              {t('generationDetails.referenceCharacterLimit', {count: characterLimit})}
            </p>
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
