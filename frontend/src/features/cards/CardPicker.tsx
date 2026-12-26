import {useMemo, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {file} from '../../shared/api';
import type {Asset} from '../../workspace/workspaceTypes';
import '../../styles/card-picker.css';

export type PickerCard = {
  id: string;
  title: string;
  provider?: string;
  model_override?: string | null;
  workflow_id?: string | null;
  tags?: string[];
  main_image_id?: string;
};

export function CardPicker({
  cards,
  assets,
  selectedId,
  role,
  supportedRolesForCard,
  referenceCountForCard,
  referenceLimitForCard,
  onChange,
}: {
  cards: PickerCard[];
  assets?: Asset[];
  selectedId: string;
  role: string;
  supportedRolesForCard: (cardId: string) => string[];
  referenceCountForCard: (cardId: string, role: string) => number;
  referenceLimitForCard: (cardId: string, role: string) => number;
  onChange: (cardId: string) => void;
}) {
  const {t} = useTranslation();
  const [query, setQuery] = useState('');
  const [compatibleOnly, setCompatibleOnly] = useState(false);
  const assetById = useMemo(
    () => new Map((assets || []).map((asset) => [asset.id, asset])),
    [assets],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    const rows = cards.map((card) => {
      const supported = supportedRolesForCard(card.id).includes(role);
      const limit = referenceLimitForCard(card.id, role);
      const count = referenceCountForCard(card.id, role);
      const reason = !supported
        ? t('generationDetails.cardPickerRoleUnsupported')
        : limit !== 1 && count >= limit
          ? t('generationDetails.cardPickerCapacityFull')
          : null;
      return {card, compatible: reason === null, reason, count, limit};
    });
    return rows
      .filter(({card}) => {
        if (!needle) return true;
        const provider = card.provider || '';
        const model = card.model_override || card.workflow_id || '';
        const tags = card.tags?.join(' ') || '';
        return [card.title, provider, model, tags].join(' ').toLocaleLowerCase().includes(needle);
      })
      .filter(({compatible}) => !compatibleOnly || compatible)
      .sort((left, right) => (left.compatible === right.compatible ? 0 : left.compatible ? -1 : 1));
  }, [
    cards,
    compatibleOnly,
    query,
    role,
    supportedRolesForCard,
    referenceCountForCard,
    referenceLimitForCard,
    t,
  ]);

  return (
    <div className="card-picker">
      <label className="card-picker-search">
        {t('generationDetails.cardPickerSearch')}
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('generationDetails.cardPickerSearchPlaceholder')}
        />
      </label>
      <label className="card-picker-filter inline">
        <input
          type="checkbox"
          checked={compatibleOnly}
          onChange={(event) => setCompatibleOnly(event.target.checked)}
        />
        {t('generationDetails.cardPickerCompatibleOnly')}
      </label>
      <div
        className="card-picker-list"
        role="radiogroup"
        aria-label={t('generationDetails.referenceTargetCard')}
      >
        {filtered.map(({card, compatible, reason, count, limit}) => {
          const asset = card.main_image_id ? assetById.get(card.main_image_id) : undefined;
          const model = card.model_override || card.workflow_id || card.provider;
          const capacity =
            limit === Infinity
              ? t('generationDetails.cardPickerCapacityUnlimited')
              : t('generationDetails.cardPickerCapacity', {count, limit});
          return (
            <label
              key={card.id}
              className={`card-picker-option${selectedId === card.id ? ' is-selected' : ''}${compatible ? '' : ' is-incompatible'}`}
            >
              <input
                type="radio"
                name="reference-target-card"
                value={card.id}
                checked={selectedId === card.id}
                disabled={!compatible}
                onChange={() => onChange(card.id)}
              />
              {asset ? (
                <img src={file(asset.id)} alt="" />
              ) : (
                <span className="card-picker-placeholder" aria-hidden="true" />
              )}
              <span className="card-picker-details">
                <strong>{card.title}</strong>
                {model && <small>{model}</small>}
                {card.tags?.length ? (
                  <small>{card.tags.map((tag) => `#${tag}`).join(' ')}</small>
                ) : null}
              </span>
              <span className="card-picker-status">{reason || capacity}</span>
            </label>
          );
        })}
        {filtered.length === 0 && (
          <p className="muted" role="status">
            {t('generationDetails.cardPickerNoMatches')}
          </p>
        )}
      </div>
    </div>
  );
}
