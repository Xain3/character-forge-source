import {useEffect, useId, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {X} from '../../shared/icons';
import {file} from '../../shared/api';
import type {Asset} from '../../workspace/workspaceTypes';
import '../../styles/reference-reuse.css';

const MAX_INLINE_OVERRIDES = 3;

export function CardReferenceStrip({
  cardId,
  references,
  busy,
  onRemoveReference,
  onViewReference,
  onUseReference,
}: {
  cardId: string;
  references: Asset[];
  busy: boolean;
  onRemoveReference: (asset: Asset) => void;
  onViewReference: (asset: Asset) => void;
  onUseReference?: (asset: Asset) => void;
}) {
  const {t} = useTranslation();
  const [showingAll, setShowingAll] = useState(false);
  if (references.length === 0) return null;

  const overrides = references.filter((asset) => asset.card_id === cardId);
  const inline = overrides.slice(0, MAX_INLINE_OVERRIDES);
  const hasMoreOverrides = overrides.length > MAX_INLINE_OVERRIDES;
  const showSourcesLink = overrides.length === 0;

  return (
    <>
      {inline.length > 0 && (
        <div className="card-reference-strip" aria-label={t('generationDetails.cardReferences')}>
          {inline.map((asset) => (
            <ReferenceChip
              key={asset.id}
              asset={asset}
              cardId={cardId}
              busy={busy}
              onRemoveReference={onRemoveReference}
            />
          ))}
          {hasMoreOverrides && (
            <button
              type="button"
              className="card-reference-link"
              onClick={() => setShowingAll(true)}
            >
              {t('generationDetails.showAllReferences', {count: overrides.length})}
            </button>
          )}
        </div>
      )}
      {showSourcesLink && (
        <div className="card-reference-strip">
          <button type="button" className="card-reference-link" onClick={() => setShowingAll(true)}>
            {t('generationDetails.showSources')}
          </button>
        </div>
      )}
      {showingAll && (
        <CardReferencesDialog
          cardId={cardId}
          references={references}
          busy={busy}
          onRemoveReference={onRemoveReference}
          onViewReference={(asset) => {
            setShowingAll(false);
            onViewReference(asset);
          }}
          onUseReference={onUseReference}
          onClose={() => setShowingAll(false)}
        />
      )}
    </>
  );
}

function ReferenceChip({
  asset,
  cardId,
  busy,
  onRemoveReference,
}: {
  asset: Asset;
  cardId: string;
  busy: boolean;
  onRemoveReference: (asset: Asset) => void;
}) {
  const {t} = useTranslation();
  return (
    <div className="card-reference-chip">
      <img src={file(asset.id)} alt={asset.name} />
      <span>
        {t(
          asset.role === 'source'
            ? 'generationDetails.referenceSourceRole'
            : asset.role === 'character'
              ? 'generationDetails.referenceCharacterRole'
              : 'generationDetails.referenceStyleRole',
        )}
      </span>
      {asset.card_id === cardId && (
        <button
          type="button"
          className="icon"
          aria-label={t('generationDetails.removeReference', {title: asset.name})}
          disabled={busy}
          onClick={() => onRemoveReference(asset)}
        >
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function CardReferencesDialog({
  cardId,
  references,
  busy,
  onRemoveReference,
  onViewReference,
  onUseReference,
  onClose,
}: {
  cardId: string;
  references: Asset[];
  busy: boolean;
  onRemoveReference: (asset: Asset) => void;
  onViewReference: (asset: Asset) => void;
  onUseReference?: (asset: Asset) => void;
  onClose: () => void;
}) {
  const {t} = useTranslation();
  const titleId = useId();

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div className="overlay">
      <section
        className="modal reference-reuse-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="modal-heading">
          <h2 id={titleId}>{t('generationDetails.cardReferences')}</h2>
          <button
            type="button"
            className="icon"
            aria-label={t('generationDetails.closeReferences')}
            onClick={onClose}
          >
            <X />
          </button>
        </div>
        <ul className="card-reference-list">
          {references.map((asset) => (
            <ReferenceListItem
              key={asset.id}
              asset={asset}
              cardId={cardId}
              busy={busy}
              onRemoveReference={onRemoveReference}
              onViewReference={onViewReference}
              onUseReference={
                onUseReference
                  ? (item) => {
                      onClose();
                      onUseReference(item);
                    }
                  : undefined
              }
            />
          ))}
        </ul>
      </section>
    </div>
  );
}

function ReferenceListItem({
  asset,
  cardId,
  busy,
  onRemoveReference,
  onViewReference,
  onUseReference,
}: {
  asset: Asset;
  cardId: string;
  busy: boolean;
  onRemoveReference: (asset: Asset) => void;
  onViewReference: (asset: Asset) => void;
  onUseReference?: (asset: Asset) => void;
}) {
  const {t} = useTranslation();
  const role = t(
    asset.role === 'source'
      ? 'generationDetails.referenceSourceRole'
      : asset.role === 'character'
        ? 'generationDetails.referenceCharacterRole'
        : 'generationDetails.referenceStyleRole',
  );
  const scope =
    asset.card_id === cardId
      ? t('generationDetails.cardOverride')
      : t('generationDetails.referenceProjectScope');

  return (
    <li className="card-reference-item">
      <img src={file(asset.id)} alt="" />
      <div className="card-reference-item-details">
        <strong>{role}</strong>
        <span>
          <button
            type="button"
            className="card-reference-object"
            onClick={() => onViewReference(asset)}
          >
            {asset.name}
          </button>{' '}
          · {scope}
        </span>
      </div>
      <div className="card-reference-item-actions">
        {onUseReference && (
          <button
            type="button"
            className="card-reference-use"
            disabled={busy}
            onClick={() => onUseReference(asset)}
          >
            {t('generationDetails.useAsReference')}
          </button>
        )}
        {asset.card_id === cardId && (
          <button
            type="button"
            className="icon"
            aria-label={t('generationDetails.removeReference', {title: asset.name})}
            disabled={busy}
            onClick={() => onRemoveReference(asset)}
          >
            <X size={14} aria-hidden="true" />
          </button>
        )}
      </div>
    </li>
  );
}
